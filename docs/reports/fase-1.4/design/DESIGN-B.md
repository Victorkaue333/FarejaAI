# DESIGN-B — Pós-venda (B3), Fase 1.4

> Agente B · 2026-11-18 · worktree `C:\tmp\fareja-wt\b` (base `99dd382`). Etapa 1: desenho e implementação do que não toca schema Prisma, migrations, OpenAPI/JSON Schemas, FSM de lead/oportunidade ou enums. Tudo que toca esses pontos está em §5 como **proposta**, aguardando aprovação.

## 0. Etapa 2 (aprovada pelo Tech Lead e implementada)

| Item | Implementação |
|---|---|
| §5.1 | `HandoffReason` += `POST_SALE`, `AMBIGUOUS_CONTACT` (Prisma, `HumanHandoff.schema.json`, tipo e rótulos pt-BR no frontend). O pós-venda e a ambiguidade usam o motivo próprio; `POLICY_BLOCK` fica para o possível opt-out |
| §5.2 | `conversations.purpose` (`core.conversation_purpose`: `PROSPECTING` \| `POST_SALE`, `NOT NULL DEFAULT 'PROSPECTING'`), exposto em `conversationView`. Gravado `POST_SALE` na ingestão de cliente e no `HANDOFF POST_SALE` do motor |
| §5.3 | Chaves `reason`, `signal`, `category` e `handoff_id` do payload de notificação documentadas em `GET /v1/notifications`; `purpose` documentado em `GET /v1/conversations` |
| §5.4 | `crm.module.ts`: `POST /v1/opportunities` aceita lead WON (auditoria `for_client: true`), e `moveStage` não sincroniza o status de lead WON. Descrições e 409 atualizados no OpenAPI dessas duas rotas |
| §5.5 | `docs/contracts/README.md`: regra 3, transição `AI_ACTIVE → HUMAN_PENDING`, pausa e contato bloqueado, oportunidade de cliente |
| §5.7 | Índice `(organization_id, channel, contact_address)` |
| §5.8 | Contato com opt-out ou supressão que escreve de novo: a mensagem vai para a última conversa `CLOSED` do lead naquele número, ou para uma conversa criada já `CLOSED`. Sem notificação, sem IA, sem handoff; pedido explícito de opt-out ainda é aplicado. `journey.int.ts` passo 14 atualizado (envio → 409 `CONVERSATION_CLOSED`) |
| Risco de notificação repetida | Conversa pausada de cliente: no máximo uma notificação `HANDOFF` não lida por conversa e sinal |

A migration `database/prisma/migrations/20261118220100_fase14_post_sale/migration.sql` é aditiva: `ADD VALUE` ×2, `CREATE TYPE`, `ADD COLUMN` com default e `CREATE INDEX`. Em banco limpo, `prisma migrate diff` (schema × migrations aplicadas) sai vazio. §5.6 continua com o Agente C.

## 1. Estado atual (HEAD `99dd382`)

| # | Onde | O que acontece |
|---|---|---|
| 1 | `backend/src/modules/conversations/whatsapp/whatsapp.module.ts:236-244` | A mensagem recebida procura conversa **aberta** com o número, de qualquer lead. A conversa da venda está `CLOSED` (fechada no WON por `leads.service.ts` `closeConversations`), então não é encontrada. |
| 2 | `whatsapp.module.ts:246-248` | O lead é achado só por `company.normalizedPhone` (`lead.findFirst`, sem `orderBy`). Com dois leads com o mesmo número (duas empresas), a escolha é arbitrária. O número que o próprio cliente usou (`conversations.contact_address`, dado do CRM) é ignorado. |
| 3 | `whatsapp.module.ts:255-274` | Abre conversa nova com o estado padrão `AI_ACTIVE` (`schema.prisma`, `Conversation.state @default(AI_ACTIVE)`), sem olhar o status do lead. |
| 4 | `whatsapp.module.ts:307-314` | `systemAdvance CONTACTED→REPLIED`: não faz nada para WON (correto), mas avançaria o lead errado no caso ambíguo do item 2. |
| 5 | `conversations.service.ts:549-590` (`suggest`) | Em `AI_ACTIVE` chama `/v1/classify` e depois `/v1/suggest-reply`. O rascunho comercial é gerado ("Posso explicar como funciona o site") e só não sai porque a regra 6 dá `WAIT LEAD_NOT_CONTACTABLE`: WON está fora de `AUTOMATIC_LEAD_STATUSES` (`compliance/contact-policy.ts:4-10,46-51`). O rascunho fica disponível (`draft_available: true`). |
| 6 | `decision-engine.ts:44-105` | As regras 1–7 não sabem que o lead é cliente. |
| 7 | `leads/lead-status.fsm.ts:20,30` | `WON` é terminal; a única saída é `→ OPTED_OUT` (`:35`). |
| 8 | `crm/crm.module.ts:125-131` | `POST /v1/opportunities` só aceita lead `REPLIED`/`INTERESTED` → para cliente WON devolve `409 OPPORTUNITY_LEAD_STATUS_INVALID`. Hoje **ninguém** consegue abrir oportunidade nova para um cliente. |
| 9 | `crm/crm.module.ts:192-213` (`moveStage`) | Cada estágio sincroniza o lead (`LEAD_STATUS_FOR_STAGE`). Bug latente: com uma oportunidade WON e outra aberta, levar a aberta a `LOST` tenta `WON → LOST` e falha com 409 (WON é terminal). |
| 10 | `compliance/inbound-opt-out.ts:28-79` | O opt-out determinístico roda na transação da ingestão. Com `OPT_OUT`: lead `OPTED_OUT`, supressão da empresa e conversas fechadas. Vale também para cliente WON (FSM `ANY → OPTED_OUT`). |
| 11 | `docs/contracts/README.md` (ConversationState, AgentAction) | Não há regra de pós-venda. `HandoffReason` (`HumanHandoff.schema.json`) não tem motivo de pós-venda. `AIClassification.intent` não distingue suporte, alteração ou novo serviço de um cliente. |
| 12 | `schema.prisma`, modelo `Conversation` | Não há índice em `contact_address` (a ingestão já consultava por ele). |

## 2. Política

1. **Cliente** = lead `WON` **ou** lead com alguma oportunidade `WON`. A segunda condição cobre o lead que saiu de WON por opt-out, e é só por isso que ela existe hoje.
2. Cliente **não volta ao funil de prospecção**:
   - status do lead intacto;
   - nenhuma transição automática;
   - `prospecting_status` continua `CLIENT`.
3. Mensagem de cliente:
   - **preserva o histórico**: a conversa da venda continua `CLOSED` e não reabre (FSM: `CLOSED` não sai); a conversa nova é do mesmo lead;
   - **identifica a empresa como cliente** no resumo do handoff, na notificação (`signal: POST_SALE`) e na auditoria (`post_sale.inbound`);
   - **não reabre** a oportunidade encerrada e **não inicia negociação**;
   - **sinaliza atendimento humano**.
4. **A IA não redige nada para cliente.** O motor decide `HANDOFF` antes de qualquer pedido de rascunho, e `/v1/suggest-reply` nunca é chamado. A classificação continua rodando quando a conversa não está `CLOSED`, para que um opt-out sinalizado pela IA ainda vença (regra 1).
5. **Opt-out tem precedência sobre tudo.** Com `OPT_OUT` do detector na ingestão, o pós-venda não roda (nem handoff, nem auditoria de pós-venda). Lead já `OPTED_OUT` ou suprimido: a mensagem é só registrada, ninguém é acionado.
6. **Nova oportunidade só por ação humana autorizada** (`sales`+). O sistema e a IA nunca criam oportunidade. Hoje a API recusa (§1 item 8); a proposta está em §5.4.
7. **Diferenciação** (orienta o humano; o roteamento é sempre humano):

   | Categoria | Origem | Efeito |
   |---|---|---|
   | pedido de não contato | detector de opt-out (`OPT_OUT`; `POSSIBLE_OPT_OUT` alerta humano) | vence tudo |
   | suporte (`SUPPORT`) | palavras-chave do backend (`post-sale.ts`) | handoff com rótulo "suporte" |
   | alteração de projeto (`PROJECT_CHANGE`) | idem | "alteração de projeto" |
   | interesse em novo serviço (`NEW_SERVICE`) | idem | "interesse em novo serviço" (o humano decide se abre oportunidade) |
   | atendimento pós-venda (`GENERAL`) | nada casou | "atendimento pós-venda" |

8. **Estado da conversa quando chega mensagem de cliente:**

   | Estado | Efeito |
   |---|---|
   | `AI_ACTIVE` | handoff atômico → `HUMAN_PENDING` |
   | `AUTOMATION_PAUSED` | **fica pausada**: um humano a pausou de propósito. Só notificação `HANDOFF` com `signal`/`category` |
   | `HUMAN_PENDING` / `HUMAN_ACTIVE` | já está com humano: só auditoria |

## 3. Lookup do lead por telefone (critério determinístico)

**Candidatos** (`post-sale.ts`, `resolveLeadByPhone`), número em E.164:

- (a) leads com conversa `WHATSAPP` neste `contact_address`, em qualquer estado. É o número que o cliente usou ou que já usamos com ele: dado do CRM, que sobrevive à retenção da Google;
- (b) leads cuja empresa tem `normalized_phone` igual. A retenção mantém o telefone de empresa que tem lead (`prospecting.service.ts:430-445`).

**Ordem de escolha**, primeira que existir:

1. lead da conversa **aberta** mais recente com o número;
2. lead da conversa encerrada mais recente;
3. lead cliente;
4. lead atualizado por último;
5. desempate por `id`.

**Por quê:** conversa aberta é o diálogo em curso; isso preserva o comportamento atual para o caso de lead único. Conversa encerrada é evidência real de que aquele número falou com aquele lead. O cliente vem antes do prospect para não empurrar um cliente de volta ao funil.

**Ambiguidade:** existe quando há mais de um candidato **e** dúvida real. Há dúvida real se:

- o escolhido nunca conversou neste número; ou
- outro candidato é cliente; ou
- outro candidato tem conversa **aberta** neste número.

Empresas que só compartilham o telefone (o schema prevê isso: telefone nunca unifica empresas) **não** travam o funil do prospect que está conversando. Esse caso segue como antes: `CONTACTED → REPLIED` e `AI_ACTIVE`.

Como um humano desfaz a ambiguidade: encerrar a conversa aberta do lead errado (ex.: marcá-lo `LOST` fecha as conversas). Lead sem conversa no número deixa de causar ambiguidade a partir da segunda mensagem, porque a primeira já cria a conversa do escolhido. Se o outro candidato for cliente, a ambiguidade continua até haver a marca de §5.2/§5.1 ou a revisão da identidade.

Com ambiguidade:

- a mensagem é guardada na conversa do lead escolhido;
- **o funil não avança** (`systemAdvance` não roda);
- handoff `POLICY_BLOCK` com `signal: AMBIGUOUS_CONTACT`, resumo "Número associado a N leads: confirmar a empresa antes de responder" e auditoria `whatsapp.inbound_ambiguous_contact` com `candidate_lead_ids`;
- `suggest()` recalcula a ambiguidade e nunca pede rascunho.

**Opt-out com número ambíguo:**

- o lead escolhido vai para `OPTED_OUT` (supressão da empresa, como hoje);
- **também** é criada a supressão do número no canal (`channel=WHATSAPP, normalized_contact=+número, source=CONTACT_REQUEST`), que bloqueia o mesmo número nos outros leads (`isSuppressed` confere canal+contato);
- é uma linha nova em tabela existente, sem mudança de schema.

Com uma oportunidade por lead ou várias, o lead é o mesmo (lead é único por empresa: `@@unique([organizationId, companyId])`). Oportunidades não são escolhidas nem tocadas. A auditoria guarda `won_opportunity_ids` para o humano.

## 4. Implementado na etapa 1 (sem schema, contrato, FSM ou enum)

| Arquivo | Mudança |
|---|---|
| `backend/src/modules/conversations/post-sale.ts` (novo) | `clientFacts`, `resolveLeadByPhone` (§3), `postSaleCategory` (palavras-chave pt-BR, com `shortcut:` comentado) e `POST_SALE_LABEL` |
| `backend/src/modules/conversations/handoff.ts` (novo) | `createHandoff(deps, tx, h)` extraído **sem mudança de comportamento** de `ConversationsService.createHandoff` (padrão de `applyInboundOptOut`). Objetivo: o consumidor `whatsapp-events` faz handoff sem dependência circular (`ConversationsModule` importa `WhatsAppModule`). Único acréscimo: `signal?` opcional, mesclado no payload da notificação |
| `conversations.service.ts` | `createHandoff` virou delegação de uma linha (mesma assinatura). Em `suggest()`, trecho pós-venda: calcula `client`/`ambiguous` a cada avaliação e passa `humanOnly` ao motor. Em `applyDecision`, repassa `signal` ao handoff |
| `decision-engine.ts` | Entrada nova `humanOnly: 'POST_SALE' \| 'AMBIGUOUS_CONTACT' \| null`. Depois da regra 2 e do possível opt-out, antes da regra 3: `HANDOFF` com `rule: 3`, `handoffReason: POLICY_BLOCK` e `signal`. Fica antes da regra 4: IA fora não vira `AI_UNAVAILABLE` e o rascunho nunca é pedido |
| `whatsapp/whatsapp.module.ts` (`received`) | Lookup pelo §3; conversa aberta do **lead escolhido** (ou a aberta sem número, ou nova `CHANNEL`); `systemAdvance` só sem ambiguidade; opt-out primeiro (o veredito é usado). Supressão do número quando o caso é ambíguo; depois `routeToHuman` (§2 itens 5 e 8), que relê o estado da conversa. Injeta `OutboxService` (global) |

Contratos usados sem alteração:

- `HandoffReason.POLICY_BLOCK` já tem rótulo no frontend;
- `NotificationType.HANDOFF` ("conversa aguarda humano");
- `payload` de notificação é JSON livre;
- `HumanHandoff.context` (`additionalProperties: false`) **não** recebe campo novo: a categoria vai no `summary`, no payload da notificação e na auditoria (sem texto do contato).

## 5. Propostas (dependem de aprovação; nenhuma implementada)

### 5.1 `HandoffReason`: motivos novos (Prisma enum + `HumanHandoff.schema.json` + rótulos no frontend)

Adicionar `POST_SALE` e `AMBIGUOUS_CONTACT`. Migration aditiva: `ALTER TYPE core.handoff_reason ADD VALUE 'POST_SALE'; … ADD VALUE 'AMBIGUOUS_CONTACT';`. No código, trocar `POLICY_BLOCK` + `signal` pelo motivo próprio (`decision-engine.ts`, `routeToHuman`).

**Por quê:** `POLICY_BLOCK` também significa "possível opt-out"; a fila humana precisa separar os dois casos.

### 5.2 Marca na conversa (Prisma + OpenAPI `Conversation`)

`messaging.conversations.purpose`, enum `core.conversation_purpose { PROSPECTING, POST_SALE }`, `NOT NULL DEFAULT 'PROSPECTING'`; exposto como `purpose` em `conversationView`.

- Gravado `POST_SALE` na criação pela ingestão e no `routeToHuman`.
- Não substitui o recálculo em `suggest()`, que continua (o lead pode virar cliente depois).
- **Sem novo estado de conversa:** `ConversationState` continua com os 5 estados; pós-venda não é estado de automação, é finalidade.

### 5.3 Notificação

Sem tipo novo: `HANDOFF` basta. Documentar no OpenAPI (`Notification.payload`) as chaves `signal` (`POST_SALE` | `AMBIGUOUS_CONTACT` | `POSSIBLE_OPT_OUT`) e `category` (`SUPPORT` | `PROJECT_CHANGE` | `NEW_SERVICE` | `GENERAL`). O frontend mostra o selo "Cliente — <categoria>".

### 5.4 Oportunidade nova para cliente (CRM; FSM de lead **sem** transição nova)

| Ponto | Proposta |
|---|---|
| `POST /v1/opportunities` | Aceitar lead `WON` (papel `sales`+, já é o padrão do guard para POST: `auth.guard.ts:39-40`). O lead **continua WON**, sem chamar `leads.transition`. Auditoria `opportunity.created` com `{ lead_id, for_client: true }` |
| `moveStage` | Com lead `WON`, não sincronizar o status do lead (`LEAD_STATUS_FOR_STAGE`) em nenhum estágio. Corrige também o bug do §1 item 9 |
| Contrato (`docs/contracts/README.md`, seção LeadStatus) | Acrescentar: "Lead `WON` (cliente) pode ter oportunidades novas abertas por `sales`+; o status do lead não muda" |
| Rejeitado | A transição `WON → INTERESTED`: devolveria o cliente ao funil (`prospecting_status` viraria `IN_NEGOTIATION`) e contraria a política |

O requisito novo é do tipo `FR-CRM-00x` (o Tech Lead define o ID).

### 5.5 Texto de contrato do motor e da conversa (`docs/contracts/README.md`)

- **AgentAction, regra 3:** "`signals.requests_human`, `signals.purchase_intent`, **lead cliente (WON ou com oportunidade WON) ou número associado a mais de um lead** → `HANDOFF`." A nova condição já está implementada como regra 3, depois da 2.
- **ConversationState, `AI_ACTIVE → HUMAN_PENDING`:** acrescentar "mensagem de cliente (pós-venda) ou de número ambíguo".
- **`AUTOMATION_PAUSED`:** registrar que mensagem de cliente só notifica.

### 5.6 Categorias de IA (para o Agente C implementar no `ai_engine`)

- **Entrada de `/v1/classify`:** `context.customer: boolean` (cliente) — `ai-schemas.ts` e o schema de entrada do engine. O engine **não** recebe status de oportunidade nem valores.
- **Saída (`AIClassification.schema.json`):** campo opcional novo `customer_topic`, com valores `SUPPORT`, `PROJECT_CHANGE`, `NEW_SERVICE` e `GENERAL`, preenchido só com `context.customer`.
  - Não usar novos valores de `intent`: o funil continua com as intenções atuais.
- **Com `context.customer`:** `recommended_action` sempre `HANDOFF` e `suggested_stage` sempre `null`.
  - `/v1/suggest-reply` já não é chamado para cliente.
  - Defesa em profundidade no engine: se chamado com `context.customer`, devolver rascunho vazio com `requires_human_review: true`.
- **Backend:** usar `customer_topic` quando a confiança for ≥ limiar; senão, a categoria por palavra-chave. O roteamento continua humano. Opt-out continua vindo do detector e de `signals.opt_out`.
- **Golden tests (C):** "queria mudar uma foto do site", "o site caiu", "quero orçamento de loja virtual" e "SAIR", com `customer=true`.

### 5.7 Índice (migration consolidada)

`CREATE INDEX conversations_org_channel_contact_idx ON messaging.conversations (organization_id, channel, contact_address);`. A ingestão consulta por número a cada mensagem.

### 5.8 Fora do escopo, registrado

- **Lead `OPTED_OUT` que escreve de novo:** o consumidor ainda abre conversa `AI_ACTIVE` vazia (comportamento coberto por `journey.int.ts` passo 14; envio barrado pela supressão). Proposta: criar a conversa já `CLOSED`, só para histórico. Mexe no comportamento testado pelo journey, então fica para decisão.
- **Humano abrindo conversa para cliente** (`POST /v1/conversations` com lead WON) cria `AI_ACTIVE`. Com §5.2 ela nasceria `purpose=POST_SALE`. O motor já bloqueia rascunho nela.

## 6. Testes

| Tipo | Arquivo | Casos |
|---|---|---|
| Unitário | `decision-engine.spec.ts` | `POST_SALE`/`AMBIGUOUS_CONTACT` → HANDOFF regra 3 sem rascunho, inclusive com IA fora; opt-out (detector, sinal da IA, supressão) vence; fora de `AI_ACTIVE` continua regra 2 |
| Unitário | `post-sale.spec.ts` | 10 frases → categoria |
| Integração | `backend/test/post-sale.int.ts` | Consumidor real `WhatsAppEventsProcessor`, AI Engine falso, gateway falso que nunca deve ser chamado. Venda feita pela API: oportunidade → proposta → PROPOSAL → WON |

Casos de integração:

1. **Cliente WON escreve de novo:**
   - conversa nova `HUMAN_PENDING`, venda `CLOSED` intacta;
   - handoff `POLICY_BLOCK`; notificação `signal: POST_SALE`, `category: PROJECT_CHANGE`;
   - auditoria sem o texto;
   - `suggest` sem `suggestion`, `draft_available: false` e **zero `/v1/suggest-reply`** na conversa;
   - oportunidade, lead, OUTBOUND e gateway iguais.
2. **Suporte:** `SUPPORT`, resumo "suporte", sem rascunho.
3. **Novo serviço:**
   - `NEW_SERVICE`; nenhuma oportunidade criada pelo sistema;
   - `viewer` → 403;
   - `it.todo` para "sales cria oportunidade para cliente" (§5.4).
4. **Pedido de saída:**
   - `OPTED_OUT`, supressão `CONTACT_REQUEST`, conversa `CLOSED`;
   - nenhum handoff nem auditoria de pós-venda;
   - WON intacta;
   - mensagem posterior só registrada, `STOP` regra 1 sem IA.
5. **Duas oportunidades (LOST + WON):** pós-venda, `won_opportunity_ids` certo, nenhuma oportunidade tocada.
6. **Mesmo número em dois leads (cliente + prospect):**
   - conversa aberta do prospect escolhida e levada a humano (`AMBIGUOUS_CONTACT`);
   - prospect não avança;
   - sem rascunho;
   - "SAIR" suprime também o número no canal;
   - mensagem seguinte não aciona ninguém, e o cliente continua WON.
7. **Empresas que só compartilham o telefone:** o prospect com conversa vai a `REPLIED`, fica `AI_ACTIVE` e não gera handoff nem auditoria de ambiguidade (sem trava no funil).
8. **Automação suspensa:**
   - pausada continua pausada e notifica;
   - `HUMAN_ACTIVE` não cria outro handoff;
   - devolvida à IA (`AI_ACTIVE`): `suggest` → HANDOFF regra 3 sem `/v1/suggest-reply`.
9. **Ollama volta depois de falha:**
   - IA fora (503): HANDOFF regra 3, `ai_available: false`, sem rascunho;
   - IA de volta: HANDOFF regra 3, classificação presente, zero `/v1/suggest-reply`;
   - nada enviado.

Os 7 casos de pós-venda/ambiguidade **falham no HEAD** (conferido revertendo os três arquivos de código, antes do caso 7 existir). Os casos 4 (opt-out) e 7 (telefone compartilhado) são guardas de regressão: o comportamento já era o esperado no HEAD.

**Etapa 2** (depois da aprovação):

- `it.todo` do §5.4: oportunidade nova por `sales`, lead continua WON, `moveStage` sem 409;
- `moveStage` → LOST de oportunidade aberta com outra WON;
- `purpose` na view;
- motivos `POST_SALE`/`AMBIGUOUS_CONTACT`;
- mapeamento de `customer_topic` (com C).

## 7. Riscos

- **Palavras-chave de categoria:** são heurística (falso positivo/negativo). Só rotulam para o humano, nunca decidem envio. Serão trocadas por `customer_topic` (§5.6).
- **Escolha do lead em número ambíguo:** a mensagem fica na conversa do lead escolhido. O humano precisa movê-la se a escolha estiver errada (não há "mover mensagem"; fica como pendência).
- **Conversa pausada de cliente:** cada mensagem recebida gera notificação para owner, admin e sales (não há deduplicação). Aceitável com o volume do MVP; deduplicar por conversa, se incomodar.
- **`suggest()` faz 2–3 consultas a mais:** cliente e, para WhatsApp, os candidatos do número.
- **Arquivo compartilhado:** `createHandoff` foi extraído de `conversations.service.ts`, arquivo compartilhado com A e C. O método do service ficou com a mesma assinatura, mas o diff toca o bloco (merge pode conflitar se A/C mexerem nele).
