# @fareja/backend

NestJS 12 (monólito modular) + worker BullMQ. API pública `/v1` em `:3101` (contrato:
[`docs/contracts/openapi.backend.v1.yaml`](../docs/contracts/openapi.backend.v1.yaml)). Pacote isolado com
lockfile próprio; `@fareja/database` por `link:../database` (rode `pnpm --dir database install && pnpm --dir database build` antes).
`gateways/` (gateway WhatsApp) é outro pacote e fica fora de build, lint e testes daqui.

> **Como ler este README.** As seções "Scripts", "Ambiente" e "Convenções" são o guia operacional. As seções
> numeradas "1. … 8." (entre "Ambiente" e "Convenções") explicam **como o backend funciona e com quem fala**, com
> diagramas Mermaid. Tudo foi conferido no código em `src/**` e `test/**`; caminhos citados são relativos a
> `backend/`. Trechos marcados **(incerto)** ou **(pendente)** não puderam ser confirmados no código ou estão
> declarados como pendentes nele. O adaptador WhatsApp em `gateways/whatsapp` tem README próprio; aqui só aparece
> **como o backend conversa com ele**.

**Índice**

| Parte                                                           | Onde                                             |
| --------------------------------------------------------------- | ------------------------------------------------ |
| Scripts, testes de integração, ambiente                         | abaixo                                           |
| 1. Mapa de módulos e processos (API × worker)                   | [seção 1](#1-mapa-de-módulos-e-processos)        |
| 2. Pipeline de uma requisição                                   | [seção 2](#2-pipeline-de-uma-requisição)         |
| 3. Autenticação e sessão                                        | [seção 3](#3-autenticação-e-sessão)              |
| 4. Prospecção (estimativa → execução → candidatos → importação) | [seção 4](#4-prospecção)                         |
| 5. Máquinas de estado (lead, conversa, oportunidade)            | [seção 5](#5-máquinas-de-estado)                 |
| 6. Conversa, IA e motor de decisão                              | [seção 6](#6-conversa-ia-e-motor-de-decisão)     |
| 7. Filas, outbox e o que roda onde                              | [seção 7](#7-filas-outbox-e-o-que-roda-onde)     |
| 8. Comunicação com o resto do sistema                           | [seção 8](#8-comunicação-com-o-resto-do-sistema) |
| 9. Mapa de testes                                               | [seção 9](#9-mapa-de-testes)                     |
| 10. Solução de problemas                                        | [seção 10](#10-solução-de-problemas)             |

<!-- atalhos-raiz -->

## ⚡ Atalhos da raiz

Da raiz do repositório (o `package.json` da raiz só tem atalhos; lista completa no [README principal](../README.md#raiz-orquestração)):

| Comando                                               | O que faz                                                  |
| ----------------------------------------------------- | ---------------------------------------------------------- |
| `pnpm run dev:backend`                                | API em watch → http://localhost:3101 (lê o `.env` da raiz) |
| `pnpm run dev:worker`                                 | Build + worker (filas BullMQ)                              |
| `pnpm run dev:gateway`                                | Gateway WhatsApp em modo simulado                          |
| `pnpm run build:backend`                              | Build (`dist/main.js` e `dist/worker.js`)                  |
| `pnpm run test:backend` · `pnpm run test:backend:int` | Testes unitários · integração (containers descartáveis)    |

## Scripts

| Script                              | O que faz                                                                                                                                             |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dev`                               | `nest start --watch` lendo `../.env`                                                                                                                  |
| `build`                             | `tsc` → `dist/main.js` (API) e `dist/worker.js` (filas + outbox)                                                                                      |
| `start` / `start:worker`            | `node dist/main.js` / `node dist/worker.js`                                                                                                           |
| `db:generate`                       | gera o cliente Prisma em `database/` (usado pelo Dockerfile)                                                                                          |
| `lint`, `typecheck`, `format:check` | ESLint flat + typescript-eslint, `tsc --noEmit`, Prettier                                                                                             |
| `test`                              | unitários (FSMs, motor de decisão, política, assinatura do gateway, espelho dos schemas)                                                              |
| `test:int`                          | integração contra Postgres/Redis descartáveis (ver abaixo)                                                                                            |
| `seed:comercial`                    | dev: carga do material comercial (`docs/comercial/`) na organização do `DEV_OWNER_EMAIL` (ver "Documentos comerciais")                                |
| `repair:phones`                     | dev: repara telefones gravados com o erro do DDD 55 (empresas, conversas; supressões copiadas para o número certo); idempotente, imprime só contagens |

```bash
docker run --rm -d --name fareja-be-it-pg -e POSTGRES_PASSWORD=test -p 127.0.0.1:55433:5432 postgres:17.12-alpine
docker run --rm -d --name fareja-be-it-redis -p 127.0.0.1:56380:6379 redis:8.8-alpine
TEST_DATABASE_URL=postgresql://postgres:test@127.0.0.1:55433/postgres TEST_REDIS_URL=redis://127.0.0.1:56380/0 pnpm test:int
docker stop fareja-be-it-pg fareja-be-it-redis
```

`test:int` cria um banco `fareja_be_it_*`, aplica `prisma migrate deploy` de `database/` e o remove no fim; o Redis
de teste é esvaziado (`FLUSHDB`) — use um Redis só seu. AI Engine e gateway WhatsApp são servidores HTTP falsos.

## Ambiente (além do `.env.example` da raiz)

O processo recusa iniciar sem `AI_INTERNAL_TOKEN` e `SESSION_SECRET` (≥ 32 caracteres). Variável vazia = ausente.

| Variável                                                                                                                                          | Padrão           | Uso                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------ |
| `AI_ENGINE_TIMEOUT_MS`                                                                                                                            | `150000`         | classify/suggest/simulações (health e check: 5 s; index: 60 s)                                   |
| `AI_CONFIDENCE_THRESHOLD_DEFAULT`                                                                                                                 | `0.7`            | limiar enquanto `app_settings.ai_confidence_threshold` é nulo (proposta)                         |
| `SESSION_TTL_HOURS`                                                                                                                               | `168`            | validade da sessão                                                                               |
| `DEV_OWNER_EMAIL` / `DEV_OWNER_PASSWORD`                                                                                                          | —                | **só com `NODE_ENV=development`**: garante owner + "Organização Dev (fictícia)"                  |
| `MESSAGING_PROVIDER`                                                                                                                              | `simulated`      | `whatsapp_gateway` liga o adaptador do gateway (exige as 6 abaixo)                               |
| `GATEWAY_URL`, `GATEWAY_INTERNAL_TOKEN`, `GATEWAY_SEND_SIGNING_SECRET`, `GATEWAY_SESSION_ID`, `GATEWAY_ORGANIZATION_ID`, `BACKEND_CALLBACK_TOKEN` | —                | contrato em `gateways/whatsapp/docs/backend-contract.md`                                         |
| `GATEWAY_AUTH_TTL_S`                                                                                                                              | `120`            | TTL da autorização de envio (≤ 300)                                                              |
| `PLACES_PROVIDER`                                                                                                                                 | vazio            | `osm` = OpenStreetMap gratuito (ignora a chave); `google`; `simulated`; vazio = regra antiga     |
| `OVERPASS_URL`                                                                                                                                    | Overpass público | endpoint da Overpass API usado com `PLACES_PROVIDER=osm`                                         |
| `PLACES_REAL_CALLS_ENABLED`                                                                                                                       | `false`          | trava: Places real só com chave **e** `true`; só a chave = simulada (log `places_key_ignored`)   |
| `PLACES_CONTENT_TTL_HOURS`                                                                                                                        | `24`             | prazo do conteúdo da Places no banco (máx. 720); o worker apaga o vencido a cada 10 min          |
| `PROSPECTING_MAX_RESULTS_PER_SEARCH`                                                                                                              | `80`             | teto de empresas por execução (1–420)                                                            |
| `PROSPECTING_STALE_RUN_MINUTES`                                                                                                                   | `15`             | execução QUEUED/RUNNING sem progresso e sem job vivo → FAILED (varredura do worker a cada 1 min) |

## 1. Mapa de módulos e processos

Um único pacote gera **dois processos** da mesma imagem: a **API** (`src/main.ts` → `dist/main.js`, HTTP `/v1` em
`:3101`) e o **worker** (`src/worker.ts` → `dist/worker.js`, sem HTTP: consome filas BullMQ e roda os temporizadores
de manutenção). O worker carrega os **mesmos módulos** da API (`WorkerModule` importa `AppModule`; os controllers ficam
inertes) e acrescenta os consumidores.

```text
src/
  main.ts / worker.ts          bootstrap dos dois processos
  app.module.ts / worker.module.ts / app.setup.ts   composição, middlewares, CORS, filtro, OpenAPI de dev
  config/env.ts                zod do ambiente (APP_CONFIG); recusa iniciar sem segredos
  common/                      errors.ts (AppError, ProblemDetails) · http.ts (zp, UuidParam, CursorQuery, middlewares)
                               idempotency.ts (@Idempotent) · logger.ts (JSON, redação, AsyncLocalStorage do requestId)
  infra/                       infra.module.ts (PRISMA, REDIS) · queue/ (JobRegistry, JobsService, 3 filas)
                               google-places/ (PlacesClient real e simulado)
  modules/<nome>/              auth, organizations, leads, prospecting, crm, conversations (+ channel/ e whatsapp/),
                               compliance, ai-gateway, knowledge, studio, analytics, notifications, audit, health
```

### 1.1 Processos

```mermaid
flowchart TB
  subgraph API["Processo API: node dist/main.js"]
    MAIN["main.ts<br/>NestFactory.create + configureApp<br/>+ DevBootstrap.run só em development"] --> APP["AppModule<br/>controllers ativos em /v1<br/>+ /internal/v1 do gateway"]
  end
  subgraph WRK["Processo worker: node dist/worker.js"]
    WMAIN["worker.ts<br/>createApplicationContext<br/>sem HTTP"] --> WM["WorkerModule"]
    WM -->|"imports"| APP2["AppModule<br/>mesmos módulos, controllers inertes"]
    WM -->|"imports"| WAM["WhatsAppModule"]
    WM -->|"imports"| PM["ProspectingModule"]
    WM --> OB["OutboxPublisher<br/>a cada 1 s"]
    WM --> PMAINT["ProspectingMaintenance<br/>recuperação a cada 1 min<br/>retenção Places a cada 10 min"]
    WM --> JP["JobsProcessor<br/>fila jobs"]
    WM --> DEP["DomainEventsProcessor<br/>fila domain-events"]
    WM --> WEP["WhatsAppEventsProcessor<br/>fila whatsapp-events"]
  end
  PG[("PostgreSQL<br/>@fareja/database")]
  RD[("Redis")]
  APP --> PG
  APP --> RD
  APP2 --> PG
  OB --> PG
  OB --> RD
  JP --> RD
  DEP --> RD
  WEP --> RD
```

Fontes: `src/main.ts`, `src/worker.ts`, `src/worker.module.ts`, `src/app.module.ts`.

### 1.2 Módulos e dependências

Linha cheia = `imports` do Nest. Linha tracejada = injeção de um provider **global** (`@Global()`) ou uso de
função/tabela compartilhada. Globais: `ConfigModule`, `InfraModule`, `QueueModule`, `AuditModule`,
`NotificationsModule`, `ComplianceModule`, `AiClientModule`.

```mermaid
flowchart LR
  subgraph CORE["config, common e infra, globais"]
    CFG["ConfigModule<br/>APP_CONFIG"]
    INFRA["InfraModule<br/>PRISMA e REDIS"]
    QUEUE["QueueModule<br/>JobRegistry, JobsService<br/>filas jobs e domain-events"]
    PLACES["infra/google-places<br/>PLACES_CLIENT"]
  end
  subgraph SHARED["serviços transversais, globais"]
    AUDIT["audit<br/>AuditService e OutboxService"]
    NOTIF["notifications<br/>NotificationsService"]
    COMP["compliance<br/>ContactPolicyService<br/>supressão e permissão"]
    AIC["ai-gateway: AiClientModule<br/>AiEngineClient"]
  end
  subgraph DOM["módulos de negócio"]
    AUTH["auth<br/>AuthGuard APP_GUARD"]
    ORG["organizations"]
    LEADS["leads<br/>LeadsService e FSM"]
    PROS["prospecting"]
    CRM["crm<br/>oportunidades"]
    CONV["conversations"]
    WA["conversations/whatsapp<br/>WhatsAppModule"]
    AIG["ai-gateway: AiGatewayModule<br/>/ai e job ai.simulation"]
    KNOW["knowledge"]
    STUDIO["studio"]
    ANA["analytics"]
    HEALTH["health"]
  end
  PROS -->|"imports"| LEADS
  CRM -->|"imports"| LEADS
  CONV -->|"imports"| LEADS
  CONV -->|"imports"| WA
  WA -->|"imports"| LEADS
  CONV -.->|"política de envio"| COMP
  WA -.->|"política no callback"| COMP
  LEADS -.->|"supressão e permissão"| COMP
  CONV -.->|"classify e suggest"| AIC
  AIG -.-> AIC
  KNOW -.->|"indexação"| AIC
  HEALTH -.->|"probe"| AIC
  PROS -.->|"prospecting.run"| QUEUE
  AIG -.->|"ai.simulation"| QUEUE
  PROS -.-> PLACES
  LEADS -.->|"auditoria e outbox"| AUDIT
  CONV -.-> AUDIT
  CONV -.->|"handoff"| NOTIF
  WA -.->|"alerta de sessão"| NOTIF
  AUTH -.->|"sessão, rate limit"| INFRA
  STUDIO -.->|"lê oportunidade WON via Prisma"| INFRA
  ANA -.->|"leitura agregada via Prisma"| INFRA
  HEALTH -.-> INFRA
```

| Módulo (`src/modules/…`) | Responsabilidade                                                                                                                                                                                     | Fala com                                                            |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `auth`                   | login/logout/sessão, `AuthGuard` global (`APP_GUARD`), `DevBootstrap`                                                                                                                                | Postgres (`core.sessions`), Redis (rate limit), `audit`             |
| `organizations`          | criar organização (primeiro acesso), listar/convidar membros                                                                                                                                         | Postgres, `audit`, `studio/default-templates`                       |
| `leads`                  | **única porta de escrita de `LeadStatus`** (FSM), importação de empresas, notas/tags                                                                                                                 | Postgres, `audit`, outbox, `compliance/suppression`                 |
| `lead-import`            | importação de leads por CSV (FR-LEAD-006): prévia com mapeamento sugerido, deduplicação global e no arquivo, supressão, lote idempotente (`lead_imports`), fonte `csv_import` sem retenção da Places | Postgres, `leads`, regras puras de `prospecting`, `audit`           |
| `prospecting`            | estimativa, execução em job, deduplicação, candidatos, detalhes, importação, retenção                                                                                                                | Google Places, Postgres, fila `jobs`, `leads`                       |
| `crm`                    | oportunidades (kanban), atividades, propostas; alinha estágio ↔ `LeadStatus`                                                                                                                         | `leads`                                                             |
| `conversations`          | conversas, mensagens, handoff, sugestão + motor de decisão, envio humano, canais                                                                                                                     | AI Engine, `compliance`, `leads`, `notifications`, gateway WhatsApp |
| `conversations/whatsapp` | adaptador do gateway: autorização assinada, callback de verificação, consumidor `whatsapp-events`                                                                                                    | gateway WhatsApp, Redis, `compliance`                               |
| `compliance`             | permissões de contato, supressões, `ContactPolicyService` (porta única da política)                                                                                                                  | Postgres                                                            |
| `ai-gateway`             | `AiEngineClient` (global), `GET /ai/status`, testar provedor (admin), simulações em job                                                                                                              | AI Engine, fila `jobs`                                              |
| `knowledge`              | documentos de conhecimento versionados e indexação no AI Engine                                                                                                                                      | AI Engine                                                           |
| `documents`              | marca e dados de emissão, proposta em PDF (pdfmake), contrato com versões imutáveis, página Documentos                                                                                               | `crm`, Postgres                                                     |
| `studio`                 | catálogo de templates próprios e projeto de site para oportunidade `WON`                                                                                                                             | Postgres                                                            |
| `analytics`              | `GET /analytics/summary` (contagens calculadas na hora)                                                                                                                                              | Postgres                                                            |
| `notifications`          | alertas in-app gravados na transação do fato                                                                                                                                                         | Postgres                                                            |
| `audit`                  | `AuditService.record(tx, …)` e `OutboxService.emit(tx, …)`, sempre na transação da mudança                                                                                                           | Postgres                                                            |
| `health`                 | `GET /v1/health` público                                                                                                                                                                             | Postgres, Redis, AI Engine                                          |

Onde cada controller é registrado: `src/app.module.ts` (lista de `imports`). `PLACES_CLIENT` é criado pela fábrica do
`ProspectingModule` (`placesClientFor`), então **cada processo** (API e worker) tem a sua instância.

---

## 2. Pipeline de uma requisição

Ordem real do Nest: middleware → guard → interceptor → pipes → handler → filtro de exceção. Por isso o
`@Idempotent()` (interceptor) roda **antes** dos pipes zod e usa o corpo bruto para calcular o hash.

```mermaid
flowchart TD
  REQ["Requisição HTTP"] --> CORS["CORS com credentials<br/>origin = WEB_ORIGIN"]
  CORS --> CP["cookie-parser"]
  CP --> RC["RequestContextMiddleware<br/>aceita ou gera X-Request-ID<br/>log http_request ao terminar"]
  RC --> M{"Método muda estado?<br/>fora de GET, HEAD, OPTIONS<br/>e fora de internal/*"}
  M -->|"não"| G
  M -->|"sim"| CS{"CsrfMiddleware<br/>Origin = WEB_ORIGIN?<br/>ou Referer<br/>ou sem ambos e com X-Requested-With"}
  CS -->|"não"| E403["403 CSRF_REJECTED"]
  CS -->|"sim"| G
  G{"AuthGuard global"}
  G -->|"@Public"| IDEM
  G -->|"sem cookie ou sessão inválida"| E401["401 UNAUTHENTICATED"]
  G -->|"sessão ok"| ORGQ{"@AllowNoOrg?"}
  ORGQ -->|"sim"| IDEM
  ORGQ -->|"não"| ORGC{"Sessão tem organização e papel?"}
  ORGC -->|"não"| E403O["403 ORGANIZATION_REQUIRED"]
  ORGC -->|"sim"| ROLE{"Papel no mínimo o de @MinRole<br/>padrão: GET e HEAD viewer<br/>demais métodos sales"}
  ROLE -->|"não"| E403R["403 FORBIDDEN"]
  ROLE -->|"sim"| IDEM
  IDEM{"@Idempotent?"}
  IDEM -->|"sim"| IKEY["IdempotencyInterceptor<br/>ver diagrama abaixo"]
  IDEM -->|"não"| PIPE
  IKEY --> PIPE["Pipes: zp com zod no corpo e query<br/>UuidParam nos path params"]
  PIPE -->|"inválido"| E422["422 VALIDATION_FAILED<br/>uuid malformado: 404"]
  PIPE --> CTRL["Controller<br/>@CurrentActor"]
  CTRL --> SVC["Service<br/>toda query filtra organizationId"]
  SVC --> STORE[("Prisma e Redis<br/>mudança sensível: auditoria<br/>+ outbox na mesma transação")]
  STORE --> RES["Resposta JSON"]
  SVC -.->|"AppError, ZodError, Prisma P2002 e P2025, HttpException"| FILT["ProblemDetailsFilter<br/>application/problem+json<br/>com code e requestId"]
```

Detalhes conferidos no código:

- **Prefixo e rotas internas:** `app.setGlobalPrefix('v1', { exclude: INTERNAL_ROUTES })` (`src/app.setup.ts`). Rotas
  `internal/*` (gateway → backend) ficam fora de `/v1`, fora do CSRF (`src/app.module.ts`), fora do OpenAPI público e usam
  bearer próprio (`@Public()` + `BACKEND_CALLBACK_TOKEN`).
- **CORS:** `origin: WEB_ORIGIN`, `credentials: true`; permite `content-type`, `idempotency-key`, `x-request-id`,
  `x-requested-with`; expõe `x-request-id`, `idempotent-replayed`, `retry-after`.
- **Guard:** `src/modules/auth/auth.guard.ts`. O papel é lido do banco **a cada requisição** (`AuthService.resolve`):
  mudar o papel vale na próxima chamada. Decoradores em `src/modules/auth/auth.decorators.ts`.
- **ProblemDetails (RFC 9457):** `src/common/errors.ts`. Nunca devolve stack nem dado interno; 5xx vira `INTERNAL_ERROR`
  e é logado como `unhandled_error`. Violação de unicidade do Prisma (P2002) vira 409 `CONFLICT`; P2025 vira 404.
- **Logs:** uma linha JSON por evento em stdout; chaves como `password`, `token`, `secret`, `authorization`, `cookie`,
  `body`, `text`, `email`, `phone`, `contact` saem como `[redacted]` (`src/common/logger.ts`). O caminho do acesso não
  inclui a query string.

### 2.1 Idempotência (`@Idempotent()`)

Rotas com o decorator: `POST /conversations`, `…/messages`, `…/simulated-inbound`, `…/handoff`;
`POST /prospecting/searches`, `…/candidates/:placeId/details`, `…/searches/:runId/import`; `POST /studio/projects`.

```mermaid
flowchart TD
  A["Chegou comando com @Idempotent"] --> B{"Idempotency-Key presente<br/>8 a 128 caracteres ASCII visíveis?"}
  B -->|"não"| E1["400 IDEMPOTENCY_KEY_REQUIRED"]
  B -->|"sim"| C["Redis SET NX pending, TTL 120 s<br/>chave idem:org:MÉTODO:rota:sha256 da chave"]
  C -->|"Redis falhou"| E2["503 IDEMPOTENCY_UNAVAILABLE<br/>recusa em vez de arriscar executar duas vezes"]
  C -->|"reservou"| H["Executa o handler"]
  H -->|"sucesso"| S["Ao terminar a resposta guarda done<br/>status e corpo, TTL 24 h"]
  H -->|"erro"| D["DEL da chave<br/>erro não é guardado"]
  C -->|"já existia"| X{"Hash do corpo igual?"}
  X -->|"não"| E3["409 IDEMPOTENCY_KEY_REUSED"]
  X -->|"sim"| Y{"Estado"}
  Y -->|"pending"| E4["409 IDEMPOTENCY_IN_PROGRESS"]
  Y -->|"done"| R["Repete status e corpo<br/>header Idempotent-Replayed: true"]
```

Fonte: `src/common/idempotency.ts`. O escopo é organização + método + rota (`req.baseUrl + req.path`).

---

## 3. Autenticação e sessão

Fonte: `src/modules/auth/auth.service.ts`, `auth.controller.ts`, `auth.guard.ts`.

```mermaid
sequenceDiagram
  autonumber
  participant B as Navegador
  participant API as API AuthController
  participant R as Redis
  participant DB as PostgreSQL
  B->>API: POST /v1/auth/login email e senha, com Origin do frontend
  API->>R: MGET rl:login:ip e rl:login:ipe
  alt contador 20 por IP ou 5 por IP e e-mail na janela de 15 min
    API-->>B: 429 RATE_LIMITED com Retry-After 900
  end
  API->>DB: busca usuário por e-mail minúsculo
  Note over API: argon2id m=19456 KiB, t=2, p=1<br/>verifica SEMPRE, com hash fictício se o e-mail não existe
  alt usuário ausente, sem senha, senha errada ou desativado
    API->>R: INCR dos dois contadores, EXPIRE 900 s NX
    API-->>B: 401 INVALID_CREDENTIALS
  end
  API->>R: DEL contador IP e e-mail
  API->>DB: membership mais antiga do usuário
  Note over API: token = 32 bytes aleatórios em base64url
  API->>DB: tx cria core.sessions com HMAC-SHA256 SESSION_SECRET do token, expira em SESSION_TTL_HOURS
  API->>DB: mesma tx grava audit auth.login
  API-->>B: 204 Set-Cookie fareja_session httpOnly, SameSite=Lax, path /, Secure fora de localhost
  B->>API: qualquer rota com o cookie
  API->>DB: busca sessão por tokenHash, confere revogação, expiração e usuário ativo
  API->>DB: lê membership para papel atual, atualiza lastSeenAt a cada 5 min
  B->>API: POST /v1/auth/logout
  API->>DB: tx marca revokedAt e grava audit auth.logout
  API-->>B: 204 e limpa o cookie
```

Pontos que valem lembrar:

- O banco guarda só o **HMAC do token**, nunca o token: vazar o banco não revela sessões.
- O limite conta **só falhas** (logins válidos atrás do mesmo NAT não se bloqueiam). Se o Redis estiver fora, o limite
  é ignorado (fail-open, log `login_rate_limit_unavailable`); já a idempotência recusa (fail-closed).
- `Secure` do cookie = `WEB_ORIGIN` com host diferente de `localhost`, `127.0.0.1`, `[::1]` (`cookieSecure`).
- MVP: uma organização ativa por sessão (a mais antiga do usuário). Quem ainda não tem organização usa só as rotas
  `@AllowNoOrg()` (`/auth/session`, `/auth/logout`, `POST /organizations`).
- **Bootstrap de dev (`DevBootstrap`)**: roda só no processo da API (`main.ts`), só com `NODE_ENV=development` **e**
  `DEV_OWNER_EMAIL`/`DEV_OWNER_PASSWORD`. Faz upsert do usuário (reescreve o hash da senha a cada boot), cria
  "Organização Dev (fictícia)" com `app_settings` e templates padrão se o usuário ainda não tem membership. Nunca em
  `production` ou `test`.

---

## 4. Prospecção

Fontes: `src/modules/prospecting/*`, `src/infra/google-places/*`, `src/worker.module.ts`. Política de dados da Places:
`docs/reports/fase-1.3/places.md`.

### 4.1 Estimativa, confirmação e execução

```mermaid
sequenceDiagram
  autonumber
  participant U as Usuário
  participant API as API ProspectingService
  participant DB as PostgreSQL
  participant R as Redis BullMQ
  participant W as Worker
  participant G as PlacesClient
  U->>API: POST /v1/prospecting/estimates segmento, cidade, raio, max_calls
  API->>DB: cria search_runs sem status, expira em 15 min
  Note over API: calls_planned = min do pedido, de PROSPECTING_MAX_CALLS_PER_SEARCH,<br/>do teto da organização e de 22 (1 geocode + 7 pontos x 3 páginas)
  API-->>U: estimate_id, calls_planned, SKU, field mask, custo, chamadas restantes hoje, simulated
  U->>API: POST /v1/prospecting/searches estimate_id com Idempotency-Key
  API->>DB: teto diário de chamadas ou de dinheiro atingido?
  alt estourado
    API-->>U: 429 BUDGET_EXCEEDED
  end
  API->>DB: tx updateMany status null para QUEUED e audit prospecting.search_confirmed
  API->>R: enqueue prospecting.run com jobId igual ao id da execução e 1 tentativa
  alt fila indisponível
    API->>DB: marca FAILED
    API-->>U: 503 QUEUE_UNAVAILABLE
  end
  API-->>U: 202 com a execução QUEUED
  R->>W: JobsProcessor chama o handler prospecting.run
  W->>DB: QUEUED para RUNNING, condicional
  loop cada chamada da grade, geocode, depois páginas em largura
    W->>DB: reserve: lock de orçamento da organização
    Note over W,DB: para se a execução não está RUNNING, se atingiu calls_planned,<br/>ou se estourou o teto diário de chamadas ou de dinheiro
    W->>G: geocode ou searchText com field mask de busca
  end
  loop cada empresa encontrada
    W->>DB: persistCandidate, ver 4.2
  end
  W->>DB: counts e status final
  Note over W,DB: FAILED se houve erro da Places ou do processamento<br/>BUDGET_EXCEEDED se parou no teto diário<br/>COMPLETED nos demais casos, inclusive teto da busca
  U->>API: GET /v1/prospecting/searches/:runId acompanha o status
```

Tetos e orçamento:

| Teto                 | De onde vem                                                                                                                                                                                        | Efeito                                                                        |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Chamadas por busca   | `PROSPECTING_MAX_CALLS_PER_SEARCH` (padrão 7, máx. 21) e `app_settings.max_calls_per_search`                                                                                                       | limita `calls_planned`; esgotar encerra a busca como `COMPLETED` com parciais |
| Resultados por busca | `PROSPECTING_MAX_RESULTS_PER_SEARCH` (padrão 80, máx. 420)                                                                                                                                         | a grade para antes de gastar mais chamadas                                    |
| Chamadas por dia     | menor entre `PROSPECTING_DAILY_CALL_LIMIT` (padrão 50) e `app_settings.daily_call_limit`; dia em `America/Sao_Paulo`; soma Text Search das execuções confirmadas hoje + Place Details da auditoria | `BUDGET_EXCEEDED` (execução) ou 429 (confirmar e detalhes)                    |
| Dinheiro por dia     | `app_settings.places_price_table.daily_budget`, exige preço dos dois SKUs; sem preço de algum SKU bloqueia (fail-closed)                                                                           | mesmo efeito do teto diário                                                   |

A grade (`grid-search.ts`): 1 geocodificação, depois centro + 6 pontos de um hexágono a meio raio, até 3 páginas de 20 por
ponto, percorridas **em largura** (1ª página de todos os pontos antes da 2ª). Deduplica por `place_id`. Toda chamada,
inclusive a geocodificação, passa antes pela reserva de orçamento. Retentativa do BullMQ não existe para esse job
(`attempts: 1`): reentregar nunca gasta chamadas em dobro.

### 4.2 Resolução de identidade e deduplicação global (por candidato)

Cada empresa é gravada numa transação curta com **advisory locks** (`pg_advisory_xact_lock`) por `place:org:place_id` e
`nak:org:hash`, então buscas simultâneas não criam duplicatas.

```mermaid
flowchart TD
  P["Resultado da Places"] --> L["Locks: place_id e hash nome+endereço"]
  L --> U["INSERT ... ON CONFLICT organização + place_id DO UPDATE<br/>renova só campos da busca e expires_at<br/>status comercial, score e details intactos"]
  U --> S{"Já existia linha com esse place_id?"}
  S -->|"sim"| H1["Identidade PLACE_ID<br/>confiança ALTA, mesma empresa"]
  S -->|"não"| NK{"Outra empresa da organização<br/>com a mesma chave nome+endereço?"}
  NK -->|"sim"| LOW["NAME_ADDRESS<br/>confiança BAIXA<br/>linha própria + revisão PENDING"]
  NK -->|"não"| NONE["NONE, empresa nova"]
  H1 --> CL
  LOW --> CL
  NONE --> CL
  CL["classify: motivo de exclusão<br/>da empresa, do lead e das supressões<br/>MÉDIA e confirmadas herdam a exclusão da suspeita<br/>BAIXA pendente não filtra"] --> SR["search_run_results<br/>createMany skipDuplicates<br/>+ lead_sources com proveniência"]
  SR --> V{"Visão do candidato"}
  V -->|"exclusion_reason nulo<br/>e confiança ALTA ou NONE"| VN["new"]
  V -->|"exclusion_reason preenchido"| VP["previous"]
  V -->|"sem exclusão<br/>e confiança BAIXA ou MÉDIA"| VU["uncertain"]
```

Níveis de identidade (`resolveIdentity` em `prospecting.rules.ts`): `PLACE_ID` (alta) → `CNPJ` (alta) →
`DOMAIN_PHONE` (média) → `NAME_ADDRESS` (baixa). **Só confiança alta unifica**; média e baixa ficam em linha própria
com revisão em `company_match_reviews` e nunca unificam sozinhas.

- A chave nome+endereço é gravada como **SHA-256** (sem acento, caixa ou pontuação), nunca em claro.
- `DOMAIN_PHONE` só existe depois do Place Details (é quando domínio e telefone são conhecidos, ver 4.3).
- **(incerto / não alimentado)** o nível `CNPJ` existe na função pura e nos testes de regras, mas `ProspectingService`
  não consulta CNPJ em lugar nenhum (`grep -i cnpj src` só acha `prospecting.rules.ts` e o spec). Hoje a identidade real
  usa `place_id`, domínio+telefone e nome+endereço.
- Motivos de exclusão, por prioridade: `DO_NOT_CONTACT`, `CLIENT`, `PROPOSAL_REJECTED`, `IN_NEGOTIATION`,
  `ALREADY_CONTACTED`, `ALREADY_LEAD`. A busca **nunca altera** leads, contatos ou negociações existentes.

### 4.3 Candidatos, detalhes sob demanda e importação

```mermaid
sequenceDiagram
  autonumber
  participant U as Usuário
  participant API as API ProspectingService
  participant DB as PostgreSQL
  participant G as PlacesClient
  participant WS as checkWebsite
  participant L as LeadsService
  U->>API: GET /v1/prospecting/searches/:runId/candidates?view=new
  API->>DB: search_run_results filtrados pela visão new, previous ou uncertain
  API-->>U: itens com score, sinais, exclusão, match e contadores
  Note over U,API: Ver uma empresa de previous não autoriza novo contato
  U->>API: POST /v1/prospecting/candidates/:placeId/details com Idempotency-Key
  alt details ainda dentro de details_expires_at
    API-->>U: devolve do banco sem chamar a Places
  else precisa buscar
    API->>DB: teto diário de chamadas ou de dinheiro
    API->>G: details placeId com field mask de detalhes
    alt Places indisponível
      API-->>U: 503 PLACES_UNAVAILABLE
    end
    opt site próprio e não só rede social
      API->>WS: checkWebsite, só http e https, IP público, 3 redirecionamentos, 5 s
      WS-->>API: true ou false, nunca lança
    end
    Note over API,WS: com a Places simulada a checagem também é simulada, nada sai para a rede
    API->>DB: tx atualiza empresa, sinais, score-v1, normalized_domain e normalized_phone
    opt domínio e telefone iguais aos de outra empresa
      API->>DB: cria revisão MÉDIA, herda a exclusão da outra
    end
    opt empresa já tem lead em NEW
      API->>L: systemAdvance NEW para RESEARCHED
    end
    API->>DB: audit prospecting.details_fetched, conta no teto diário
  end
  U->>API: POST /v1/prospecting/searches/:runId/import place_ids até 200
  API->>DB: place_id fora da execução gera 422 CANDIDATE_NOT_IN_RUN
  API->>L: importCompanies somente das empresas sem exclusão
  L->>DB: createFromCompany idempotente por organização e empresa, status NEW, outbox lead.created
  API-->>U: created e duplicates
```

A verificação do site é a guarda SSRF de `website-check.ts`: valida o IP **no `lookup` do próprio socket** (sem janela de
DNS rebinding), bloqueia faixas privadas, loopback, link-local, CGNAT, multicast, reservadas, IPv6 local e IPv4
mapeado, e revalida cada salto de redirecionamento.

### 4.4 `FakePlacesClient` × `HttpPlacesClient`

```mermaid
flowchart TD
  S["Boot do ProspectingModule<br/>placesClientFor"] --> K{"GOOGLE_PLACES_API_KEY preenchida<br/>e PLACES_REAL_CALLS_ENABLED = true?"}
  K -->|"sim"| REAL["HttpPlacesClient<br/>log places_client mode=real<br/>X-Goog-Api-Key só no header<br/>3 tentativas, backoff 500 ms, timeout 10 s<br/>retenta 429, 5xx, rede e page token não pronto"]
  K -->|"não"| Q{"Chave preenchida?"}
  Q -->|"sim, só a chave"| WARN["loga places_key_ignored<br/>chave no .env nunca gera custo sem decisão explícita"]
  Q -->|"não"| FAKE
  WARN --> FAKE["FakePlacesClient<br/>log places_client mode=simulated<br/>place_id sim_, nome com fictícia"]
```

Execuções simuladas gravam `lead_sources.source = simulated_places`, e a flag `simulated` das respostas vem da auditoria
da confirmação (append-only), não da configuração atual. O `FakePlacesClient` gera empresas em memória no processo que
buscou (o worker): quando a API recebe `details`, ela reidrata repetindo a consulta da execução de origem (determinística).

### 4.4.0 `OsmPlacesClient` — fonte gratuita OpenStreetMap (FR-PROS-007)

`PLACES_PROVIDER=osm` troca o cliente em `placesClientFor` por `src/infra/osm/osm-places.client.ts` (mesma interface
`PlacesClient`; o serviço não muda de forma). Sem chave e sem custo; a chave do Google é ignorada.

- **Geocodificação**: Nominatim (`format=jsonv2`, `countrycodes=br`), User-Agent genérico `FarejaAI/0.1 (prospeccao local)`,
  no máximo 1 requisição/s e cache em memória por cidade.
- **Busca**: uma consulta Overpass `nwr(around:raio,lat,lon)` + `out center tags` no raio inteiro (a grade de 7 pontos
  da Google não é usada: 1 geocode + 1 Overpass = 2 chamadas). Resultados ordenados pela distância ao centro antes do
  teto `PROSPECTING_MAX_RESULTS_PER_SEARCH`. 429/504/timeout viram erro claro, sem retentativa.
- **Segmento → tags**: tabela `SEGMENT_RULES` (sinônimos pt-BR, sem acento/caixa; específicos antes de genéricos).
  Segmento fora da tabela vira busca por nome restrita a tags de empresa (até 200).
- **Candidato**: `place_id = osm:node/123` (dedup inalterada), endereço de `addr:*`, telefone de `phone`/`contact:*`,
  site de `website`/`contact:website`; Instagram/Facebook viram URL e caem em "só rede social". Sem nota, avaliações
  nem fotos (o score registra "sem dado na fonte").
- **Custo e tetos**: estimativa com custo 0; teto diário de chamadas vale para a busca; detalhes (`osm:` na rota,
  codificado com `%2F`) são uma consulta Overpass por id, sem custo e fora do teto.
- **Retenção**: ODbL permite guardar (com atribuição). `expires_at` = 30 dias só marca revalidação; a retenção da Google
  ignora `place_id LIKE 'osm:%'`, e o número copiado para a conversa fica com origem `OPENSTREETMAP` (migration
  `20261118230000_osm_provider`). `lead_sources.source = openstreetmap`; `source` sai na estimativa, na execução e no candidato.

### 4.4.1 Importação de leads por CSV (`modules/lead-import`, FR-LEAD-006)

- `POST /v1/leads/imports/preview` (multipart: `file` ou `text`, até 2 MB / 5.000 linhas): encoding (UTF-8 estrito, senão
  Windows-1252), separador (`,` `;` tab), cabeçalho e mapeamento sugerido por nome de coluna (pt/en). Nada é gravado.
- `POST /v1/leads/imports` (+ `mapping` em JSON com o índice da coluna de cada campo, `default_segment` opcional,
  `Idempotency-Key`): por linha, validação (marcadores como `-`, `N/A`, `não tem` contam como vazio) → duplicata no
  arquivo (inclui nome + telefone) → contato suprimido (telefone/e-mail em qualquer canal, ou telefone de empresa com
  supressão, lead `OPTED_OUT` ou `DO_NOT_CONTACT`) → identidade global com os locks da prospecção. `place_id`/CNPJ (alta) = mesma empresa (lead existente →
  duplicata; empresa sem lead → lead criado nela, sem sobrescrever dados); domínio+telefone (média) e nome+endereço
  (baixa) **nunca unificam**: a linha vai para "revisão" sem gravar nada, com o lead suspeito no relatório.
- Linha criada: empresa sem `expires_at` (dado do usuário, fora da retenção da Places), score provisório `score-v1`,
  lead `NEW` com `confirmed_name` = nome do CSV, tag = segmento, nota com e-mail/Instagram/observação e
  `lead_sources` (`source = csv_import`, `lead_import_id`). **Nenhuma permissão de contato** é criada.
- Lote (`prospecting.lead_imports`): impressão digital = sha256 do arquivo + mapeamento + cabeçalho + segmento. Reenviar
  o mesmo lote devolve o relatório gravado (`replayed: true`); em andamento → 409 `IMPORT_IN_PROGRESS`; lote
  interrompido (falha ou > 15 min) é retomado com o mesmo id. O arquivo nunca é gravado; relatório, log e auditoria
  (`leads.import.completed`) só têm contagens, números de linha, motivos e ids.

### 4.5 Manutenção (no worker)

| Tarefa                      | Frequência    | O que faz                                                                                                                                                                                                                                                                                                                                |
| --------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `recoverStuckRuns`          | a cada 1 min  | execução `QUEUED`/`RUNNING` sem progresso há mais de `PROSPECTING_STALE_RUN_MINUTES` (padrão 15) **e sem job vivo** na fila vira `FAILED` ("execução interrompida"), com as contagens já gravadas; **nunca reexecuta** (não gasta de novo)                                                                                               |
| `purgeExpiredPlacesContent` | a cada 10 min | apaga conteúdo vencido do Google (`expires_at` e `details_expires_at`, prazo `PLACES_CONTENT_TTL_HOURS`, padrão 24 h, máx. 720 h) e as cópias dele (motivos do score, nome/endereço em revisões, chave nome+endereço em claro vira hash); mantém `place_id`, sinais próprios, score/`rules_version`, status comercial e todo dado do CRM |

São `setInterval` dentro do processo worker (`ProspectingMaintenance` em `src/worker.module.ts`), **não** jobs repetíveis
do BullMQ. Com várias réplicas de worker cada uma roda a sua; as duas tarefas são idempotentes. Falha de um ciclo só gera
o log `maintenance_failed`.

---

## 5. Máquinas de estado

As tabelas de verdade são funções puras e testadas: `src/modules/leads/lead-status.fsm.ts`,
`src/modules/conversations/conversation-state.fsm.ts`, `src/modules/crm/crm.module.ts`. Contrato:
`docs/contracts/README.md`.

### 5.1 `LeadStatus`

"Sistema" = backend ou worker (`actor.kind = SYSTEM`). "Vendas" = usuário com papel `sales` ou superior. Transição
inválida = 409 `LEAD_TRANSITION_INVALID`; papel insuficiente = 403; pré-condição falha = 409
`LEAD_TRANSITION_PRECONDITION_FAILED`. Toda transição roda em transação com lock da linha e grava `stage_history` +
`audit_log` + outbox `lead.status_changed`.

```mermaid
stateDiagram-v2
  [*] --> NEW: importação via LeadsService
  NEW --> RESEARCHED: vendas ou sistema ao consultar Place Details
  RESEARCHED --> QUALIFIED: vendas com score e rules_version calculados
  QUALIFIED --> CONTACT_ALLOWED: vendas com permissão de contato válida e sem supressão
  CONTACT_ALLOWED --> CONTACTED: só sistema no primeiro envio confirmado
  CONTACTED --> REPLIED: só sistema ao receber mensagem
  REPLIED --> INTERESTED: vendas ou abertura de oportunidade
  INTERESTED --> PROPOSAL: vendas com proposta registrada
  PROPOSAL --> WON: vendas
  RESEARCHED --> LOST: vendas com motivo obrigatório
  QUALIFIED --> LOST: vendas com motivo obrigatório
  CONTACT_ALLOWED --> LOST: vendas com motivo obrigatório
  CONTACTED --> LOST: vendas com motivo obrigatório
  REPLIED --> LOST: vendas com motivo obrigatório
  INTERESTED --> LOST: vendas com motivo obrigatório
  PROPOSAL --> LOST: vendas com motivo obrigatório
  LOST --> RESEARCHED: só admin ou owner reabre
  NEW --> OPTED_OUT: qualquer estado exceto o próprio OPTED_OUT
  CONTACTED --> OPTED_OUT: vendas, sistema ou IA com opt-out
  WON --> [*]
  OPTED_OUT --> [*]
```

(`NEW → LOST` também é permitido pela regra "qualquer não terminal → LOST"; o diagrama mostra só os principais para
não poluir. `OPTED_OUT` aceita entrada de **qualquer** estado, inclusive `WON` e `LOST`, e é irreversível.)

Efeitos colaterais em `LeadsService.transition` (`src/modules/leads/leads.service.ts`):

- `OPTED_OUT`: cria `contact_suppressions` da empresa inteira **na mesma transação** (origem `AI_CLASSIFICATION_CONFIRMED`
  se o ator for o sistema, senão `USER_ACTION`).
- `OPTED_OUT`, `WON` e `LOST`: fecham as conversas abertas e cancelam handoffs `PENDING`/`ACCEPTED` na mesma transação.
- A situação comercial da **empresa** (`companies.prospecting_status`) acompanha (`prospectingStatusFor`):
  `CONTACTED` e `REPLIED` → `CONTACTED`; `INTERESTED` e `PROPOSAL` → `IN_NEGOTIATION`; `WON` → `CLIENT`;
  `OPTED_OUT` → `DO_NOT_CONTACT`; `LOST` com motivo `PROPOSAL_REJECTED` → `PROPOSAL_REJECTED` (outros motivos mantêm
  o atual). É isso que a prospecção usa para tirar empresas já trabalhadas da lista "novas".
- `PATCH /leads/:id` só altera tags e notas; **status nunca muda por ali**.

### 5.2 `ConversationState`

```mermaid
stateDiagram-v2
  [*] --> AI_ACTIVE: POST /conversations abre a conversa
  AI_ACTIVE --> AUTOMATION_PAUSED: POST /automation pausar
  AUTOMATION_PAUSED --> AI_ACTIVE: POST /automation retomar
  AI_ACTIVE --> HUMAN_PENDING: handoff do motor de decisão ou manual
  AUTOMATION_PAUSED --> HUMAN_PENDING: handoff
  HUMAN_PENDING --> HUMAN_ACTIVE: POST /handoff/accept
  HUMAN_ACTIVE --> AI_ACTIVE: POST /automation devolver à IA com motivo
  AI_ACTIVE --> CLOSED: lead WON, LOST ou OPTED_OUT
  AUTOMATION_PAUSED --> CLOSED: lead WON, LOST ou OPTED_OUT
  HUMAN_PENDING --> CLOSED: lead WON, LOST ou OPTED_OUT
  HUMAN_ACTIVE --> CLOSED: lead WON, LOST ou OPTED_OUT
  CLOSED --> [*]
```

- Só `AI_ACTIVE` permite envio automático e avaliação completa da sugestão (`allowsAutomaticSend`).
- `CLOSED` é terminal: uma nova conversa é aberta para o lead. A única origem de `CLOSED` no código é o fechamento em
  cascata de `LeadsService` (WON, LOST, OPTED_OUT).
- Handoff só parte de `AI_ACTIVE` ou `AUTOMATION_PAUSED` (`HANDOFF_FROM`). Em outro estado: 409
  `CONVERSATION_STATE_INVALID`. Aceitar sem handoff pendente: 409 `HANDOFF_NOT_PENDING`.
- Devolver à IA fecha o handoff com `RETURNED_TO_AI` e exige motivo (422).

### 5.3 Estágios da oportunidade e mapeamento para `LeadStatus`

```mermaid
stateDiagram-v2
  [*] --> INTERESTED: POST /opportunities, lead REPLIED ou INTERESTED
  INTERESTED --> PROPOSAL: PATCH stage
  INTERESTED --> LOST: PATCH stage com motivo
  PROPOSAL --> NEGOTIATION: PATCH stage
  PROPOSAL --> WON: PATCH stage
  PROPOSAL --> LOST: PATCH stage com motivo
  NEGOTIATION --> PROPOSAL: PATCH stage
  NEGOTIATION --> WON: PATCH stage
  NEGOTIATION --> LOST: PATCH stage com motivo
  WON --> [*]
  LOST --> [*]
```

| Estágio da oportunidade | `LeadStatus` alvo (`LEAD_STATUS_FOR_STAGE`)                                             |
| ----------------------- | --------------------------------------------------------------------------------------- |
| `INTERESTED`            | `INTERESTED`                                                                            |
| `PROPOSAL`              | `PROPOSAL` (exige proposta registrada, senão 409 `LEAD_TRANSITION_PRECONDITION_FAILED`) |
| `NEGOTIATION`           | `PROPOSAL` (o lead não tem estado próprio de negociação)                                |
| `WON`                   | `WON`                                                                                   |
| `LOST`                  | `LOST`, **só se não restar outra oportunidade aberta** do mesmo lead                    |

Ao mover o estágio, o `CrmService` chama `LeadsService.transition` **na mesma transação** (com o ator humano), a menos que
o lead já esteja no estado alvo. Criar a oportunidade com o lead em `REPLIED` o avança para `INTERESTED` pela FSM. As
propostas têm valor sempre digitado por humano; nenhum campo vem da IA.

---

## 6. Conversa, IA e motor de decisão

Fontes: `src/modules/conversations/*`, `src/modules/ai-gateway/*`, `src/modules/compliance/*`.

### 6.1 Mensagem recebida (simulada) → sugestão → decisão

`simulated-inbound` só existe fora de `production` (404 em production) e só em conversa de canal `SIMULATED`. O backend
**nunca envia resposta automática**: `RESPOND` é apenas devolvido na resposta da sugestão (envio automático é
**pendente**, comentário em `applyDecision`).

```mermaid
sequenceDiagram
  autonumber
  participant U as Usuário
  participant API as API ConversationsService
  participant DB as PostgreSQL
  participant POL as ContactPolicyService
  participant AI as AI Engine
  U->>API: POST /v1/conversations/:id/simulated-inbound texto, Idempotency-Key
  API->>DB: tx grava mensagem INBOUND simulada, idempotente por hash conversa e chave
  API->>DB: systemAdvance CONTACTED para REPLIED
  U->>API: POST /v1/conversations/:id/suggestions
  API->>DB: lead, até 30 mensagens recentes, supressão, app_settings
  API->>POL: canContact kind AUTOMATIC
  Note over API: decide inicial sem IA resolve a regra 1 por supressão<br/>e a regra 2 fora de AI_ACTIVE
  alt regra 1 por supressão ou conversa CLOSED
    Note over API: não chama a IA
  else
    API->>AI: POST /v1/classify, até 8 mensagens de histórico, contexto mínimo
    API->>DB: grava ai_runs CLASSIFY, sucesso, saída inválida ou falha
    Note over API: decide com a classificação
    opt ainda cabe rascunho, regra 4 ou maior
      API->>AI: POST /v1/suggest-reply com playbook_version e catálogo humano
      API->>DB: grava ai_runs SUGGEST_REPLY
      Note over API: decide final
    end
  end
  API->>DB: tx applyDecision grava decided_action e ai_run_id na mensagem
  opt signals.opt_out
    API->>DB: transição OPTED_OUT pelo sistema, supressão e fecha conversas
  end
  opt decisão HANDOFF
    API->>DB: createHandoff atômico, ver 6.3
  end
  API-->>U: decision, decision_rule, decision_reason, draft_available, classification, suggestion, handoff
```

Ponto fino: fora de `AI_ACTIVE` (regra 2, conversa não `CLOSED`) a IA **só classifica**, para que um pedido de opt-out
nunca passe despercebido (a regra 1 vence a 2); rascunho nunca é pedido nesse caso. Qualquer falha ao falar com a IA
(indisponível, 4xx, fora do schema) vira `output = null` em `runAi`, nunca propaga, e o motor responde `HANDOFF`
`AI_UNAVAILABLE` (com notificação `AI_UNAVAILABLE` para owner e admin).

### 6.2 Motor de decisão (`decision-engine.ts`)

Função pura; **a primeira regra verdadeira decide**. O limiar de confiança vem de
`app_settings.ai_confidence_threshold`, ou de `AI_CONFIDENCE_THRESHOLD_DEFAULT` (0,7) quando nulo. A confiança usada é a
**menor** entre a da classificação e a do rascunho.

```mermaid
flowchart TD
  IN["decide: classificação, rascunho,<br/>estado da conversa, supressão, limiar,<br/>política AUTOMATIC, auto-resposta"] --> R1A{"Regra 1<br/>contato suprimido<br/>ou lead OPTED_OUT?"}
  R1A -->|"sim"| STOP1["STOP regra 1"]
  R1A -->|"não"| R1B{"Regra 1<br/>signals.opt_out?"}
  R1B -->|"sim"| STOP2["STOP regra 1<br/>+ transição OPTED_OUT"]
  R1B -->|"não"| R2{"Regra 2<br/>conversa fora de AI_ACTIVE?"}
  R2 -->|"sim"| WAIT2["WAIT regra 2<br/>nada é enviado"]
  R2 -->|"não"| R3A{"Regra 3<br/>requests_human?"}
  R3A -->|"sim"| H3A["HANDOFF<br/>REQUESTED_BY_CONTACT"]
  R3A -->|"não"| R3B{"Regra 3<br/>purchase_intent?"}
  R3B -->|"sim"| H3B["HANDOFF<br/>PURCHASE_INTENT"]
  R3B -->|"não"| R4A{"Regra 4<br/>IA falhou, sem classificação<br/>ou sem rascunho?"}
  R4A -->|"sim"| H4A["HANDOFF<br/>AI_UNAVAILABLE"]
  R4A -->|"não"| R4B{"Regra 4<br/>menor confiança abaixo do limiar?"}
  R4B -->|"sim"| H4B["HANDOFF<br/>LOW_CONFIDENCE"]
  R4B -->|"não"| R5{"Regra 5<br/>guardrail_flags ou<br/>requires_human_review?"}
  R5 -->|"sim"| W5["WAIT regra 5<br/>com rascunho"]
  R5 -->|"não"| R6{"Regra 6<br/>política de canal AUTOMATIC nega?"}
  R6 -->|"sim"| W6["WAIT regra 6<br/>com rascunho"]
  R6 -->|"não"| R7A{"Regra 7<br/>auto-resposta desligada<br/>na organização ou na conversa?"}
  R7A -->|"sim"| W7A["WAIT regra 7<br/>com rascunho"]
  R7A -->|"não"| R7B{"IA recomendou algo<br/>diferente de RESPOND?"}
  R7B -->|"sim"| W7B["WAIT regra 7<br/>o backend não promove"]
  R7B -->|"não"| RESP["RESPOND regra 7<br/>devolvido, mas não enviado"]
```

### 6.3 Handoff atômico (`createHandoff`)

Uma única transação: `UPDATE conversations SET state = HUMAN_PENDING WHERE state IN (AI_ACTIVE, AUTOMATION_PAUSED)`
(0 linhas = 409) → cria `handoffs` `PENDING` (resumo das últimas mensagens, sem IA) → `audit_log` `handoff.created` →
outbox `handoff.created` → notificação `HANDOFF` (ao responsável, ou aos papéis padrão). Dispara por: motor de decisão
(`userId = null`, sistema) ou `POST /conversations/:id/handoff` (`reason = MANUAL`, usuário). Se a conversa mudou de
estado durante a avaliação da IA, a resposta vira `WAIT` regra 2 ("conversa mudou de estado").

### 6.4 Envio humano: política + canal

`POST /v1/conversations/:id/messages` (202, `@Idempotent()`) passa **sempre** por `ContactPolicyService.canContact`
(porta única da política: supressão, permissão, `OPTED_OUT`, estado da conversa) e depois pela porta
`MessagingChannel` (`src/modules/conversations/channel/messaging-channel.ts`). Política negada = 422 com o código
(`CONTACT_SUPPRESSED`, `CONTACT_PERMISSION_MISSING`, `LEAD_OPTED_OUT`, `CONVERSATION_STATE_BLOCKS_SEND`…). Permissão
é exigida para envio automático e para humano em canal real; humano em canal `SIMULATED` não exige (divergência
registrada com o SDD §10.4 em `contact-policy.ts`).

O canal da conversa é fixado em `open()`: `WHATSAPP` somente se `MESSAGING_PROVIDER=whatsapp_gateway` **e** a organização
for `GATEWAY_ORGANIZATION_ID` (uma sessão = um número = uma organização); senão `SIMULATED`.

```mermaid
sequenceDiagram
  autonumber
  participant U as Usuário
  participant API as ConversationsService
  participant POL as ContactPolicyService
  participant CH as WhatsAppGatewayChannel
  participant R as Redis
  participant GW as Gateway WhatsApp
  participant CB as SendAuthorizationService
  participant DB as PostgreSQL
  U->>API: POST /v1/conversations/:id/messages texto
  API->>POL: canContact kind HUMAN
  alt negado
    API-->>U: 422 com o código da política
  end
  alt conversa SIMULATED, SimulatedChannel
    API->>DB: tx mensagem SENT is_simulated, delivery_event simulado, last_outbound_at
  else conversa WHATSAPP
    API->>CH: send
    CH->>R: sessão conhecida e diferente de open? então 409 CHANNEL_NOT_CONNECTED
    CH->>DB: mensagem QUEUED
    CH->>R: grava a autorização de uso único, TTL GATEWAY_AUTH_TTL_S + 60
    CH->>DB: audit messaging.send_authorization.issued
    CH->>GW: POST /internal/v1/sessions/:id/messages com Bearer GATEWAY_INTERNAL_TOKEN e assinatura HMAC fareja-wa-send-v1
    GW->>CB: POST /internal/v1/messaging/authorizations/:id/verify com Bearer BACKEND_CALLBACK_TOKEN
    CB->>R: autorização existe, não consumida, campos e hash do texto conferem, não expirou
    CB->>DB: tx com lock da conversa e política canContact de novo
    CB->>R: SET NX consumida, só um verify vence
    CB-->>GW: 200 ALLOWED ou BLOCKED com motivo
    GW-->>CH: 202 com external_message_id ou 403 se BLOCKED
    CH->>DB: mensagem SENT com external_message_id e last_outbound_at
  end
  API->>DB: tx systemAdvance CONTACT_ALLOWED para CONTACTED e audit message.sent
  API-->>U: 202 com a mensagem
```

- A **autorização assinada** cobre organização, sessão, conversa, destinatário E.164, SHA-256 do texto, id da
  autorização e expiração (`signSendAuthorization`, `gateway-contract.ts`). O gateway reconfirma no callback antes de
  enviar. Qualquer erro interno no callback resulta em `BLOCKED` (fail-closed) com HTTP 200 sempre.
- Sem retentativa: autorização é de uso único; nova tentativa = nova autorização. Timeout de envio de 15 s: a mensagem
  fica `QUEUED` sem `external_message_id` e a resposta é 502 `GATEWAY_UNAVAILABLE` (**reconciliação pendente**).
- `SimulatedChannel` não transporta nada; só registra.
- O callback responde 404 se `BACKEND_CALLBACK_TOKEN` não estiver configurado e 401 com token errado (comparação em
  tempo constante).

### 6.5 Consumidor `whatsapp-events`

O gateway publica eventos na fila BullMQ `whatsapp-events` (Redis); só o **worker** consome
(`WhatsAppEventsProcessor` → `WhatsAppEventsService`).

```mermaid
flowchart TD
  GWQ["Gateway publica na fila whatsapp-events"] --> P["WhatsAppEventsProcessor<br/>valida com zod GatewayEvent schema 1.0"]
  P -->|"fora do schema"| UR["UnrecoverableError<br/>vai direto para falhas, sem retentativa"]
  P -->|"ok"| ORG{"Organização conhecida?"}
  ORG -->|"não"| ERR["Erro: o job falha<br/>retentativa conforme as opções do produtor"]
  ORG -->|"sim"| INB["tx: grava core.domain_events com<br/>idempotency_key wa-event:event_id e published_at já preenchido<br/>repetido = ignorado"]
  INB --> T{"event_type"}
  T -->|"message.received"| RCV["acha ou cria a conversa WHATSAPP pelo telefone<br/>grava mensagem INBOUND, skipDuplicates<br/>CONTACTED para REPLIED"]
  T -->|"message.status.updated"| ST["grava delivery_event bruto<br/>status da mensagem só avança pelo rank<br/>mensagem desconhecida: RetryLaterError"]
  T -->|"connection.updated"| CN["Redis wa:session-state da organização<br/>logged_out, auth_failed, replaced ou failed: notifica owner e admin"]
  T -->|"session.disconnected"| DC["sem reconexão: alerta"]
  T -->|"session.authentication_failed"| AF["Redis auth_failed e alerta"]
```

Telefone sem E.164 (`phone_e164` nulo) ou contato sem lead da organização é descartado com o log
`whatsapp_inbound_unresolved`. **(incerto)** as opções de retentativa/backoff desses jobs são definidas por quem
enfileira (o gateway); este pacote só consome. O alerta de sessão usa o tipo `QUEUE_FAILURE` com `payload.kind =
whatsapp_session` (atalho declarado no código: `NotificationType` não tem tipo de canal).

---

## 7. Filas, outbox e o que roda onde

```mermaid
flowchart LR
  subgraph APIP["Processo API"]
    SVC["Services<br/>transação com mudança<br/>+ AuditService + OutboxService.emit"]
    JS["JobsService.enqueue"]
  end
  subgraph PGX["PostgreSQL"]
    DE[("core.domain_events<br/>published_at nulo = pendente")]
  end
  subgraph REDISX["Redis BullMQ"]
    QJ["fila jobs"]
    QD["fila domain-events"]
    QW["fila whatsapp-events"]
  end
  subgraph WRKP["Processo worker"]
    OBX["OutboxPublisher<br/>1 s, lote 100<br/>FOR UPDATE SKIP LOCKED"]
    JPX["JobsProcessor"]
    DEPX["DomainEventsProcessor"]
    WEPX["WhatsAppEventsProcessor"]
    REG["JobRegistry<br/>prospecting.run<br/>ai.simulation"]
  end
  GWX["Gateway WhatsApp"]
  SVC -->|"mesma transação"| DE
  JS --> QJ
  DE --> OBX
  OBX -->|"addBulk, jobId = id do evento<br/>5 tentativas, backoff 2 s"| QD
  OBX -->|"marca published_at"| DE
  QJ --> JPX
  JPX -->|"pelo nome do job"| REG
  QD --> DEPX
  DEPX -->|"handlers por event_type"| REG
  GWX --> QW
  QW --> WEPX
```

| Fila              | Produtor                    | Consumidor (worker)                                                | Observações                                                                                                                                                                          |
| ----------------- | --------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `jobs`            | API (`JobsService.enqueue`) | `JobsProcessor` despacha pelo nome para o handler do `JobRegistry` | padrão 3 tentativas, backoff exponencial de 2 s, guarda 1000 concluídos e 5000 falhos; `prospecting.run` e `ai.simulation` usam 1 tentativa; nome sem handler = `UnrecoverableError` |
| `domain-events`   | `OutboxPublisher` (worker)  | `DomainEventsProcessor` chama `JobRegistry.eventHandlers(tipo)`    | **hoje nenhum consumidor está registrado** (`JobRegistry.onEvent` não é chamado em `src/`); o tipo sem consumidor é apenas confirmado                                                |
| `whatsapp-events` | gateway WhatsApp            | `WhatsAppEventsProcessor`                                          | ver 6.5                                                                                                                                                                              |

- **Outbox (FR-EVT-001):** o evento é gravado em `core.domain_events` na **mesma transação** da mudança. Emitem hoje:
  `lead.created`, `lead.status_changed` (`LeadsService`) e `handoff.created` (`ConversationsService`). Ações
  de auditoria (`audit_log`) são separadas e também transacionais.
- O publicador lê pendentes com `FOR UPDATE SKIP LOCKED` (seguro com várias réplicas), enfileira com
  `jobId = id do evento` (sem duplicata na fila) e marca `published_at`. Eventos `wa-event:*` já nascem publicados e
  funcionam como inbox de idempotência.
- Registro de job novo: `JobRegistry.register(nome, handler)` em `onModuleInit` + `JobsService.enqueue(nome, dados, { jobId })`.
  Só o worker consome; a API apenas enfileira (mas também executa o `onModuleInit`, por isso o registro duplicado de
  nome lança erro).

**O que roda onde**

| Responsabilidade                                                      |   API (`main.js`)    | Worker (`worker.js`) |
| --------------------------------------------------------------------- | :------------------: | :------------------: |
| HTTP `/v1` e callback `/internal/v1/...`                              |         sim          |         não          |
| `DevBootstrap` (só development)                                       |         sim          |         não          |
| Enfileirar jobs                                                       |         sim          |         não          |
| `prospecting.run`, `ai.simulation`                                    |         não          |         sim          |
| Publicação da outbox                                                  |         não          |      sim (1 s)       |
| Consumo de `domain-events` e `whatsapp-events`                        |         não          |         sim          |
| Recuperação de execuções presas (1 min) e retenção da Places (10 min) |         não          |         sim          |
| `placesClientFor` (cliente da Places)                                 | sim (para `details`) |  sim (para buscar)   |

---

## 8. Comunicação com o resto do sistema

```mermaid
flowchart LR
  FE["Frontend<br/>navegador"] -->|"HTTPS /v1 com cookie fareja_session<br/>CORS credentials, origin = WEB_ORIGIN<br/>Idempotency-Key e X-Request-ID"| BE["Backend API<br/>:3101"]
  BE -->|"Prisma via @fareja/database<br/>DATABASE_URL"| PG[("PostgreSQL")]
  BE -->|"ioredis REDIS_URL<br/>idempotência, rate limit<br/>autorizações e estado da sessão WA"| RD[("Redis")]
  WK["Backend worker"] -->|"Prisma"| PG
  WK -->|"BullMQ"| RD
  BE -->|"enfileira jobs"| RD
  BE -->|"HTTP /health, /v1/classify, /v1/suggest-reply<br/>/v1/knowledge/index, /v1/simulations/run, /v1/providers/check<br/>Bearer AI_INTERNAL_TOKEN e X-Request-ID"| AI["AI Engine<br/>AI_ENGINE_URL"]
  BE -->|"POST /internal/v1/sessions/:id/messages<br/>GET /internal/v1/sessions/:id/status<br/>Bearer GATEWAY_INTERNAL_TOKEN + autorização assinada"| GW["Gateway WhatsApp<br/>GATEWAY_URL"]
  GW -->|"POST /internal/v1/messaging/authorizations/:id/verify<br/>Bearer BACKEND_CALLBACK_TOKEN"| BE
  GW -->|"publica eventos na fila whatsapp-events"| RD
  WK -->|"consome whatsapp-events"| RD
  WK -->|"Text Search e Place Details<br/>só com chave e PLACES_REAL_CALLS_ENABLED=true"| GP["Google Places API"]
  BE -->|"details sob demanda<br/>mesma regra de chave"| GP
  WK -->|"checkWebsite SSRF-safe<br/>ou simulado"| WEB["Sites das empresas"]
  BE -->|"checkWebsite SSRF-safe<br/>ou simulado"| WEB
```

**Frontend.** Cookie de sessão + CORS com credenciais restrito a `WEB_ORIGIN` (uma origem exata, com esquema e porta).
Escrita exige `Origin`/`Referer` igual a `WEB_ORIGIN` (ou `X-Requested-With` em cliente não-navegador). Todo erro volta
como `application/problem+json` com `requestId`, o mesmo valor do header `X-Request-ID`. O contrato é
`docs/contracts/openapi.backend.v1.yaml`; fora de produção o OpenAPI gerado sai em `GET /v1/docs-json`.

**PostgreSQL e Redis.** O Postgres é acessado só pelo cliente de `@fareja/database` (`createPrismaClient`, provedor
`PRISMA` em `src/infra/infra.module.ts`); toda query filtra `organizationId`. O Redis (`REDIS`) usa
`maxRetriesPerRequest: 1`, para falhar rápido com ele fora. Chaves usadas: `idem:*` (idempotência), `rl:login:*` (limite
de login), `wa:sendauth:*` e `wa:sendauth:*:consumed` (autorizações de envio), `wa:session-state:*` (estado da sessão do
gateway) e as filas BullMQ.

**AI Engine** (`src/modules/ai-gateway/ai-engine.client.ts`). Cliente tipado: `Authorization: Bearer AI_INTERNAL_TOKEN`,
`X-Request-ID` propagado, timeout por chamada (`AI_ENGINE_TIMEOUT_MS`, padrão 150 s; health e check de provedor 5 s;
indexação 60 s), **uma** retentativa só em erro de rede (nunca em timeout nem em resposta HTTP). Toda resposta é validada
com zod: fora do schema = `invalid_output`. 5xx ou rede = `unavailable`; 4xx = `rejected` (401 loga
`ai_engine_unauthorized`, sinal de token divergente). Em conversas, qualquer falha vira `HANDOFF AI_UNAVAILABLE`; na base
de conhecimento, o documento fica salvo com `index_status = FAILED`. Detalhes dessas chamadas, no lado do engine,
ficam no README do AI Engine.

**Gateway WhatsApp.** O backend só emite autorizações e consome eventos; os internos do gateway não são descritos aqui
(contrato: `gateways/whatsapp/docs/backend-contract.md`). Ativação: `MESSAGING_PROVIDER=whatsapp_gateway` com as seis
variáveis `GATEWAY_*`/`BACKEND_CALLBACK_TOKEN` (a validação do ambiente falha cedo se faltar alguma).

**Google Places.** Ver 4.4. Sem a trava, tudo é simulado.

### 8.1 Endpoints de saúde e status

| Endpoint                     | Auth             | Semântica                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/health`             | pública          | sonda em paralelo (2 s cada) Postgres, Redis e AI Engine. **Banco fora = 503 `down`**. Redis **ou** AI Engine fora = **200 `degraded`** (o compose só sobe o frontend com o backend saudável, inclusive sem o perfil `ai`). Corpo: `{ status, checks: { db, redis, ai_engine } }`                                                                                                                                                                                |
| `GET /v1/ai/status`          | sessão (viewer+) | estado observado agora: `engine` `up`/`down`, `ollama` `reachable`/`unreachable`/`unknown`, `model`, `model_available`, `embed_model_available`, `models`, `index`. Nada é inventado: desconhecido = `unknown`/`null`/`[]`                                                                                                                                                                                                                                       |
| `POST /v1/ai/providers/test` | admin            | testa só o Ollama configurado no servidor (não aceita URL, sem SSRF)                                                                                                                                                                                                                                                                                                                                                                                             |
| `GET /v1/messaging/status`   | sessão (viewer+) | `provider`, `gateway_mode`, `real_sending_enabled`, `connection` (`not_applicable`, `connected`, `connecting`, `pairing`, `disconnected`, `logged_out`, `auth_failed`, `unreachable`), `session_id`, `checked_at`. Só lista branca de campos: `qr` e `pairing_code` do gateway nunca saem. Provedor simulado ou organização diferente da do gateway = `simulated` / `not_applicable`. Falha, timeout (3 s), redirecionamento ou corpo inesperado = `unreachable` |

### 8.2 Configurações e conexão do WhatsApp (FR-ADMIN-003, FR-USER-001, FR-INT-003)

| Endpoint                              | Auth                                               | Semântica                                                                                                                                                                                                                                                                                                           |
| ------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PATCH /v1/users/me`                  | sessão (qualquer papel, inclusive sem organização) | só `display_name` (2–120) do próprio usuário; auditoria `user.profile_updated` sem o nome                                                                                                                                                                                                                           |
| `GET /v1/organizations/current`       | viewer+                                            | `id`, `name`, `commercial_name`, `website`, `timezone`                                                                                                                                                                                                                                                              |
| `PATCH /v1/organizations/current`     | admin                                              | só `website` (http/https, até 2048; `null` apaga); auditoria `organization.updated` sem o valor. Nome comercial, apresentação e regiões ficam no rascunho do agente (FR-ADMIN-002)                                                                                                                                  |
| `POST /v1/messaging/whatsapp/pairing` | admin + `Idempotency-Key`                          | `{method:"qr"}` ou `{method:"code", phone_e164:"+55…"}` → 202 `{status:"PAIRING_STARTED", method}`, **sem QR/código** (a resposta fica 24 h no Redis da idempotência). Proxy para `POST /internal/v1/sessions/{sid}/pairing` (o gateway recebe só os dígitos). Auditoria `whatsapp.pairing_started` só com o método |
| `GET /v1/messaging/whatsapp/pairing`  | admin                                              | `gateway_mode`, `connection`, `method`, `qr`, `pairing_code`, `expires_at`, `checked_at`, com `Cache-Control: no-store`. Única rota com QR/código; nada é logado, persistido ou auditado com o valor                                                                                                                |
| `POST /v1/messaging/whatsapp/logout`  | admin + `Idempotency-Key`                          | proxy para `/logout` com `confirm_session_id`; auditoria `whatsapp.logged_out`                                                                                                                                                                                                                                      |

Código em `modules/conversations/whatsapp/whatsapp-connection.ts` (rotas no `MessagingController`). Erros: `MESSAGING_PROVIDER=simulated` → 409 `REAL_SESSION_DISABLED` (sem chamar o gateway); organização diferente de `GATEWAY_ORGANIZATION_ID` → 404; gateway em `MESSAGING_MODE=simulated` → 409 `REAL_SESSION_DISABLED` (pareamento e logout); sessão `open`/`connecting`/`reconnecting` → 409 `SESSION_BUSY`; gateway fora, timeout (5 s), redirecionamento ou corpo fora da lista branca → 503 `GATEWAY_UNAVAILABLE`. Conectar não envia mensagem nem altera `MESSAGING_PROVIDER`: o envio real continua exigindo política, opt-out, permissão e aprovação.

---

## Convenções para módulos novos (ex.: `prospecting`)

- Pasta `src/modules/<nome>/`; registrar o módulo em `src/app.module.ts`. Integrações externas em `src/infra/<nome>/`.
- O guard global exige sessão + organização; papel padrão `viewer` para GET e `sales` para os demais métodos.
  Use `@MinRole('admin')`, `@Public()` e `@CurrentActor()` (`src/modules/auth/auth.decorators.ts`).
- Entrada validada com zod (`zp(schema)`), path params com `UuidParam`, erros com `AppError(status, CODE, detalhe)`
  → ProblemDetails. Comandos com `Idempotency-Key` no contrato: `@Idempotent()`.
- Toda query filtra `organizationId` (recurso de outra organização = 404). Mudança sensível: `AuditService.record(tx, …)`
  e, se houver efeito assíncrono, `OutboxService.emit(tx, …)` na mesma transação.
- Leads só via `LeadsService` (`createFromCompany`, `importCompanies`, `transition`, `systemAdvance`).
- Jobs: `JobRegistry.register(name, handler)` em `onModuleInit` e `JobsService.enqueue(name, data, { jobId })`;
  o worker consome (mesmos módulos da API).
- Política de dados da Places (retenção, orçamento, como habilitar a chave real): `docs/reports/fase-1.3/places.md`.
- Rota nova precisa existir no contrato: `test/auth.int.ts` compara o OpenAPI gerado (`/v1/docs-json`, fora de
  produção) com o YAML e lista as rotas pendentes num snapshot.

## Campanha diária (`src/modules/campaigns/`, FR-CAMP-001..003)

- `campaign-rules.ts` (puro, relógio injetado): elegibilidade (mesmo predicado na seleção, na aprovação e no envio), `planSend` (janelas no fuso da
  organização, teto do dia dividido entre janelas, intervalo mínimo, pausa por falhas), validador do texto (link, opção de sair, validador comercial,
  assinatura), modelo com variação (IA fora) e `asksIfAutomated` (guarda de honestidade usada pelo motor de decisão de Conversas).
- `campaigns.service.ts`: seleção top N por nicho, job `campaign.drafts` (IA local `POST /v1/outreach-draft`), aprovação com permissão
  `LEGITIMATE_INTEREST` + FSM até `CONTACT_ALLOWED` como o aprovador, `tick()` do worker (`CampaignSenderMaintenance`, a cada 20 s): um envio por
  organização sob trava no Redis, item reivindicado (`failure_code = SENDING`) antes do transporte, envio por
  `ConversationsService.sendCampaignMessage` (kind `AUTOMATIC`, autor = aprovador), nunca reenvia; `SENDING` parado há 10 min → `FAILED`
  `SEND_OUTCOME_UNKNOWN` para revisão. Pausa automática com `max_daily_failures` ou WhatsApp desconectado.
- **O worker precisa estar ligado** para gerar rascunhos e enviar (`pnpm run dev:worker`, que agora lê o `.env`). Testes: `test/campaigns.int.ts`
  (gateway e IA falsos). WhatsApp real: [`docs/runbooks/whatsapp-real.md`](../docs/runbooks/whatsapp-real.md).

## Documentos comerciais (`src/modules/documents/`, FR-CRM-004/005/006, FR-ADMIN-004/005)

> **Contrato: MODELO — revisar com advogado antes de usar.** O texto das cláusulas (`contract.ts`) é um modelo de
> prestação de serviços de criação de site; o aviso sai no topo e no rodapé de todo PDF de contrato, inclusive os emitidos.

- **Marca** (`brand.ts`, `core.organization_brands`): `GET /v1/settings/brand` (todos), `PUT` e `POST /logo` só owner/admin. Logo PNG/JPG
  (assinatura do arquivo; SVG recusado), até 1 MB, em `bytea`; o upload desenha o logo num PDF de teste antes de gravar.
- **Proposta** (`documents.service.ts`): `GET /v1/proposals/catalog-options` lê o catálogo (preço de `price_text` quando há um único valor;
  mensal = `recurring`) e o "inclui" da versão mais recente do documento `SERVICE` da base de conhecimento (`includes.ts` lê `## N. Nome` e
  itens `- `). `POST /v1/proposals` valida contra o catálogo (`proposal-rules.ts`), calcula em centavos (`money.ts`: mensalidade fora do total,
  parcelas somam o total), numera `PROP-AAAA-NNNN` (`numbering.ts`: upsert atômico em `crm.document_sequences`, por organização e ano no
  fuso de São Paulo) e move a oportunidade `INTERESTED → PROPOSAL` pelo `CrmService`. O PDF é desenhado na hora a partir do snapshot.
- **Contrato**: rascunho a partir da proposta `ACCEPTED`; `PATCH` edita (em `ISSUED` reabre como `DRAFT`); `POST /issue` (`@Idempotent`)
  desenha o PDF, grava bytes + SHA-256 em `crm.contract_versions` (triggers bloqueiam `UPDATE`/`DELETE`; contrato com versão não é
  apagado). `sign` aceita PDF assinado opcional (até 10 MB, `%PDF-`); `cancel` nunca apaga. Papéis: GET viewer+, demais sales+.
- **PDF** (`pdf.ts`): `pdfmake` 0.3.13 sobre pdfkit, A4, fonte Roboto do próprio pacote (acentuação completa), sem navegador; URL externa
  bloqueada e disco só na pasta das fontes.
- **Carga comercial** (`src/scripts/seed-comercial.ts`, `pnpm run seed:comercial`): recusa produção e exige `DEV_OWNER_EMAIL` com
  organização (suba a API uma vez antes). Catálogo pelo mesmo `CommercialCatalogService.put` + `CommercialCatalogV2Z`; `pacotes.md`
  (`SERVICE`, coleção `business_knowledge`) e `abordagem.md` (`PLAYBOOK`, coleção `niche_arguments`) pelo `KnowledgeService` com o
  `CreateBody` da rota. Conteúdo igual não gera revisão nem versão; versão não indexada é reindexada.

## 9. Mapa de testes

Dois níveis (configs `vitest.config.mts` e `vitest.int.config.mts`; SWC emite os metadados de decorator que o Nest usa):

```mermaid
flowchart LR
  subgraph UNIT["pnpm test: unitários, sem I/O"]
    U1["src/**/*.spec.ts<br/>funções puras e clientes com fetch falso"]
  end
  subgraph INT["pnpm test:int: integração"]
    I1["test/*.int.ts<br/>AppModule real via Nest Testing<br/>+ configureApp + supertest"]
  end
  PGT[("Postgres descartável<br/>banco fareja_be_it_*<br/>prisma migrate deploy de database/")]
  RDT[("Redis descartável<br/>FLUSHDB")]
  FAKE["Servidores HTTP falsos<br/>AI Engine e gateway WhatsApp<br/>test/helpers.ts fakeServer"]
  I1 --> PGT
  I1 --> RDT
  I1 --> FAKE
```

### 9.1 Unitários (`src/**/*.spec.ts`)

| Arquivo                                                   | Cobre                                                                                                                               |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `modules/leads/lead-status.fsm.spec.ts`                   | FSM de `LeadStatus`: as 121 combinações, `OPTED_OUT` terminal, mapeamento para a situação comercial da empresa                      |
| `modules/conversations/conversation-state.fsm.spec.ts`    | FSM de `ConversationState`                                                                                                          |
| `modules/conversations/decision-engine.spec.ts`           | regras 1 a 7 do motor, ordem ("primeira verdadeira decide"), backend nunca promove a `RESPOND`                                      |
| `modules/compliance/contact-policy.spec.ts`               | política de contato (supressão, permissão, `OPTED_OUT`, estado da conversa) e normalização do contato                               |
| `modules/conversations/whatsapp/gateway-contract.spec.ts` | assinatura `fareja-wa-send-v1` (vetor de teste do gateway) e recusa de evento fora do schema 1.0                                    |
| `modules/ai-gateway/ai-schemas.spec.ts`                   | espelho zod × JSON Schemas de contrato (enums e campos obrigatórios idênticos)                                                      |
| `modules/prospecting/grid-search.spec.ts`                 | grade hexagonal, estimativa de chamadas e custo, tetos (páginas, resultados, busca, diário), deduplicação por `place_id`            |
| `modules/prospecting/prospecting.rules.spec.ts`           | normalização, score-v1, resolução de identidade, motivos de exclusão                                                                |
| `modules/prospecting/website-check.spec.ts`               | guarda SSRF: endereços, URL, redirecionamentos, DNS rebinding                                                                       |
| `infra/google-places/places.client.spec.ts`               | `HttpPlacesClient` (field mask, paginação, retentativas, chave fora do erro), trava `PLACES_REAL_CALLS_ENABLED`, `FakePlacesClient` |

### 9.2 Integração (`test/*.int.ts`, em série: `fileParallelism: false`)

| Arquivo               | Cobre                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth.int.ts`         | health (`ok` e `degraded` com IA fora, eco de `X-Request-ID`); login, sessão e logout (cookie httpOnly, SameSite=Lax, hash do token no banco, `Secure` só fora de localhost); 401 ProblemDetails; limite de login (429, só falhas contam); CSRF 403; organização e convite de membros; **OpenAPI gerado × `openapi.backend.v1.yaml`** (toda rota implementada existe no contrato, pendentes só `campaigns`); rotas só de desenvolvimento 404 em production                                            |
| `leads-access.int.ts` | RBAC (viewer só lê; sales não testa IA, não publica conhecimento, não reabre `LOST`); isolamento por organização (IDOR → 404); transições de lead com pré-condições + `stage_history` + audit + outbox; `PATCH` só tags e notas; `OPTED_OUT` cria supressão e fecha conversas; `createFromCompany` idempotente; CRM (oportunidade, proposta, estágios × `LeadStatus`); `OutboxPublisher` marca `published_at` e enfileira com `jobId`; analytics                                                      |
| `messaging.int.ts`    | `Idempotency-Key` (obrigatória, replay, corpo diferente 409); envio humano + política e primeiro envio → `CONTACTED`; opt-out bloqueia envio; handoff atômico, aceitar e devolver à IA; sugestão + motor com AI Engine falso (WAIT, HANDOFF por pedido de humano, IA fora, guardrail, baixa confiança, opt-out); `GET /ai/status`; `GET /messaging/status` simulado; base de conhecimento (indexada e `FAILED`); opt-out fora de `AI_ACTIVE`; listas, notificações e simulações (job `ai.simulation`) |
| `prospecting.int.ts`  | estimativa e execução (grade, proveniência simulada, reexecução idempotente, tetos diário e por busca); deduplicação global (cenários 1 a 9: repetição, outro nicho, outra cidade, `LOST`, `WON`, opt-out, buscas simultâneas, identidade incerta, organizações separadas); Place Details e cache; domínio+telefone; importação; execuções presas (varredura, falso stall, reentrega); orçamento monetário; retenção da Places e `PLACES_CONTENT_TTL_HOURS`                                           |
| `whatsapp.int.ts`     | envio pelo gateway (autorização assinada → callback `ALLOWED` → 202); callback bloqueia opt-out, handoff, adulteração e token errado; `GET /messaging/status` do gateway (mapeamento, sem `qr`/`pairing_code`, `unreachable`, outra organização); consumidor `whatsapp-events` (idempotência por `event_id` e `external_message_id`, status fora de ordem, sessão desconectada)                                                                                                                       |
| `settings.int.ts`     | `PATCH /users/me` (qualquer papel, só o próprio, tamanho, corpo estrito, auditoria sem nome); `/organizations/current` (RBAC, só http/https, `null`, auditoria sem valor); conexão WhatsApp com gateway falso: RBAC owner/admin × sales/viewer, outra organização 404, QR/código só no GET com `no-store`, nada de QR em `/messaging/status`, logs, Redis e auditoria, telefone E.164 → dígitos, `SESSION_BUSY`, gateway fora 503, gateway simulado e `MESSAGING_PROVIDER=simulated` → 409            |

Apoio: `test/global-setup.ts` (cria e remove o banco; recusa hosts que não sejam localhost) e `test/helpers.ts`
(`bootApp`, `fakeServer`, `seedOrg`, `seedLead`, `login`). Os testes de integração criam o app com `AppModule`
(sem `WorkerModule`): o publicador da outbox é instanciado direto no teste, e jobs são enfileirados/validados pelo
registro, não consumidos por um worker real.

---

## 10. Solução de problemas

Todo erro de API traz `requestId`; busque o mesmo valor nos logs JSON (`docker compose logs backend worker`) e em
`ai.ai_runs.request_id` / `core.audit_log.request_id`.

| Sintoma                                                                                                                       | Causa provável                                                                                                                                                                                           | O que fazer                                                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Processo não sobe: `Configuração inválida: …`                                                                                 | variável obrigatória ausente ou curta (`AI_INTERNAL_TOKEN`, `SESSION_SECRET` com menos de 32 caracteres), ou `MESSAGING_PROVIDER=whatsapp_gateway` sem uma das seis variáveis do gateway                 | a mensagem cita só o nome da variável; lembre que variável vazia conta como ausente                                                                  |
| 403 `CSRF_REJECTED`                                                                                                           | `Origin`/`Referer` diferente de `WEB_ORIGIN` (esquema, host ou porta), ou cliente sem navegador sem `X-Requested-With`                                                                                   | alinhe `WEB_ORIGIN` com a origem real do frontend; em `curl`, envie `Origin: <WEB_ORIGIN>`                                                           |
| 401 `UNAUTHENTICATED` em tudo                                                                                                 | cookie `fareja_session` não enviado (CORS sem credentials, `Secure` em origem http não-localhost), sessão expirada (`SESSION_TTL_HOURS`) ou `SESSION_SECRET` trocado (os hashes antigos deixam de bater) | refaça o login                                                                                                                                       |
| 403 `ORGANIZATION_REQUIRED`                                                                                                   | usuário sem organização                                                                                                                                                                                  | `POST /v1/organizations` (vira owner) ou convite                                                                                                     |
| 429 `RATE_LIMITED` no login                                                                                                   | 5 falhas por IP+e-mail ou 20 por IP em 15 min                                                                                                                                                            | aguarde `Retry-After` (900 s) ou apague as chaves `rl:login:*` do Redis em ambiente de dev                                                           |
| Login de dev não funciona                                                                                                     | `DevBootstrap` só roda com `NODE_ENV=development` + `DEV_OWNER_EMAIL` + `DEV_OWNER_PASSWORD`, só na API, e reescreve a senha a cada boot                                                                 | conferir o `docker/compose.dev.yml` e o log `dev_bootstrap_ready`                                                                                    |
| `GET /v1/health` = `degraded`                                                                                                 | Redis ou AI Engine fora (HTTP 200); `down` com 503 = banco fora                                                                                                                                          | ver `checks`; sem o perfil `ai` o estado `degraded` é esperado                                                                                       |
| 400 `IDEMPOTENCY_KEY_REQUIRED` / 409 `IDEMPOTENCY_KEY_REUSED` / 409 `IDEMPOTENCY_IN_PROGRESS` / 503 `IDEMPOTENCY_UNAVAILABLE` | chave ausente ou fora de 8 a 128 caracteres; mesma chave com outro corpo; repetição concorrente; Redis fora                                                                                              | gere uma chave nova por comando novo; reenvie a mesma chave **e o mesmo corpo** para repetir                                                         |
| Prospecção "simulada" mesmo com chave                                                                                         | falta `PLACES_REAL_CALLS_ENABLED=true` (log `places_key_ignored`)                                                                                                                                        | habilitar só com decisão explícita (ver `docs/reports/fase-1.3/places.md`)                                                                           |
| 429 `BUDGET_EXCEEDED` ao confirmar ou consultar detalhes; execução `BUDGET_EXCEEDED`                                          | teto diário de chamadas ou `daily_budget` (dia em `America/Sao_Paulo`)                                                                                                                                   | ajustar `PROSPECTING_DAILY_CALL_LIMIT`/`app_settings`; estimativa mostra `daily_budget_remaining_calls`                                              |
| 409 `ESTIMATE_EXPIRED` / `ESTIMATE_ALREADY_USED`                                                                              | estimativa vale 15 min e só confirma uma vez                                                                                                                                                             | gere nova estimativa                                                                                                                                 |
| Execução fica `QUEUED` ou `RUNNING`                                                                                           | worker parado ou job perdido                                                                                                                                                                             | suba o worker (`start:worker`); a varredura marca `FAILED` ("execução interrompida") depois de `PROSPECTING_STALE_RUN_MINUTES`, mantendo os parciais |
| Campos da empresa (nome, site, telefone) vazios                                                                               | conteúdo da Places venceu (`PLACES_CONTENT_TTL_HOURS`) e o job de retenção apagou                                                                                                                        | rode `POST /prospecting/candidates/:placeId/details` de novo (renova o conteúdo)                                                                     |
| Jobs enfileirados e nada acontece; eventos de outbox acumulam com `published_at` nulo                                         | worker parado                                                                                                                                                                                            | verificar o container `worker`; `job sem handler` no log = nome de job sem `JobRegistry.register`                                                    |
| Conversa cai em `HANDOFF AI_UNAVAILABLE`                                                                                      | AI Engine fora, timeout (`AI_ENGINE_TIMEOUT_MS`), resposta fora do schema, ou `AI_INTERNAL_TOKEN` divergente (log `ai_engine_unauthorized`)                                                              | `GET /v1/ai/status` e `POST /v1/ai/providers/test`; consultar `ai.ai_runs.status/error`                                                              |
| `simulated-inbound` ou `/v1/docs-json` retornam 404                                                                           | `NODE_ENV=production` desliga as duas                                                                                                                                                                    | use `development` ou `test`                                                                                                                          |
| 409 `CHANNEL_UNAVAILABLE`                                                                                                     | `MESSAGING_PROVIDER` não é `whatsapp_gateway` ou a organização não é `GATEWAY_ORGANIZATION_ID`                                                                                                           | conferir ambiente; `GET /v1/messaging/status`                                                                                                        |
| 409 `CHANNEL_NOT_CONNECTED`                                                                                                   | sessão do gateway não está `open` (estado em `wa:session-state:*` ou resposta `SESSION_NOT_CONNECTED`)                                                                                                   | reparear no gateway; ver `GET /v1/messaging/status`                                                                                                  |
| 409 `SEND_BLOCKED`                                                                                                            | o callback `verify` respondeu `BLOCKED` (opt-out, handoff, automação pausada, autorização expirada ou consumida)                                                                                         | ver `audit_log` `messaging.send_authorization.verified` (campo `reason`)                                                                             |
| 502 `GATEWAY_UNAVAILABLE` / `GATEWAY_SEND_FAILED`                                                                             | gateway fora, timeout de 15 s ou recusa; a mensagem fica `QUEUED`/`FAILED`                                                                                                                               | o envio pode ter ocorrido no timeout (reconciliação pendente)                                                                                        |
| Gateway recebe 404/401 no callback                                                                                            | `BACKEND_CALLBACK_TOKEN` ausente (rota some com 404) ou diferente do configurado no gateway                                                                                                              | alinhar o token nos dois lados                                                                                                                       |
| `test:int` falha ao iniciar                                                                                                   | faltam `TEST_DATABASE_URL`/`TEST_REDIS_URL`, host não é localhost, ou `database/` sem `pnpm install && pnpm build`                                                                                       | ver o bloco de `docker run` em "Scripts"; o Redis de teste leva `FLUSHDB`                                                                            |
| `auth.int.ts` acusa rota fora do contrato                                                                                     | rota nova sem entrada no `openapi.backend.v1.yaml`                                                                                                                                                       | atualize o YAML (ver "Convenções")                                                                                                                   |
