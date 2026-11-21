# Contrato gateway WhatsApp ↔ backend NestJS

> **Status:** proposta v1 (2026-11-18), local ao pacote `@fareja/whatsapp-gateway`. Não está em `docs/contracts/`; o Tech Lead decide se e quando promover. Fonte da verdade: os schemas zod em [`../contracts/`](../contracts/), exportados como JSON Schema 2020-12 em [`../contracts/json/`](../contracts/json/) (`pnpm build && pnpm contracts:export`).
>
> Requisitos: FR-INT-001 (canal substituível), FR-MSG-002 (ingestão idempotente), FR-MSG-003 (sem envio após handoff), FR-MSG-004 (envio só pelo backend após política), FR-COMP-002 (opt-out antes de qualquer envio). Decisão: ADR-07.

O gateway **não decide nada comercial**. Ele (a) publica eventos normalizados e (b) executa envios que o backend assinou e reconfirma no instante do envio. Todo o resto (lead, conversa, `ConversationState`, `AgentAction`, supressão, handoff) é do backend.

## 1. Visão geral

```mermaid
sequenceDiagram
  participant WA as WhatsApp
  participant GW as Gateway
  participant Q as Redis (BullMQ whatsapp-events)
  participant BE as Backend NestJS
  WA->>GW: mensagem recebida
  GW->>GW: normaliza, dedupe, outbox cifrado
  GW->>Q: job (jobId = idempotency_key)
  Q->>BE: consumer → messaging.messages (único external_message_id)
  Note over BE: motor AgentAction decide RESPOND
  BE->>BE: cria autorização (uso único, TTL ≤ 300 s) e assina HMAC
  BE->>GW: POST /internal/v1/sessions/{sid}/messages
  GW->>GW: valida HMAC, expiração, uso único
  GW->>BE: POST /internal/v1/messaging/authorizations/{id}/verify
  BE-->>GW: ALLOWED | BLOCKED(reason)
  GW->>WA: envia (somente se ALLOWED)
  GW-->>BE: 202 external_message_id
  WA->>GW: ack (enviado/entregue/lido)
  GW->>Q: whatsapp.message.status.updated
```

## 2. Eventos (gateway → backend)

Transporte: fila BullMQ **`whatsapp-events`** no Redis do stack (env `WA_EVENTS_QUEUE`). Nome do job = `event_type`; `job.data` = envelope; `job.id` = `idempotency_key`. Opções de job definidas pelo gateway: `attempts: 8`, backoff exponencial de 2 s, `removeOnComplete` 7 dias, `removeOnFail` 30 dias. A interface `EventTransport` permite trocar por HTTP com HMAC sem mudar o resto.

### Envelope (`schema_version: "1.0"`)

| Campo | Tipo | Observação |
|---|---|---|
| `schema_version` | `"1.0"` | mudança incompatível → `"2.0"` |
| `event_id` | UUID | **determinístico** a partir de `idempotency_key` (mesmo fato → mesmo id) |
| `event_type` | enum | ver abaixo |
| `organization_id` | UUID | organização dona da sessão |
| `session_id` | `^[a-z0-9][a-z0-9-]{0,63}$` | uma sessão = um número = um processo do gateway |
| `occurred_at` | ISO 8601 | para mensagens recebidas, é o horário do WhatsApp |
| `idempotency_key` | `^[A-Za-z0-9._-]{1,200}$` | não contém telefone nem JID (usa hash) |
| `correlation_id` | string | |
| `payload` | objeto | por tipo |

### Tipos

| `event_type` | Payload | Quando |
|---|---|---|
| `whatsapp.connection.updated` | `state`, `previous_state`, `pairing_available`, `reconnect_attempt` | toda mudança de estado da sessão. QR e código de pareamento **nunca** viajam no evento |
| `whatsapp.message.received` | `external_message_id`, `remote_jid`, `phone_e164` (nulo para `@lid` sem número), `contact_name`, `message_type`, `text` (nulo para mídia sem legenda), `wa_timestamp`; aditivos opcionais `target_external_message_id` (alvo de `reaction`/`edit`/`revoke`) e `forwarded: true` | mensagem nova (`notify`) de terceiro em conversa individual. Histórico, mensagens próprias, grupos, `status@broadcast`, listas de transmissão, canais (`@newsletter`) e demais mensagens de protocolo são descartados. Mensagem temporária/visualização única é desembrulhada. `message_type` = `reaction` (texto = emoji; vazio = reação removida), `edit` (texto novo), `revoke` (apagada pelo contato, sem texto). Mídia nunca é baixada; coordenadas, vCard e nome de arquivo não saem do gateway |
| `whatsapp.message.status.updated` | `external_message_id`, `remote_jid`, `status`, `status_rank` | ack de mensagem enviada por nós |
| `whatsapp.session.disconnected` | `reason`, `will_reconnect`, `retry_in_ms`, `reconnect_attempt` | `transient`, `restart_required`, `logged_out`, `connection_replaced`, `reconnect_exhausted`, `logout_requested`, `wiped` |
| `whatsapp.session.authentication_failed` | `reason` (`credentials_rejected` \| `credentials_unreadable`), `provider_code` | credencial recusada (403/411/500) ou store adulterado/chave errada. Exige ação humana |

Estados de sessão: `idle`, `connecting`, `qr_pending`, `pairing_code_pending`, `open`, `reconnecting`, `logged_out`, `auth_failed`, `replaced`, `failed`, `stopped` (interno, não publicado como estado novo).

### O que o consumer do backend deve fazer

1. **Validar** o envelope contra `WhatsAppGatewayEvent.schema.json`; inválido → fila de falhas, sem efeito.
2. **Idempotência dupla:** (a) guardar `event_id` processado (ex.: `core.domain_events` ou tabela de inbox) e (b) usar as unicidades de domínio abaixo. Reentrega é normal: o outbox do gateway e o BullMQ garantem *at-least-once*.
3. **`whatsapp.message.received` → `messaging.messages`** (direção `inbound`): `INSERT ... ON CONFLICT (organization_id, external_message_id) DO NOTHING` (índice já previsto em docs/DATABASE.md). Resolver o contato por `phone_e164` (ou por `remote_jid` quando o telefone é nulo) → lead → conversa. Só depois de inserir de fato: transição `CONTACTED → REPLIED` e motor `AgentAction`. Ordenar a inbox por `wa_timestamp`, não pela ordem de chegada.
4. **`whatsapp.message.status.updated` → `messaging.delivery_events`** ligado à mensagem pelo `external_message_id` devolvido no 202 do envio. **Nunca regredir:** aplicar ao status corrente da mensagem só se `status_rank` > rank gravado (`PENDING 1 < SENT 2 < FAILED 3 < DELIVERED 4 < READ 5 < PLAYED 6`). Gravar o evento bruto mesmo quando não altera o status (auditoria). Status de mensagem ainda desconhecida (corrida entre o 202 e o ack): guardar e reconciliar.
5. **`connection.updated` / `session.*`**: atualizar o estado do canal da organização (tela SCR-071) e gerar notificação in-app (FR-NOTIF-001) para `logged_out`, `auth_failed`, `replaced`, `failed`. Enquanto a sessão não estiver `open`, não emitir autorizações de envio.

## 3. Envio (backend → gateway)

### 3.1 Autorização assinada

Para cada envio aprovado pelo motor de decisão (ou envio humano aprovado pela política §10.4 do SDD), o backend:

1. cria um registro de autorização **de uso único** com `authorization_id` (UUID), `organization_id`, `session_id`, `conversation_id`, `recipient`, `text_sha256`, `expires_at` (agora + no máximo **300 s**; o gateway recusa TTL maior) e estado `ISSUED`;
2. assina a string canônica com **HMAC-SHA256**, chave `GATEWAY_SEND_SIGNING_SECRET` (UTF-8), saída em hex minúsculo (64 caracteres).

**String canônica** — 8 linhas unidas por `\n` (LF, sem `\n` final), UTF-8, sem espaços extras, nesta ordem:

```
fareja-wa-send-v1
{organization_id}
{session_id}
{conversation_id}
{recipient}
{sha256_hex_minúsculo(text em UTF-8)}
{authorization_id}
{expires_at}
```

`expires_at` é usado **exatamente** como enviado no JSON (o gateway não reformata); recomenda-se `toISOString()` (ex.: `2026-11-18T12:05:00.000Z`). `recipient` é E.164 sem `+`. O texto entra só como hash; o gateway recalcula o hash do texto recebido, então trocar texto ou destinatário invalida a assinatura. `session_id` foi incluído além dos campos do briefing para impedir que uma autorização emitida para um número seja usada em outro.

**Vetor de teste** (verificado em `test/signature-vector.test.ts`):

| Entrada | Valor |
|---|---|
| segredo | `test-secret-do-not-use-in-production-0001` |
| organization_id | `0b6f3c1e-8a59-4c7e-9b1d-2f4a6c8e0a11` |
| session_id | `org-acme-01` |
| conversation_id | `5d2e7f90-1a3b-4c5d-8e9f-0a1b2c3d4e5f` |
| recipient | `5511987654321` |
| text | `Olá! Podemos conversar amanhã?` |
| sha256(text) | `f62a67b267a89b5bef8a004cacf18198c491199fc6212c9b479c3818bf125b6e` |
| authorization_id | `7c9e6679-7425-40de-944b-e07fc1f90ae7` |
| expires_at | `2026-11-18T12:05:00.000Z` |
| **signature** | `72b21b07f85310a3d25b43aaa27305a8cef9d20bd80c4bfdb49beea573cb70e6` |

### 3.2 Comando

`POST {GATEWAY_URL}/internal/v1/sessions/{session_id}/messages` com `Authorization: Bearer ${GATEWAY_INTERNAL_TOKEN}` e opcional `X-Correlation-ID`. Corpo (`WhatsAppSendTextCommand.schema.json`):

```json
{
  "organization_id": "…",
  "conversation_id": "…",
  "recipient": "5511987654321",
  "text": "…(1 a 4096 caracteres)",
  "correlation_id": "opcional",
  "authorization": { "authorization_id": "…", "expires_at": "…", "signature": "…64 hex" }
}
```

Ordem de verificação no gateway (para no primeiro erro, nada é enviado): token → schema → organização da sessão → HMAC (tempo constante) → expiração e TTL ≤ 300 s → sessão `open` → **uso único** (`SET NX EX` no Redis; Redis fora → recusa) → **callback de verificação no backend** → limite local de segurança (20/min por sessão) → provedor.

| HTTP | `code` | Significado |
|---|---|---|
| 202 | — | `{ authorization_id, external_message_id, remote_jid, status: "SENT_TO_PROVIDER" }`. Gravar `external_message_id` na mensagem de saída |
| 401 | `UNAUTHENTICATED`, `AUTH_MISSING`, `AUTH_INVALID_SIGNATURE`, `AUTH_EXPIRED`, `AUTH_TTL_TOO_LONG` | autorização ausente/ inválida |
| 403 | `ORGANIZATION_MISMATCH`, `BLOCKED_<reason>` | backend recusou na verificação |
| 409 | `AUTH_REPLAYED`, `SESSION_NOT_CONNECTED` | |
| 422 | `VALIDATION_FAILED` | |
| 429 | `GATEWAY_RATE_LIMITED` | rede de segurança do gateway; o limite comercial é do backend |
| 502 | `SEND_FAILED` | provedor falhou depois de tudo aprovado; a autorização está queimada |
| 503 | `BACKEND_UNAVAILABLE`, `REPLAY_STORE_UNAVAILABLE` | **fail closed**: nunca "envia mesmo assim" |

Erros seguem `ProblemDetails` (`type`, `title`, `status`, `code`, `requestId`). O backend **não deve** reenviar a mesma autorização após 4xx/5xx: emite uma nova se a política ainda permitir. Para não duplicar envio em caso de timeout do 202, a idempotência do envio é a própria autorização (uso único).

### 3.3 Callback de verificação (backend implementa)

`POST {BACKEND_INTERNAL_URL}/internal/v1/messaging/authorizations/{authorization_id}/verify`, rede interna, `Authorization: Bearer ${BACKEND_CALLBACK_TOKEN}`, `X-Correlation-ID`. Corpo (`WhatsAppVerifyAuthorizationRequest.schema.json`) — **sem o texto**, só o hash:

```json
{ "organization_id": "…", "session_id": "…", "conversation_id": "…", "recipient": "…", "text_sha256": "…", "expires_at": "…" }
```

Em **uma transação**, com lock na autorização e na conversa:

1. a autorização existe, está `ISSUED`, não expirou e todos os campos do corpo batem com o registro → senão `BLOCKED/NOT_AUTHORIZED`; já consumida → `BLOCKED/AUTHORIZATION_CONSUMED`;
2. contato em `core.contact_suppressions` ou lead `OPTED_OUT` → `BLOCKED/OPT_OUT` (FR-COMP-002);
3. conversa em `HUMAN_PENDING` ou `HUMAN_ACTIVE` e a autorização é de envio automático → `BLOCKED/HUMAN_HANDOFF` (FR-MSG-003); `AUTOMATION_PAUSED` → `BLOCKED/AUTOMATION_PAUSED`; `CLOSED` → `BLOCKED/CONVERSATION_CLOSED`;
4. janela/limite de taxa → `BLOCKED/RATE_LIMITED`;
5. caso contrário marca `CONSUMED` e responde `ALLOWED`.

Resposta **sempre HTTP 200** com `{"decision":"ALLOWED"}` ou `{"decision":"BLOCKED","reason":"…"}`. Qualquer outra resposta, corpo inválido, redirecionamento ou demora acima de 3 s é tratada pelo gateway como indisponível → envio recusado.

### 3.4 Consulta do resultado do envio

`GET {GATEWAY_URL}/internal/v1/sessions/{session_id}/sends/{authorization_id}` com `Authorization: Bearer ${GATEWAY_INTERNAL_TOKEN}`. Só leitura, sem efeito colateral. Serve ao job de reconciliação do backend para fechar envios cujo desfecho ele não conhece (ex.: a resposta do §3.2 se perdeu depois que o gateway chamou o provedor).

Resposta 200 (`WhatsAppSendOutcomeResponse.schema.json`):

```json
{ "authorization_id": "…", "state": "unknown" | "consumed" | "refused" | "sent", "external_message_id": "só em sent", "code": "só em refused" }
```

| `state` | Significado |
|---|---|
| `sent` | o provedor aceitou a mensagem; `external_message_id` é o mesmo do 202 |
| `refused` | passou do uso único e parou antes do provedor; `code` é `BACKEND_UNAVAILABLE`, `BLOCKED_<reason>` ou `GATEWAY_RATE_LIMITED` |
| `consumed` | passou do uso único **sem resultado registrado (ambíguo)**: envio ainda em andamento, falha do provedor (`SEND_FAILED`, que pode ter repassado a mensagem) ou falha ao gravar o resultado final |
| `unknown` | sem registro: recusada antes do uso único (autorização inválida/expirada, sessão fechada), nunca vista, registro expirado (> 24 h) ou gravação do registro falhou. Um replay (`AUTH_REPLAYED`) não grava nada e não altera o registro do primeiro uso |

O registro (`wa-gw:send-result:{session_id}:{authorization_id}` no Redis) vale **24 h** a partir da última gravação. A gravação é melhor esforço: falha do armazenamento nunca muda a resposta do §3.2, por isso `unknown` não prova que nada foi enviado.

O backend **nunca reenvia** com base nesta consulta: só registra `SENT` (em `sent`) ou `FAILED` (em `refused`; em `consumed`/`unknown`, conforme a própria política). Um novo envio sempre exige nova autorização.

| HTTP | `code` | Significado |
|---|---|---|
| 200 | — | corpo acima |
| 401 | `UNAUTHENTICATED` | token ausente/inválido |
| 404 | `SESSION_NOT_FOUND` | outra sessão |
| 422 | `VALIDATION_FAILED` | `authorization_id` não é UUID |
| 503 | `RESULT_STORE_UNAVAILABLE` | armazenamento (Redis) fora; tentar de novo depois |

## 4. API interna de operação (backend/admin → gateway)

Todas com Bearer `GATEWAY_INTERNAL_TOKEN`, na rede interna:

| Rota | Efeito |
|---|---|
| `GET /health` (aberta) | liveness |
| `GET /ready` (aberta) | 200 se o transporte de eventos está pronto e sem falhas; 503 `degraded` caso contrário. Traz `session_state` e `outbox_pending` |
| `GET /internal/v1/sessions/{sid}/status` | estado, `qr` (só em `qr_pending`), `pairing_code` (só em `pairing_code_pending`), `pairing_expires_at` (estimativa de validade do QR/código atual: 1º QR do socket 60 s, renovações 20 s, código 60 s; nulo fora do pareamento), tentativas, último motivo |
| `GET /internal/v1/sessions/{sid}/sends/{authorization_id}` | resultado do envio daquela autorização (§3.4): `unknown`, `consumed`, `refused` ou `sent`. Só leitura |
| `POST /internal/v1/sessions/{sid}/pairing` `{method:"qr"}` ou `{method:"code", phone}` | só modo real e sessão sem conexão (`idle`, `logged_out`, `auth_failed`, `replaced`, `failed`, `stopped` e, desde 2026-11-18, `qr_pending`/`pairing_code_pending` para renovar ou trocar de método); apaga credenciais antigas antes. Modo simulado → 409 `PAIRING_NOT_ALLOWED`; `open`/`connecting`/`reconnecting` → 409 `SESSION_BUSY` |
| `POST /internal/v1/sessions/{sid}/logout` `{confirm_session_id}` | desvincula o aparelho e apaga credenciais |
| `POST /internal/v1/sessions/{sid}/wipe` `{confirm_session_id}` | apaga credenciais locais sem falar com o WhatsApp |

O backend expõe essas ações só a `owner`/`admin`, com auditoria (`core.audit_log`), e exibe o QR apenas em Configurações → WhatsApp (SCR-071): `GET/POST /v1/messaging/whatsapp/pairing` e `POST /v1/messaging/whatsapp/logout` (FR-INT-003, `backend/src/modules/conversations/whatsapp/whatsapp-connection.ts`). QR e código nunca vão para evento, log, banco nem para a resposta guardada pela idempotência.

## 5. Pendências para o backend

- Tabela/registro de autorizações de envio (não existe em docs/DATABASE.md; proposta: `messaging.send_authorizations`).
- Consumer BullMQ `whatsapp-events` no processo `worker`.
- Endpoint de verificação (§3.3) e cliente do gateway (§3.2) atrás da porta `MessagingGateway` (FR-INT-001).
- Mapeamento `remote_jid`/`phone_e164` → contato/lead.
- Variáveis compartilhadas: `GATEWAY_INTERNAL_TOKEN`, `GATEWAY_SEND_SIGNING_SECRET`, `BACKEND_CALLBACK_TOKEN`, URL do gateway.
