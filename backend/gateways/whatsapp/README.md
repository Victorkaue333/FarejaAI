# @fareja/whatsapp-gateway

Gateway WhatsApp do Fareja.AI (ADR-07): um processo Node independente, **uma sessão = um número = um processo**.
Ele publica eventos normalizados para o backend e executa envios que o backend assinou e reconfirma no instante
do envio. Não decide nada comercial (lead, conversa, opt-out, handoff): isso é do backend.
Contrato completo em [`docs/backend-contract.md`](docs/backend-contract.md); propostas abertas em
[`docs/integration-proposals.md`](docs/integration-proposals.md).

> **Estado atual:** só o modo **simulado** está habilitado. O modo real (Baileys, cliente não oficial) está
> bloqueado por duas travas e **precisa de aprovação explícita** (veja "Habilitar uma sessão real").

<!-- atalhos-raiz -->
## ⚡ Atalhos da raiz

Da raiz do repositório (o `package.json` da raiz só tem atalhos; lista completa no [README principal](../../../README.md#raiz-orquestração)):

| Comando | O que faz |
| --- | --- |
| `pnpm run dev:gateway` | Compila e sobe o gateway no host (lê o `.env` da raiz, seção WhatsApp + `REDIS_URL`) |
| `pnpm run test:gateway` | Testes unitários do gateway |
| `pnpm run lint` · `pnpm run typecheck` · `pnpm run build` | Incluem o gateway junto dos outros pacotes |
| `pnpm run docker:up` · `docker:ps` · `docker:stop` | `docker:ps` e `docker:stop` já incluem o perfil `whatsapp`; `docker:up` **não** (suba o gateway com o comando da seção Docker) |

No pacote: `pnpm test:int` (integração com Redis), `pnpm contracts:export` (JSON Schemas) e `pnpm dev` (watch).

## 🏗️ Arquitetura

```mermaid
flowchart LR
  WA["WhatsApp"] <--> PRV["MessagingProvider: simulado ou Baileys"]
  subgraph GW["whatsapp-gateway (Node 24)"]
    PRV --> SM["SessionManager: estados e reconexão"]
    SM --> NRM["normalizer: só mensagem individual de terceiros"]
    NRM --> PUB["publisher: outbox cifrado"]
    SM --> CS[("EncryptedFileStore AES-256-GCM em /data")]
    PUB --> CS
    HTTP["http-server: API interna"] --> SND["SendService"]
    SND --> PRV
  end
  PUB -- "BullMQ whatsapp-events" --> RD[("Redis")]
  RD --> WK["worker do backend"]
  BE["backend NestJS"] -- "POST /internal/v1/sessions/id/messages" --> HTTP
  SND -- "POST .../authorizations/id/verify" --> BE
  SND -- "SET NX EX uso único" --> RD
```

`SessionManager`, `SendService` e o contrato de eventos só conhecem a interface `MessagingProvider`
(`connect`, `disconnect`, `logout`, `sendText`, `onEvent`, `status`). Trocar o provedor (por exemplo, pela
Cloud API oficial da Meta) não muda o resto. O gateway não acessa o banco: só recebe `BACKEND_INTERNAL_URL` e
`REDIS_URL`.

## 🎭 Modo simulado e modo real

| | `MESSAGING_MODE=simulated` (padrão) | `MESSAGING_MODE=baileys` |
|---|---|---|
| Provedor | `SimulatedProvider`: nada sai da máquina | `BaileysProvider`: sessão real do WhatsApp |
| Pareamento (`/pairing`) | 409 `PAIRING_NOT_ALLOWED` | QR ou código, só por operador autorizado |
| `WA_CREDENTIALS_KEY` | opcional (sem ela, outbox com chave efêmera) | **obrigatória** (32 bytes em base64) |
| `WA_REAL_SESSION_ENABLED` | ignorada | **precisa ser `true`**, senão o processo se recusa a subir |
| Estado | habilitado | **não habilitado; precisa de aprovação** |

```mermaid
flowchart TD
  S["Boot: loadConfig"] --> M{"MESSAGING_MODE"}
  M -- "simulated" --> SIM["SimulatedProvider"]
  M -- "baileys" --> T1{"WA_REAL_SESSION_ENABLED = true?"}
  T1 -- "não" --> X1["ConfigError: recusa subir"]
  T1 -- "sim" --> T2{"WA_CREDENTIALS_KEY com 32 bytes?"}
  T2 -- "não" --> X2["ConfigError: recusa subir"]
  T2 -- "sim" --> BAI["BaileysProvider"]
```

Ciclo de vida da sessão (`SessionManager`):

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> connecting
  connecting --> qr_pending
  connecting --> pairing_code_pending
  connecting --> open
  qr_pending --> open
  pairing_code_pending --> open
  open --> reconnecting: queda transitória
  reconnecting --> open
  reconnecting --> failed: 10 tentativas
  open --> logged_out
  open --> replaced
  connecting --> auth_failed: credencial recusada ou adulterada
```

Reconexão com backoff exponencial e *equal jitter* (base 1 s, teto 60 s, 10 tentativas; o código 515 tem um
reinício imediato). Os códigos 401, 403, 411, 500 e 440 **não** reconectam: exigem novo pareamento autorizado.
O estado interno `stopped` não é publicado.

## ✅ Envio: autorização assinada

O backend cria uma autorização de **uso único** (TTL de no máximo 300 s) e a assina com HMAC-SHA256 sobre uma string
canônica de 8 linhas (`fareja-wa-send-v1`, organização, sessão, conversa, destinatário, `sha256(texto)`,
autorização, expiração). O texto entra só como hash, então trocar texto ou destinatário invalida a assinatura.

```mermaid
sequenceDiagram
  participant BE as Backend
  participant GW as Gateway
  participant RD as Redis
  participant WA as Provedor
  BE->>GW: POST /internal/v1/sessions/id/messages com autorização assinada
  GW->>GW: token, schema, organização, HMAC, expiração e TTL
  GW->>GW: sessão open?
  GW->>RD: SET NX EX da autorização (uso único)
  GW->>BE: POST /internal/v1/messaging/authorizations/id/verify
  BE-->>GW: ALLOWED ou BLOCKED com reason
  GW->>GW: limite local de 20 por minuto
  alt ALLOWED
    GW->>WA: sendText
    GW-->>BE: 202 external_message_id
  else BLOCKED
    GW-->>BE: 403 BLOCKED_reason, nada enviado
  end
```

O gateway para no primeiro erro e **falha fechado**: backend fora, timeout de 3 s, 5xx, redirecionamento ou corpo
inválido viram 503 `BACKEND_UNAVAILABLE`; Redis fora vira 503 `REPLAY_STORE_UNAVAILABLE`. Uma autorização bloqueada
fica queimada (reenviar dá 409 `AUTH_REPLAYED`).

### Os 7 `BlockReason`

O backend responde sempre HTTP 200 com `{"decision":"ALLOWED"}` ou `{"decision":"BLOCKED","reason":"..."}`.

| `reason` | Quando | Resposta do gateway |
|---|---|---|
| `OPT_OUT` | contato suprimido ou lead `OPTED_OUT` | 403 `BLOCKED_OPT_OUT` |
| `HUMAN_HANDOFF` | conversa com humano e envio automático | 403 `BLOCKED_HUMAN_HANDOFF` |
| `NOT_AUTHORIZED` | autorização inexistente, expirada ou com campos divergentes | 403 `BLOCKED_NOT_AUTHORIZED` |
| `CONVERSATION_CLOSED` | conversa `CLOSED` | 403 `BLOCKED_CONVERSATION_CLOSED` |
| `AUTOMATION_PAUSED` | automação pausada | 403 `BLOCKED_AUTOMATION_PAUSED` |
| `RATE_LIMITED` | limite comercial do backend | 403 `BLOCKED_RATE_LIMITED` |
| `AUTHORIZATION_CONSUMED` | autorização já usada | 403 `BLOCKED_AUTHORIZATION_CONSUMED` |

Outros códigos de erro: 401 `AUTH_MISSING`, `AUTH_INVALID_SIGNATURE`, `AUTH_EXPIRED`, `AUTH_TTL_TOO_LONG`;
409 `SESSION_NOT_CONNECTED`; 422 `VALIDATION_FAILED`; 429 `GATEWAY_RATE_LIMITED` (rede de segurança local, o limite
comercial é do backend); 502 `SEND_FAILED`. Erros seguem `ProblemDetails`.

## 🔐 Armazenamento cifrado e outbox

- **`EncryptedFileStore`:** AES-256-GCM com IV aleatório por gravação, AAD = nome do arquivo, nome do arquivo =
  `sha256(chave)` (não vaza o JID), escrita atômica. Adulteração ou chave errada leva a `auth_failed` e não apaga nada
  em silêncio.
- **Outbox:** o evento é gravado **cifrado antes** de publicar e só é apagado depois do ack do Redis. Há timeout de 5 s
  no `queue.add`, retry com backoff e reenvio do que ficou no disco após reinício. Redis fora no boot não derruba o
  gateway; outbox ilegível (chave trocada) fica no disco sem quebrar o start.
- **Logs:** `pino` com `redact` (texto, telefone, JID, QR, assinatura, tokens); o código loga só um hash do JID.

```mermaid
flowchart LR
  EV["Evento do provedor"] --> NRM["Normaliza e dedupe: 20k em memória + chave determinística"]
  NRM --> OB[("Outbox cifrado em disco")]
  OB --> Q["queue.add em whatsapp-events"]
  Q -- "ack" --> DEL["Apaga do outbox"]
  Q -- "falha ou timeout 5 s" --> RT["Retry com backoff"]
  RT --> Q
```

## 📨 Fila BullMQ `whatsapp-events` e callback ao backend

Transporte: fila `whatsapp-events` (variável `WA_EVENTS_QUEUE`) no Redis do stack. Nome do job = `event_type`,
`job.data` = envelope versionado (`schema_version: "1.0"`), `job.id` = `idempotency_key`. Opções:
`attempts: 8`, backoff exponencial de 2 s, `removeOnComplete` de 7 dias e `removeOnFail` de 30 dias.
O `event_id` é um UUID determinístico da `idempotency_key`, e o backend repete a idempotência por unicidade de
`external_message_id`.

| `event_type` | Quando |
|---|---|
| `whatsapp.connection.updated` | toda mudança de estado da sessão (QR e código de pareamento **nunca** viajam no evento) |
| `whatsapp.message.received` | mensagem nova de terceiro em conversa individual (grupos, histórico, mensagens próprias e `status@broadcast` são descartados) |
| `whatsapp.message.status.updated` | ack de mensagem enviada; o status nunca regride (`STATUS_RANK`) |
| `whatsapp.session.disconnected` | queda, logout, wipe ou reconexão esgotada |
| `whatsapp.session.authentication_failed` | credencial recusada ou store ilegível; exige ação humana |

O **callback ao backend** é o `verify` do envio (`POST {BACKEND_INTERNAL_URL}/internal/v1/messaging/authorizations/{id}/verify`,
com `Bearer BACKEND_CALLBACK_TOKEN`, sem o texto, só o hash).

API interna de operação (Bearer `GATEWAY_INTERNAL_TOKEN`, comparado por hash em tempo constante; `/health` e `/ready`
são abertos): `GET /health`, `GET /ready`, `GET /internal/v1/sessions/{sid}/status`, `POST .../pairing`,
`POST .../logout` e `POST .../wipe` (os dois últimos exigem `confirm_session_id`).

## 🔧 Variáveis de ambiente

Validadas por zod em [`src/config.ts`](src/config.ts). No host, o `pnpm run dev:gateway` lê a seção WhatsApp do `.env`
da raiz (modelo em [`.env.example`](../../../.env.example)). Em container, o compose já define os valores de rede.

| Variável | Obrigatória | Padrão | Observação |
|---|---|---|---|
| `MESSAGING_MODE` | não | `simulated` | `simulated` ou `baileys` |
| `WA_REAL_SESSION_ENABLED` | só no modo real | `false` | segunda trava: sem `true`, `baileys` recusa subir |
| `WA_ORGANIZATION_ID` | sim | n/a | UUID da organização dona da sessão |
| `WA_SESSION_ID` | sim | `principal` no `.env.example` | `^[a-z0-9][a-z0-9-]{0,63}$` |
| `WA_DATA_DIR` | não | `./data` | sessão e outbox; no host `backend/gateways/whatsapp/data`, em container o volume `/data` |
| `WA_CREDENTIALS_KEY` | só no modo real | vazia | 32 bytes em base64 (`openssl rand -base64 32`); AES-256-GCM; sem ela no simulado o outbox é efêmero |
| `GATEWAY_HOST` | não | `127.0.0.1` | |
| `GATEWAY_PORT` | não | `3102` | |
| `GATEWAY_INTERNAL_TOKEN` | sim | n/a | mínimo 32 caracteres; Bearer das rotas internas |
| `GATEWAY_SEND_SIGNING_SECRET` | sim | n/a | mínimo 32 caracteres; chave do HMAC de envio |
| `BACKEND_INTERNAL_URL` | sim | `http://localhost:3101` no `.env.example` | em container, `http://backend:3101` |
| `BACKEND_CALLBACK_TOKEN` | sim | n/a | mínimo 32 caracteres; Bearer do `verify` |
| `REDIS_URL` | sim | n/a | `redis://` ou `rediss://` |
| `WA_EVENTS_QUEUE` | não | `whatsapp-events` | nome da fila BullMQ |
| `LOG_LEVEL` | não | `info` | `fatal` a `trace` ou `silent` |

Valores fixos no código: TTL máximo da autorização 300 s, timeout do `verify` 3 s, 20 envios por minuto por sessão,
reconexão com base 1 s, teto 60 s e 10 tentativas. Os três segredos (`GATEWAY_INTERNAL_TOKEN`,
`GATEWAY_SEND_SIGNING_SECRET`, `BACKEND_CALLBACK_TOKEN`) também são usados pelo backend.

Atenção: o `.env.example` usa `MESSAGING_PROVIDER=simulated` na seção do backend (`simulated` ou `whatsapp_gateway`),
enquanto o gateway usa `MESSAGING_MODE`. São variáveis diferentes (divergência registrada em
`docs/integration-proposals.md`).

## 🐳 Docker: perfil `whatsapp`

O serviço `whatsapp-gateway` do [`docker/compose.yml`](../../../docker/compose.yml) só sobe com o perfil `whatsapp`:

```sh
docker compose --env-file .env -f docker/compose.yml -f docker/compose.dev.yml \
  --profile core --profile ai --profile whatsapp up -d --build --no-deps --wait whatsapp-gateway
```

- Rede **`internal` apenas**: sem saída para a internet e sem porta publicada.
- `read_only`, `tmpfs: /tmp` e volume `whatsapp_sessions` em `/data`.
- `MESSAGING_MODE` fixo em `simulated` no compose; healthcheck em `GET /health` (porta 3100).
- O compose repassa `WA_CREDENTIALS_KEY` (vazia por padrão). No simulado, sem a chave o outbox usa uma chave
  efêmera e perde pendências num restart; no modo real o processo se recusa a subir sem ela.

```mermaid
flowchart LR
  subgraph INT["rede internal (sem internet)"]
    GW["whatsapp-gateway"]
    RD[("redis")]
    BE["backend"]
  end
  GW --> RD
  GW <--> BE
  GW --- VOL[("volume whatsapp_sessions: /data")]
  GW -. "sem saída" .-x NET["Internet"]
```

## 📦 Override do `libsignal@6.0.0`

`baileys@6.7.24` declara `libsignal` como dependência **git sem commit fixo**. O pnpm 11 bloqueia dependências
"exóticas" transitivas (`blockExoticSubdeps`), então a instalação falhava. O [`pnpm-workspace.yaml`](pnpm-workspace.yaml)
troca por `overrides: libsignal: 6.0.0`, do registry e com integridade no lockfile.

Verificado na Fase 1.3: o `gitHead` de `libsignal@6.0.0` é o mesmo commit do `master` de `whiskeysockets/libsignal-node`,
a publicação veio de GitHub Actions com proveniência, e o tarball é idêntico à árvore git. Ou seja, o override é
equivalente ao que o Baileys instalaria pelo git, só que fixado e com hash.

Upgrade: `baileys@7.x` (hoje só RC, não atualizar) já depende de `libsignal ^6.0.0`. Quando sair estável, atualize o
`baileys`, remova o `overrides`, revise `providers/baileys.ts` e `normalizer.ts` e rode a suíte.

## 🧪 Testes

| Suíte | Comando | O que cobre |
|---|---|---|
| Unitária | `pnpm run test:gateway` (da raiz) ou `pnpm test` (no pacote) | credential store, eventos, logs, envio (todos os `BlockReason`), sessão, vetor de assinatura, isolamento do simulado. 74 passaram e 1 foi pulado na Fase 1.3 (permissões 0700/0600, `skipIf(win32)`) |
| Integração | `pnpm test:int` (no pacote) | outbox e fila contra Redis real; **pulada** sem `WA_TEST_REDIS_URL` |
| Estático | `pnpm lint` · `pnpm typecheck` · `pnpm build` | eslint, `tsc` |

O Baileys só é exercitado com socket falso: nenhum teste abre sessão real. O vetor de assinatura de referência está em
`test/signature-vector.test.ts` e em [`docs/backend-contract.md`](docs/backend-contract.md).

## 🛑 Habilitar uma sessão real

> **Aprovado pelo dono em 2026-11-19** (número dedicado de WhatsApp Business; o dono assume o risco do Baileys).
> Passo a passo para parear, conferir, desconectar, fazer backup e o que fazer se cair:
> [`docs/runbooks/whatsapp-real.md`](../../../docs/runbooks/whatsapp-real.md). Docker: override
> `docker/compose.whatsapp-real.yml` (`pnpm run docker:up:whatsapp-real`). Sem credencial salva o gateway sobe em
> `idle` e não abre conexão até o dono clicar "Conectar".

**Não execute nada desta lista sem aprovação explícita do Victor, registrada em ADR ou decisão.** O Baileys é um cliente
não oficial: há risco de banimento do número e de quebra por mudança de protocolo. Resumo de
[`docs/reports/fase-1.3/whatsapp.md`](../../../docs/reports/fase-1.3/whatsapp.md), seção 7:

1. Aprovação explícita do Victor para usar cliente não oficial.
2. Base legal (LGPD) definida, com política de opt-out e retenção; prospecção só com contato permitido.
3. Número dedicado (nunca o pessoal), com WhatsApp Business.
4. Perfil de rede de saída próprio para o container (a rede `internal` não tem internet).
5. `WA_CREDENTIALS_KEY` gerada (32 bytes em base64) e guardada fora do repositório; preservar a chave junto do backup do
   volume `whatsapp_sessions`.
6. `MESSAGING_MODE=baileys` **e** `WA_REAL_SESSION_ENABLED=true`.
7. Backend com o `verify` validado ponta a ponta (opt-out, handoff e limites comerciais).
8. Pareamento por owner/admin em **Configurações → WhatsApp** do frontend (QR Code ou código de 8 caracteres), que usa `POST/GET /v1/messaging/whatsapp/pairing` do backend → `POST .../pairing` e `GET .../status` deste gateway. O QR é gerado no navegador e nunca é logado nem persistido.
9. Começar com volume mínimo, monitorando `whatsapp.session.*` e o rate limit; nada de envio em massa.

## Riscos conhecidos

- Dedupe e rate limit locais são em memória (perdidos no reinício); o backend repete as duas garantias.
- `test:int` é pulado por padrão; vale um job de CI com Redis de serviço.
- Um adaptador da Cloud API oficial da Meta exigiria webhook público (inverte a topologia de rede atual), templates
  aprovados e uma variante do normalizador.
