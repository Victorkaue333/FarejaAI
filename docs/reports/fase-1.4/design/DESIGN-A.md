# DESIGN-A: confiabilidade do envio WhatsApp (B1 e B2)

> Fase 1.4, Agente A, etapa 1 (2026-11-18). Base: HEAD `99dd382`, worktree `C:\tmp\fareja-wt\a`.
> Implementado nesta etapa: tudo o que não mexe em schema, enum, OpenAPI/JSON Schema nem no contrato do gateway.
> Proposto para a etapa 2: §6. **Etapa 2 aprovada e implementada: §9.** Ela substitui §3, §4 e partes do §5 onde houver conflito.

## 1. Regra central

Um envio só é marcado como **não enviado** (`FAILED`) quando há prova de que o gateway não pode ter chamado o provedor. Qualquer outro caso é tratado como **resultado desconhecido**: a mensagem fica `QUEUED`, vai para revisão humana e nunca é reenviada automaticamente.

A prova vem de três fatos que já existem no código:

1. O gateway só chama o provedor depois de receber `ALLOWED` no verify (`gateways/whatsapp/src/send/send-service.ts`).
2. O verify só devolve `ALLOWED` quem vence o `SET NX` em `wa:sendauth:<id>:consumed`, e só depois de gravar a auditoria `messaging.send_authorization.verified` na mesma transação (`whatsapp.module.ts:72-131`).
3. O verify recusa autorização expirada (`whatsapp.module.ts:87`), e o gateway também recusa (`authorization.ts`).

Duas consequências:

- **Queimar** a autorização (gravar `revoked` na chave `:consumed` com `SET NX`) e vencer prova que o gateway nunca vai receber `ALLOWED`.
- Depois de `expires_at` mais uma folga, a ausência de auditoria `verified` com `ALLOWED` prova que nada saiu.

## 2. Pontos de falha (antes → depois)

As linhas "antes" são do HEAD. As linhas "depois" são de `backend/src/modules/conversations/whatsapp/whatsapp-gateway.channel.ts` no patch.

| # | Ponto | Antes | Depois | Classe |
|---|---|---|---|---|
| F1 | `redis.get(sessionStateKey)` | `:125`, sem tratamento, 500 | `:183`, 503 `SEND_UNAVAILABLE`, nenhuma linha | não enviado |
| F2 | `message.create` QUEUED | `:128-139`, 500, a linha ficava QUEUED para sempre se o passo seguinte falhasse | `:188-227`: create e auditoria `issued` na **mesma transação**, depois da autorização no Redis; falha → 503 `SEND_UNAVAILABLE`, nenhuma linha, e a chave da autorização é apagada | não enviado |
| F3 | `redis.set(authKey)` | `:156`, 500 com linha QUEUED órfã (B1) | `:186`, **antes** de criar a linha; falha → 503 `SEND_UNAVAILABLE`, nenhuma linha | não enviado |
| F4 | auditoria `issued` | `:157-166`, separada do create | dentro da transação do create (F2) | não enviado |
| F5 | `fetch` rejeita com `cause.code` de conexão (`ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN`, `EHOSTUNREACH`, `ENETUNREACH`, `UND_ERR_CONNECT_TIMEOUT`) | `:192`, 502, QUEUED | `:267`: FAILED, auditoria `messaging.send.not_sent` (etapa `gateway_connect`), 503 `GATEWAY_UNAVAILABLE` | não enviado: a requisição não saiu |
| F6 | `fetch` rejeita por timeout, reset, socket fechado ou porta bloqueada | `:192`, mesmo tratamento de F5 | `:271` `unresolved()`: tenta queimar. Venceu → FAILED e 503 `GATEWAY_UNAVAILABLE`. Perdeu, ou Redis fora → QUEUED e 502 `SEND_OUTCOME_UNKNOWN` | desconhecido, resolvido pela queima |
| F7 | 202 com corpo inválido, ou qualquer 2xx que não seja 202 | `:200-202`, **FAILED** (errado: o gateway aceitou) | `:300` → `unresolved()` (a queima perde) → QUEUED, `SEND_OUTCOME_UNKNOWN` | desconhecido |
| F8 | 502 `SEND_FAILED` e qualquer 5xx que não seja 503 | `:202`, **FAILED** (errado: Baileys pode lançar depois de entregar; `providers/baileys.ts:169-171`) | `:300` → `unresolved()` | desconhecido |
| F9 | só 4xx e 503 do gateway: esta é a lista do que conta como "não enviado"; o resto é desconhecido | `:202`, FAILED | `:303`, FAILED e auditoria (etapa `gateway_refused`, código); mantém os códigos 409 `SEND_BLOCKED`, 409 `CHANNEL_NOT_CONNECTED` e 502 `GATEWAY_SEND_FAILED` | não enviado: recusa antes do provedor (backend-contract §3.2) |
| F10 | `message.update` SENT depois do 202 | `:210`, 500 | `:289`, log `whatsapp_send_unrecorded` com `messageId` e `externalMessageId`, 502 `SEND_OUTCOME_UNKNOWN`; a reconciliação leva à revisão | enviado, não registrado |
| F11 | `sendHuman` pós-envio (lead → CONTACTED e auditoria `message.sent`) | `conversations.service.ts:249-266`, 500 depois de enviar | `.catch` com log `message_sent_unrecorded`; devolve 202 (o envio aconteceu) | enviado |

Todo caminho "não enviado" depois que a autorização existe passa por `notSent()` (`:332`). Ele **queima** a autorização (best-effort) antes de marcar FAILED. Assim, uma nova tentativa nunca deixa duas autorizações utilizáveis, inclusive em F5 e F9.

**Diverge do relatório da Fase 1.3** (`docs/reports/fase-1.3/RELATORIO-FINAL.md:76,100,256-257`). Lá, "porta fechada → 502 `GATEWAY_UNAVAILABLE`, mensagem fica QUEUED" e "não há job de reconciliação". O comportamento novo substitui esses itens: conexão recusada vira FAILED com 503, e as órfãs são reconciliadas.

Porta 9 (usada pelos testes antigos): o `fetch` recusa sem abrir conexão (`bad port`, sem `cause.code`). Ela cai em F6, a queima vence e o resultado é FAILED. Os testes passaram a usar uma porta realmente fechada.

Logs e auditoria levam `messageId`, `stage`, `code` e `authorization_id`, nunca o texto. Nenhum caminho devolve `INTERNAL_ERROR` ao vendedor.

### Por que reordenar em vez de criar um estado pré-envio

Com a autorização gravada no Redis antes da linha, e a linha e a auditoria `issued` gravadas juntas, nenhuma falha anterior ao `fetch` deixa resto: sem linha, sem órfã, nada a reconciliar.

Uma autorização no Redis sem linha correspondente é inofensiva. Ninguém tem a requisição assinada, e mesmo assim ela é apagada (best-effort) quando a transação falha.

Um estado novo exigiria enum e migration para resolver o mesmo problema.

## 3. Estados da mensagem de saída WhatsApp (sem enum novo nesta etapa)

| Situação | `status` | Prova |
|---|---|---|
| em voo / resultado desconhecido | `QUEUED`, `external_message_id` nulo | — |
| não enviada | `FAILED` + auditoria `messaging.send.not_sent` (`stage`, `code`, `authorization_id`) | F3, F5, F6 com queima vencida, F9, ou reconciliação |
| desconhecida e já em revisão | `QUEUED` + auditoria `messaging.send.outcome_unknown` + notificação | reconciliação |
| enviada | `SENT` (depois `DELIVERED` pelo evento) | 202 válido |

"Órfã" é a saída WHATSAPP `QUEUED` com `external_message_id` nulo (`orphanWhere`, `:43`). Um evento de status `PENDING` também grava `QUEUED` (`whatsapp.module.ts:160,368`), mas sempre em linha que já tem o id externo.

## 4. Uma autorização viva por conversa

Antes do create, a transação trava a conversa (`FOR UPDATE`, `:189`) e recusa com 409 `SEND_OUTCOME_PENDING` se houver órfã criada há menos de `GATEWAY_AUTH_TTL_S + AUTH_GRACE_S` (120 + 120 s).

O `expires_at` é calculado antes do create, então nenhuma autorização daquela conversa ainda pode estar valendo quando a janela fecha.

A janela tem prazo para não travar a conversa sem saída, já que ainda não existe rota de resolução humana (§6.3). O interceptor de idempotência não guarda erro, então repetir a mesma `Idempotency-Key` depois de 502/503 reexecuta, e é a trava que impede a segunda autorização.

## 5. Reconciliação (implementada)

`backend/src/modules/conversations/whatsapp/send-reconciliation.ts`, `SendReconciliationService.reconcile(now = new Date())`, provida em `WhatsAppModule`. O agendamento é `SendReconciliationMaintenance` em `worker.module.ts`, a cada 60 s, no mesmo padrão de `ProspectingMaintenance`.

1. **Seleção:** órfãs com `created_at < now − (TTL + 120 s)` sem a chave `wa-reconcile:<message_id>` em `core.domain_events`; lote de 50, mais antigas primeiro. Nesse ponto toda autorização da linha já expirou, e nenhum verify pode mais dar `ALLOWED`.
2. **Uma decisão por mensagem:** por transação, `domainEvent.createMany` com `idempotencyKey: wa-reconcile:<id>` e `skipDuplicates`, já marcado como publicado (padrão da inbox de eventos). Com várias réplicas, só uma decide.
3. **Decisão (só Postgres, sem Redis):**
   - Existe auditoria `verified` com `ALLOWED`: resultado desconhecido. A linha fica `QUEUED`. Grava auditoria `messaging.send.outcome_unknown` e notifica owner/admin e o autor (`QUEUE_FAILURE`, `payload.kind = whatsapp_send_outcome_unknown`). **Nunca FAILED, nunca reenvio.**
   - Não existe: certamente não enviada. Vira `FAILED`, com auditoria `not_sent` (`stage: reconciliation`, `code: BLOCKED | AUTHORIZATION_EXPIRED`) e notificação ao autor (sem autor: owner/admin) com `kind = whatsapp_send_not_sent`. Isso evita perda silenciosa.
4. **Revalidação:** `ContactPolicyService.canContact`, com o estado atual da conversa e `kind` derivado de `authorKind`. Entra no payload (`conversation_state`, `resend_allowed`, `policy_code`) só para orientar quem revisa. **Não dispara nada.** Payloads têm ids e enums, nunca o texto.
5. **O que não faz:** não chama o gateway, não emite autorização, não reutiliza autorização (todas já expiraram).

## 6. Propostas para a etapa 2 (precisam de aprovação)

### 6.1 Schema (migration aditiva, consolidada pelo Tech Lead)

- `enum MessageStatus` + `OUTCOME_UNKNOWN`, gravado pela reconciliação no lugar de "QUEUED + auditoria". Efeitos:
  - tira a linha da varredura de órfãs;
  - a trava do §4 passa a valer também para `OUTCOME_UNKNOWN` **sem prazo**, até a resolução humana;
  - `statusUpdated` aceita avançar de `OUTCOME_UNKNOWN` (o rank já resolve).
- `enum NotificationType` + `SEND_REVIEW`, no lugar do atalho `QUEUE_FAILURE` + `payload.kind` (o mesmo atalho de `sessionAlert`).
- Opcional: `messaging.send_authorizations` (proposta antiga do backend-contract §5) no lugar do registro no Redis. Não é necessária para B1/B2.

### 6.2 Códigos de erro de `POST /v1/conversations/{id}/messages`: **já implementados**, falta só o texto do OpenAPI

O OpenAPI hoje lista só 202/409/422, e eu não editei `docs/contracts`. **Atenção:** o patch já devolve estes códigos, e `GATEWAY_UNAVAILABLE` mudou de 502 para 503.

| HTTP | `code` | Significado para o vendedor |
|---|---|---|
| 503 | `SEND_UNAVAILABLE` | "Envio indisponível no momento: a mensagem não foi enviada. Tente novamente em instantes." |
| 503 | `GATEWAY_UNAVAILABLE` (antes 502) | "Gateway WhatsApp indisponível: a mensagem não foi enviada. Tente novamente em instantes." |
| 502 | `SEND_OUTCOME_UNKNOWN` | "Não foi possível confirmar o envio. Não reenvie agora: o envio fica em verificação e a equipe será avisada." |
| 502 | `GATEWAY_SEND_FAILED` (já existia) | recusa explícita do gateway |
| 409 | `SEND_OUTCOME_PENDING` | "Há um envio anterior desta conversa sem confirmação. Aguarde alguns minutos antes de enviar de novo." |

O frontend (`frontend/src/features/conversas`) deve mostrar `detail` e, para `SEND_OUTCOME_UNKNOWN` e `SEND_OUTCOME_PENDING`, não oferecer "tentar de novo".

Também já gravados pelo patch (sem schema novo):

- auditorias: `messaging.send.not_sent` (`stage`, `code`, `authorization_id`; na reconciliação, os campos de revalidação) e `messaging.send.outcome_unknown`;
- evento de inbox em `core.domain_events`: `messaging.send.reconciled`, com chave `wa-reconcile:<message_id>` e `published_at` preenchido (não vai para a fila);
- notificações `QUEUE_FAILURE` com `payload.kind` `whatsapp_send_not_sent` ou `whatsapp_send_outcome_unknown`;
- logs: `whatsapp_send_not_sent`, `whatsapp_send_outcome_unknown`, `whatsapp_send_state_unrecorded`, `whatsapp_send_unrecorded`, `message_sent_unrecorded`, `whatsapp_send_review_required` e `whatsapp_reconcile_failed`.

### 6.3 Rota de resolução humana

`POST /v1/messages/{messageId}/send-review`, papéis owner/admin/autor, corpo `{ "outcome": "SENT" | "NOT_SENT", "note"?: string }`. Só vale para `OUTCOME_UNKNOWN`: SENT → `SENT`; NOT_SENT → `FAILED`. Grava auditoria `messaging.send.review_resolved`. Nunca envia.

### 6.4 Consulta ao gateway (contrato interno do gateway, dono A)

`GET /internal/v1/sessions/{sid}/sends/{authorization_id}` (Bearer `GATEWAY_INTERNAL_TOKEN`) responde:

- `{ "state": "unknown" }` — nunca visto ou fora da retenção;
- `{ "state": "consumed" }` — passou do uso único sem resultado gravado (caiu entre o provedor e a gravação: continua desconhecido);
- `{ "state": "refused", "code": "…" }`;
- `{ "state": "sent", "external_message_id": "…" }`.

O gateway grava `wa-gw:send-result:{sid}:{authorization_id}` no Redis por 24 h depois de `provider.sendText`, e também nas recusas. A reconciliação consulta antes de pedir revisão:

- `sent` → `SENT` com `external_message_id`. Isso também destrava os eventos de status que hoje voltam com `RetryLaterError` para F10;
- `refused` → `FAILED`;
- o resto → revisão.

Isso reduz bastante a revisão humana sem enviar nada. Muda o contrato do gateway, por isso fica para a etapa 2.

### 6.5 Fora da minha posse (só registro)

- `common/idempotency.ts`: se a gravação do resultado "done" falhar depois de um envio bem-sucedido (`idempotency_store_failed`), a mesma chave reexecuta. A trava do §4 cobre os próximos 4 min; depois disso, duplicaria. Sugestão: guardar também respostas `SEND_OUTCOME_UNKNOWN`.
- Defesa extra no verify (dono A, não feita): recusar se a mensagem não está `QUEUED`. Exige ajustar o helper `issue()` de `whatsapp.int.ts`, que cria autorização sem linha.

## 7. Testes

Gateway falso que segue o contrato. Nenhum envio real.

`backend/test/send-reliability.int.ts` (novo; 11 testes na etapa 1, 14 depois da etapa 2: consulta ao gateway, `send-review` em `OUTCOME_UNKNOWN` e em QUEUED expirada):

- **B1**
  - Redis cai antes (leitura do estado da sessão): 503 `SEND_UNAVAILABLE`, nenhuma linha.
  - Auditoria `issued` falha: transação desfeita e chave apagada.
- **B2**
  - Conexão derrubada antes do verify: queima, FAILED, 503; a autorização antiga recebe `AUTHORIZATION_CONSUMED`; a nova tentativa envia uma vez.
  - **Timeout real** (gateway não responde; ~15 s): `TimeoutError`, a queima vence, FAILED e 503.
  - **Autorização expirada:** o verify recusa (`NOT_AUTHORIZED`) mesmo com a política ok. A reconciliação depende disso.
  - Resposta perdida depois do envio, 502 `SEND_FAILED`, 202 ilegível e 200 fora do contrato: todos ficam QUEUED com `SEND_OUTCOME_UNKNOWN`, nunca FAILED.
  - Sobre timeout: o timeout real só foi testado **antes** do verify. O caso "ALLOWED e depois timeout" usa a queda da conexão, que passa pelo mesmo ramo (`unresolved()`).
  - Desconhecido com opt-out e handoff na pendência:
    - retentativa com a mesma chave e com chave nova → 409, sem nova autorização;
    - reconciliação antes da expiração não decide; depois dela, revisão uma vez só (rodada duas vezes);
    - payload com `resend_allowed: false` / `CONTACT_SUPPRESSED` e `HUMAN_PENDING`;
    - notificação sem o texto, para owner, admin e autor;
    - o gateway não envia nada.
  - Redis cai depois da autorização (ao queimar): QUEUED; reconciliação só depois da expiração → FAILED, `AUTHORIZATION_EXPIRED`, aviso ao autor, nada enviado.

`backend/test/journey.int.ts` (atualizado para o comportamento novo):

- Redis fora (c): 503 `SEND_UNAVAILABLE`, nenhuma linha, rastro de envio inalterado.
- Gateway fora: 503 → FAILED/`GATEWAY_SEND_FAILED`; conexão recusada (porta fechada de verdade) → FAILED e 503 `GATEWAY_UNAVAILABLE`, com etapas auditadas; as duas autorizações foram queimadas (verify → `AUTHORIZATION_CONSUMED`).
- Redis/fila fora: sem linha órfã.
- O antigo "gateway fora: envio QUEUED…" virou "conexão cai sem resposta + Redis falha ao queimar":
  - autorização viva, opt-out, encerramento e revogação na pendência;
  - verify atrasado bloqueia por política;
  - (p) recebe 409 `SEND_OUTCOME_PENDING`;
  - reconciliação depois da expiração → FAILED nos quatro, uma auditoria cada, nada enviado;
  - a retentativa de (p) passa de novo pela política e envia.

Teste de mutação manual: invertendo a regra ALLOWED da reconciliação, 2 testes falham.

## 8. Riscos

- ~~A trava do §4 tem prazo de ~4 min~~ **Resolvido na etapa 2 (§9):** a trava não tem mais prazo e vale até a revisão humana.
- A decisão da reconciliação assume que `ALLOWED` sempre deixa auditoria. Hoje é verdade, porque o verify devolve `BLOCKED` se a transação falhar. Se alguém mudar o verify, a regra precisa acompanhar.
- Um relógio muito errado entre backend e gateway encurta ou alonga a validade real da autorização. A folga é de 120 s.
- Mensagens `OUTCOME_UNKNOWN` (hoje QUEUED + auditoria) ficam fora da varredura pelo `NOT EXISTS`, mas continuam na tabela como QUEUED até a §6.1.

## 9. Etapa 2 (aprovada pelo Tech Lead e implementada)

**Schema e migration**
- `MessageStatus += OUTCOME_UNKNOWN` e `NotificationType += SEND_REVIEW` em `database/prisma/schema.prisma`.
- Migration única e aditiva: `database/prisma/migrations/20261118220000_fase14_messaging/migration.sql`, só com dois `ALTER TYPE … ADD VALUE`.
- Nenhum JSON Schema em `docs/contracts/schemas` lista esses enums, então nada mudou lá.

**Reconciliação** (`send-reconciliation.ts`) — tem ALLOWED, então pergunta ao gateway (`WhatsAppGatewayChannel.sendOutcome`, timeout de 3 s, fora da transação):
- `sent` → SENT com `external_message_id`, `sent_at` igual à criação, lead CONTACT_ALLOWED → CONTACTED e auditoria `messaging.send.reconciled_sent`;
- `refused` → FAILED (`code: GATEWAY_REFUSED`);
- `consumed`, `unknown`, gateway fora ou resposta inválida → **`OUTCOME_UNKNOWN`**, auditoria e notificação **`SEND_REVIEW`**;
- "não enviada" também notifica com `SEND_REVIEW`. O atalho `QUEUE_FAILURE` + `payload.kind` saiu dos envios; `sessionAlert` não é meu e ficou como estava;
- a reconciliação continua sem enviar e sem emitir autorização.

**Trava por conversa sem prazo** (substitui o §4)
- O envio é recusado com 409 `SEND_OUTCOME_PENDING` enquanto existir na conversa:
  - uma órfã (QUEUED sem id externo: em voo ou aguardando a reconciliação), **ou**
  - uma mensagem `OUTCOME_UNKNOWN`.
- Só a revisão humana libera o `OUTCOME_UNKNOWN`.

**Revisão:** `POST /v1/messages/{messageId}/send-review`; a reconciliação usa o mesmo `FOR UPDATE` na mensagem, então uma decisão humana concorrente nunca é sobrescrita, corpo `{outcome: SENT|NOT_SENT, external_message_id?, note?}`, em `SendReviewController`/`SendReviewService`.
- Quem pode: o autor da mensagem (sales ou acima) ou admin/owner. Outro sales → 403; viewer → 403 pela guarda de papel.
- Vale só para `OUTCOME_UNKNOWN`, ou para QUEUED órfã cuja autorização já expirou. Fora disso, 409 `SEND_REVIEW_NOT_APPLICABLE`.
- Trava a linha (`FOR UPDATE`) e grava auditoria `messaging.send.review_resolved` (outcome, status anterior, id externo, nota).
- SENT → mesmos efeitos de envio confirmado. NOT_SENT → FAILED e a conversa é liberada. **Nunca envia nem emite autorização.**

**Gateway** — implementado por um subagente (opus) que eu revisei.
- `GET /internal/v1/sessions/{sid}/sends/{authorization_id}` responde `unknown`, `consumed`, `refused` + `code` ou `sent` + `external_message_id`.
- Usa `SendResultStore` em Redis com TTL de 24 h.
- Grava `consumed` logo depois do uso único. Grava `refused` quando o pipeline para antes do provedor, `sent` depois do provedor, e deixa `consumed` se o provedor lançar.
- Gravação best-effort.
- Contrato atualizado: `contracts/send.ts` (`SendOutcomeResponse`), `contracts/json/WhatsAppSendOutcomeResponse.schema.json` e `docs/backend-contract.md` §3.4 e §4.

**Contratos e documentação**
- `docs/contracts/openapi.backend.v1.yaml`:
  - rota de envio com 409, 502 e 503 descritos, incluindo o "não reenvie";
  - rota nova `send-review`.
- `docs/spec/rastreabilidade.md`: FR-MSG-004 ganhou a rota e o teste.
- `docs/API.md`: as duas tabelas.
- O teste rotas × contrato (`auth.int.ts`) continua verde.

**Frontend**
- `lib/api/errors.ts`: mensagens pt-BR para `SEND_UNAVAILABLE`, `GATEWAY_UNAVAILABLE`, `SEND_OUTCOME_UNKNOWN`, `SEND_OUTCOME_PENDING` e `SEND_REVIEW_NOT_APPLICABLE`, mais `isSendOutcomeUncertain()`.
- Tela Conversas (`ChatPanel.tsx`):
  - em erro incerto, o rascunho sai do campo e o aviso é "Envio não confirmado: … Não reenvie", sem "Mensagem não enviada". Erros 503 continuam permitindo nova tentativa;
  - a mensagem `OUTCOME_UNKNOWN` mostra o selo "Envio não confirmado";
  - quem pode revisar vê "Chegou ao contato" / "Não chegou", que chama `send-review`; os demais veem o aviso de verificação.
- **Arquivos compartilhados que precisei tocar** (mínimo):
  - `provisional.ts`: `Message.status`, `author_user_id` e o tipo `MessageStatus`;
  - `adapters.ts`: os campos da mensagem e a notificação `SEND_REVIEW`, com link para a conversa;
  - mocks de conversas, com status e autor.
- `features/conversas`: `reviewSend` e `useReviewSend`.

**Riscos que continuam**
- Mensagens `OUTCOME_UNKNOWN` criadas antes do gateway ter `results` só se resolvem pela revisão humana.
- A decisão da reconciliação é única por mensagem, e não há nova consulta ao gateway depois que a mensagem vira `OUTCOME_UNKNOWN`.
- `sent_at` de envio confirmado depois do fato é a hora de criação (aproximação).
- Com o Redis conectado mas mudo, a gravação do resultado no gateway pode atrasar o 202 (mesma exposição do `replay.consume`).

