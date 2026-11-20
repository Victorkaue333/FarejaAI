# @fareja/database

Schema, migrations, seeds e cliente Prisma do Fareja.AI. PostgreSQL 17 + Prisma 7.10.1 (ADR-02).
Campos e índices seguem [docs/DATABASE.md](../docs/DATABASE.md); nomes de entidade seguem
[docs/spec/rastreabilidade.md](../docs/spec/rastreabilidade.md); enums de contrato espelham
[docs/contracts/schemas/](../docs/contracts/schemas/) (teste `test/contracts.test.ts`).

<!-- atalhos-raiz -->
## ⚡ Atalhos da raiz

Da raiz do repositório (o `package.json` da raiz só tem atalhos; lista completa no [README principal](../README.md#raiz-orquestração)):

| Comando | O que faz |
| --- | --- |
| `pnpm run db:up` · `pnpm run db:stop` | Sobe/para Postgres e Redis (127.0.0.1) |
| `pnpm run db:build` | Prisma generate + build do `@fareja/database` |
| `pnpm run db:migrate` | Aplica migrations (lê `DATABASE_URL` do `.env` da raiz) |
| `pnpm run db:seed` | Dados fictícios |
| `pnpm run test:db` | Testes em banco descartável |

## Visão geral e quem consome

O banco é a única fonte de verdade transacional. Só o **backend** (API e worker, mesma imagem) fala com ele,
sempre pelo pacote `@fareja/database`. O AI Engine e o gateway de WhatsApp não têm `DATABASE_URL`: falam com
o backend por HTTP (o gateway também por Redis).

```mermaid
flowchart LR
  subgraph PKG["database/ (@fareja/database)"]
    SCHEMA["prisma/schema.prisma"]
    MIG["prisma/migrations/*.sql"]
    SEED["seeds/seed.ts"]
    SRC["src/index.ts: createPrismaClient"]
    DIST["dist/ JS + d.ts"]
    SCHEMA --> MIG
    SRC --> DIST
  end
  BE["backend API NestJS"]
  WK["worker BullMQ dist/worker.js"]
  IMG["imagem Docker do backend"]
  PG[("Postgres 17 container postgres")]
  RD[("Redis BullMQ")]
  AI["AI Engine"]
  GW["whatsapp-gateway"]
  DIST -- "link:../database" --> BE
  DIST -- "mesma imagem" --> WK
  IMG --- BE
  IMG --- WK
  BE -- "adapter-pg DATABASE_URL" --> PG
  WK -- "adapter-pg DATABASE_URL" --> PG
  MIG -- "migrate:deploy" --> PG
  SEED -- "pnpm seed" --> PG
  BE <--> RD
  WK <--> RD
  BE -- "HTTP interno" --> AI
  GW -- "HTTP e Redis" --> BE
  AI -. "sem acesso ao banco" .-x PG
  GW -. "sem acesso ao banco" .-x PG
```

Fonte: `docker/compose.yml` (serviço `worker` usa a imagem `fareja/backend` com `command: node dist/worker.js` e
o mesmo `DATABASE_URL`) e `docs/contracts/README.md` ("O AI Engine não acessa o banco"). Para o gateway, a
ausência de acesso vem do compose (só recebe `BACKEND_INTERNAL_URL` e `REDIS_URL`); não é imposta pelo banco.

## Ciclo de vida: schema, migration, build e deploy

```mermaid
flowchart TD
  A["Editar prisma/schema.prisma"] --> B["pnpm migrate:dev"]
  B --> G{"TEST_DATABASE_URL é localhost?"}
  G -- "não" --> X["scripts/local-db.ts recusa"]
  G -- "sim" --> C["prisma migrate dev gera migration.sql em prisma/migrations/"]
  C --> D["Revisar o SQL e acrescentar à mão CHECKs e triggers, se for o caso"]
  D --> E["pnpm build: prisma generate + tsc para dist/"]
  E --> F["backend usa dist/ via link:../database"]
  F --> H["pnpm test: banco fareja_it_*, migrate deploy, migrate diff sem drift"]
  H --> I["Deploy: pnpm --dir database migrate:deploy com DATABASE_URL"]
  I --> J[("Postgres do ambiente")]
```

- `migrate:dev` só existe no fluxo local; no deploy roda apenas `migrate:deploy` (aplica o que já está em
  `prisma/migrations/`, nunca gera nem faz `reset`).
- CHECKs, triggers e funções (`core.forbid_mutation`, `contact_suppressions_guard_update`) vivem no
  `migration.sql` e **não** no `schema.prisma`. O teste de drift (`migrate diff ... --exit-code`) só pega
  divergência do que o Prisma modela; o SQL escrito à mão é protegido por `test/constraints.test.ts`.
- Migrations existentes na pasta (conferido ao escrever): `20261118045338_init`.

Seed (fictício, idempotente):

```mermaid
flowchart LR
  S1["pnpm seed"] --> S2["prisma generate + prisma db seed"]
  S2 --> S3["tsx seeds/seed.ts"]
  S3 --> S4["createPrismaClient com DATABASE_URL"]
  S4 --> S5["transação: IDs fixos + createMany skipDuplicates"]
  S5 --> S6[("organization, user, membership, search_run, companies, lead, opportunity, conversation, documento, template")]
```

Reexecutar não duplica nem faz UPDATE (por isso não esbarra nos triggers append-only). O mesmo `seed(db)` é
importado por `test/seed.test.ts`.

## Versões instaladas

| Pacote | Versão |
|---|---|
| prisma / @prisma/client / @prisma/adapter-pg | 7.10.1 (a tag `latest` do npm é 8.0.0-rc.34: não usar) |
| pg / @types/pg | 8.23.1 / 8.23.1 |
| typescript | 6.0.3 |
| vitest | 5.1.0 |
| tsx | 4.23.15 |
| dotenv | 18.0.10 |

Pacote isolado, com `pnpm-lock.yaml` e `pnpm-workspace.yaml` próprios até o workspace da raiz existir.
O pnpm 11 bloqueia scripts de build: `pnpm-workspace.yaml` libera só `@prisma/engines` (baixa o schema
engine usado por `migrate`) e `prisma` (checagem de preinstall). Sob Node 26 o preinstall do Prisma
imprime um aviso de "versão não suportada"; é cosmético (`engines` do pacote aceita `>=24`).

## Scripts

| Script | O que faz | Banco |
|---|---|---|
| `pnpm validate` | `prisma validate` | nenhum |
| `pnpm generate` | gera o cliente em `src/generated/prisma` | nenhum |
| `pnpm build` | generate + `tsc` → `dist/` (JS CommonJS + `.d.ts`) | nenhum |
| `pnpm typecheck` | generate + `tsc --noEmit` | nenhum |
| `pnpm migrate:dev` | `prisma migrate dev` com `DATABASE_URL=TEST_DATABASE_URL` | **só local**: recusa host diferente de localhost/127.0.0.1 |
| `pnpm migrate:deploy` | `prisma migrate deploy` | `DATABASE_URL` (deploy controlado) |
| `pnpm seed` | `prisma db seed` → `seeds/seed.ts` (fictício, idempotente) | `DATABASE_URL` |
| `pnpm test` | generate + vitest | cria banco `fareja_it_*` no Postgres de `TEST_DATABASE_URL`, aplica `migrate deploy`, checa drift e remove o banco no fim |

`validate`, `generate` e `build` rodam sem `DATABASE_URL`. `prisma.config.ts` lê `database/.env` e, como
alternativa, o `.env` da raiz. Os testes e `migrate:dev` leem **apenas** `TEST_DATABASE_URL` (nunca
`DATABASE_URL`). `prisma migrate reset` nunca roda fora de banco descartável.

Rodar os testes com um Postgres descartável:

```bash
docker run -d --rm --name fareja-db-test -e POSTGRES_PASSWORD=test -p 127.0.0.1:55432:5432 postgres:17.12-alpine
TEST_DATABASE_URL=postgresql://postgres:test@127.0.0.1:55432/fareja_test pnpm --dir database test
docker stop fareja-db-test
```

## Contrato com o backend

O pacote é consumido **compilado**: `exports`/`types` apontam para `dist/`, então o backend não
compila TypeScript do pacote nem precisa de `prisma` ou `@prisma/client` próprios.

1. Preparar o pacote (uma vez, e sempre que `schema.prisma` mudar):
   `pnpm --dir database install && pnpm --dir database build`
2. `backend/package.json`:
   ```json
   "dependencies": { "@fareja/database": "link:../database" }
   ```
3. Uso (NestJS, CommonJS; também funciona de ESM no Node 26):
   ```ts
   import { createPrismaClient, LeadStatus, Prisma, type PrismaClient, type Lead } from '@fareja/database';

   const db: PrismaClient = createPrismaClient(process.env.DATABASE_URL!);
   // ou createPrismaClient({ connectionString, ssl: { ca } }) — PoolConfig; um pg.Pool pronto não é aceito
   await db.lead.findMany({ where: { organizationId, status: LeadStatus.NEW } });
   // shutdown: await db.$disconnect();
   ```
   Erros conhecidos: `Prisma.PrismaClientKnownRequestError` (`P2002` único, `P2003` FK).
   Triggers e CHECKs chegam como erro do driver com o nome da constraint ou a mensagem `append-only`.
4. Migrations no deploy: `pnpm --dir database migrate:deploy` (o backend não precisa de `prisma.config.ts` próprio).
5. Imagem Docker do backend: copiar `database/` com `node_modules` e `dist` (o cliente gerado resolve
   `@prisma/client/runtime` a partir de `database/node_modules`).

Relações compostas (`organization_id`, `x_id`) exigem informar `organizationId` no filho; com
`connect` aninhado, usar a chave composta `organizationId_id`. O mais simples é passar os escalares
(`{ organizationId, companyId }`).

## Decisão: multiSchema

`multiSchema` funciona no Prisma 7.10.1 (GA para PostgreSQL): `validate`, `migrate dev`, `migrate deploy`
em banco vazio e `migrate diff` sem drift foram verificados. Tabelas ficam em `core`, `prospecting`,
`crm`, `messaging`, `ai`, `studio`; **todos os enums ficam em `core`** (tipos compartilhados, `core.enums`).
Sem prefixo de tabela.

Índices únicos parciais usam o preview `partialIndexes` (7.10.1). Predicados em `raw()` estão escritos
na forma que o Postgres normaliza (ex.: `= ANY (ARRAY[...])`), senão o migrate acusa drift.

## Tabelas (35) por schema

| Schema | Tabelas | Requisitos |
|---|---|---|
| core (9) | organizations, users, sessions, memberships, audit_log, domain_events, app_settings, contact_permissions, contact_suppressions | FR-AUTH-001..003, FR-USER-001, FR-ACCESS-001..003, FR-EVT-001, FR-ADMIN-001, FR-COMP-001/002 |
| prospecting (6) | search_runs, search_run_results, companies, company_match_reviews, lead_sources, leads | FR-PROS-001..006, FR-LEAD-001, FR-LEAD-004, FR-LEAD-005, FR-COMP-003 |
| crm (9) | opportunities, stage_history, activities, notes, lead_scores, lead_qualifications, proposals, campaigns, campaign_leads | FR-CRM-001..003, FR-LEAD-002..004, FR-CAMP-001..003 |
| messaging (6) | conversations, conversation_members, messages, notifications, handoffs, delivery_events | FR-MSG-001..004, FR-NOTIF-001, FR-CAMP-003, FR-INT-001 |
| ai (3) | ai_runs, knowledge_documents, training_scenarios | FR-AI-002..005, FR-CAMP-002 |
| studio (2) | template_catalog, client_sites | FR-STUDIO-002 |

Documentos comerciais (migration aditiva `20261119100200_documents`, FR-ADMIN-004, FR-CRM-004/005): `core.organization_brands`
(marca e logo em `bytea`, até 1 MB, PNG/JPEG), `crm.document_sequences` (contador `PROP`/`CONT` por organização e ano),
`crm.contracts` e `crm.contract_versions` (PDF emitido + `pdf_sha256`), mais `number`/`details`/`sent_at` nulos em `crm.proposals`
(único `(organization_id, number)`). Triggers: `contract_versions` sem UPDATE/DELETE; contrato com `current_version > 0` não é apagado.

Fora desta migration (Pós-MVP ou sem requisito): `core.webhook_endpoints`, `messaging.push_subscriptions`,
`studio.site_exports`, `studio.media_assets`, `studio.deployments`.

## Restrições no banco

**Deduplicação e não contato (FR-LEAD-001, FR-LEAD-005, FR-COMP-002)**
- `companies`: único `(organization_id, place_id)` e `(organization_id, cnpj)` (NULL não colide); índices
  simples em `normalized_domain`, `normalized_phone` (CHECK E.164), `normalized_name_address_key`.
- `leads`: único `(organization_id, company_id)`. `search_run_results`: único `(search_run_id, company_id)`.
- `contact_suppressions`: único parcial `(organization_id, channel, normalized_contact) WHERE revoked_at IS NULL`
  e `(organization_id, company_id) WHERE revoked_at IS NULL AND normalized_contact IS NULL` (supressão da
  empresa inteira). Ativa enquanto `revoked_at IS NULL`. Triggers bloqueiam DELETE e TRUNCATE; UPDATE só
  revoga (`revoked_at`, `revoked_by_user_id`, `revoke_reason`), uma única vez. Depois de revogada, nova
  supressão do mesmo contato cria linha nova (histórico preservado).

**Isolamento por organização (FR-ACCESS-002)**: `organization_id NOT NULL` em toda tabela de negócio, e
FK composta `(organization_id, x_id) → (organization_id, id)` em: leads→companies,
search_run_results→search_runs/companies, lead_sources→companies, opportunities→leads,
contact_permissions→leads, campaign_leads→campaigns/leads, conversations→leads,
conversation_members/messages/handoffs→conversations, client_sites→opportunities.
Exceções sem tenant obrigatório: `organizations`, `users`, `sessions.organization_id` (nulo antes do
onboarding) e `audit_log.organization_id` (nulo para ação sem tenant).

**Append-only (trigger `core.forbid_mutation`)**: `audit_log`, `stage_history`, `lead_scores`,
`contact_permissions` (UPDATE e DELETE). Essas tabelas e `delivery_events` não têm `updated_at`.

**Únicos parciais**: um `owner` por organização; um handoff aberto (`PENDING`/`ACCEPTED`) por conversa;
outbox não publicado indexado por `created_at`.

**Idempotência**: `messages` único `(organization_id, channel, external_message_id)`;
`delivery_events` único `(organization_id, provider, external_event_id)`; `domain_events.idempotency_key`
único; `search_runs` único `(organization_id, idempotency_key)`; `client_sites` único por oportunidade.

**CHECKs**: e-mail minúsculo; `lost_reason` obrigatório em `LOST`; nota com lead ou oportunidade;
score 0–100; CNPJ 14 dígitos; telefone E.164; `fetched_at`/`expires_at` sempre em par; campanha fora de
`DRAFT`/`CANCELLED` exige aprovação; revisão de identidade decidida tem `decided_at`; resultado novo não
tem `exclusion_reason`; handoff disparado por usuário tem `triggered_by_user_id`; limites de
`radius_m`/`max_calls` do contrato; valores monetários ≥ 0 e moeda ISO 4217.

## Diagramas ER por schema

Só entidades principais, chaves e FKs relevantes (não é a lista completa de colunas). "FK composta" é
`(organization_id, x_id) → (organization_id, id)`. Todo registro de negócio também tem a FK simples
`organization_id → core.organizations` (omitida dos diagramas).

### core

```mermaid
erDiagram
  ORGANIZATIONS ||--o{ MEMBERSHIPS : tem
  USERS ||--o{ MEMBERSHIPS : participa
  USERS ||--o{ SESSIONS : abre
  ORGANIZATIONS ||--o| APP_SETTINGS : configura
  ORGANIZATIONS ||--o{ AUDIT_LOG : registra
  ORGANIZATIONS ||--o{ DOMAIN_EVENTS : outbox
  ORGANIZATIONS ||--o{ CONTACT_PERMISSIONS : base_legal
  ORGANIZATIONS ||--o{ CONTACT_SUPPRESSIONS : opt_out
  ORGANIZATIONS {
    uuid id PK
    string name
  }
  USERS {
    uuid id PK
    string email UK "minusculo"
    string password_hash
  }
  MEMBERSHIPS {
    uuid organization_id FK
    uuid user_id FK
    enum role "owner admin sales"
  }
  SESSIONS {
    uuid user_id FK
    uuid organization_id FK "nulo antes do onboarding"
  }
  AUDIT_LOG {
    uuid organization_id FK "nulo sem tenant"
    uuid actor_user_id FK
  }
  DOMAIN_EVENTS {
    uuid id PK
    string idempotency_key UK
    timestamptz published_at "nulo = nao publicado"
  }
  CONTACT_PERMISSIONS {
    uuid organization_id FK "FK composta para leads"
    uuid lead_id FK
    enum legal_basis
  }
  CONTACT_SUPPRESSIONS {
    uuid organization_id FK
    enum channel
    string normalized_contact
    uuid company_id FK "FK simples"
    timestamptz revoked_at "nulo = ativa"
  }
```

### prospecting

```mermaid
erDiagram
  SEARCH_RUNS ||--o{ SEARCH_RUN_RESULTS : retorna
  COMPANIES ||--o{ SEARCH_RUN_RESULTS : aparece_em
  COMPANIES ||--o{ LEAD_SOURCES : origem
  SEARCH_RUNS ||--o{ LEAD_SOURCES : gerou
  COMPANIES ||--o| LEADS : vira
  COMPANIES ||--o{ COMPANY_MATCH_REVIEWS : suspeita
  SEARCH_RUNS {
    uuid id PK "= estimate_id"
    string idempotency_key "unico com organization_id"
    enum status "nulo na estimativa"
    timestamptz estimate_expires_at
  }
  SEARCH_RUN_RESULTS {
    uuid organization_id FK "FK composta para search_runs e companies"
    uuid search_run_id FK "unico com company_id"
    uuid company_id FK
    enum match_method
    enum match_confidence
  }
  COMPANIES {
    uuid id PK
    string place_id "unico com organization_id"
    string cnpj "unico com organization_id"
    string normalized_domain
    string normalized_phone "E.164"
    string normalized_name_address_key
    timestamptz expires_at
  }
  COMPANY_MATCH_REVIEWS {
    uuid candidate_company_id FK
    uuid suspected_company_id FK
    enum status
    json candidate_data
  }
  LEAD_SOURCES {
    uuid organization_id FK "FK composta para companies"
    uuid company_id FK
    uuid search_run_id FK
    timestamptz fetched_at
  }
  LEADS {
    uuid id PK
    uuid organization_id FK "FK composta para companies"
    uuid company_id FK "unico com organization_id"
    enum status "LeadStatus"
  }
```

### crm

```mermaid
erDiagram
  LEADS ||--o{ OPPORTUNITIES : gera
  LEADS ||--o{ STAGE_HISTORY : historico
  OPPORTUNITIES ||--o{ STAGE_HISTORY : historico
  LEADS ||--o{ LEAD_SCORES : pontua
  LEADS ||--o{ LEAD_QUALIFICATIONS : qualifica
  LEADS ||--o{ NOTES : anota
  OPPORTUNITIES ||--o{ NOTES : anota
  OPPORTUNITIES ||--o{ ACTIVITIES : tem
  OPPORTUNITIES ||--o{ PROPOSALS : tem
  CAMPAIGNS ||--o{ CAMPAIGN_LEADS : inclui
  LEADS ||--o{ CAMPAIGN_LEADS : participa
  OPPORTUNITIES {
    uuid organization_id FK "FK composta para leads"
    uuid lead_id FK
    enum stage "OpportunityStage"
  }
  STAGE_HISTORY {
    uuid lead_id FK "FK simples"
    uuid opportunity_id FK
    enum kind "LeadStatus ou estagio"
    string from_value
    string to_value
  }
  LEAD_SCORES {
    uuid lead_id FK "append-only"
    int score "0 a 100"
    string rules_version
  }
  CAMPAIGN_LEADS {
    uuid organization_id FK "FK composta para campaigns e leads"
    uuid campaign_id FK
    uuid lead_id FK
    uuid ai_run_id FK
  }
```

### messaging

```mermaid
erDiagram
  LEADS ||--o{ CONVERSATIONS : conversa
  CONVERSATIONS ||--o{ MESSAGES : contem
  CONVERSATIONS ||--o{ HANDOFFS : escala
  CONVERSATIONS ||--o{ CONVERSATION_MEMBERS : membros
  MESSAGES ||--o{ DELIVERY_EVENTS : entrega
  USERS ||--o{ NOTIFICATIONS : recebe
  CONVERSATIONS {
    uuid organization_id FK "FK composta para leads"
    uuid lead_id FK
    enum state "ConversationState"
    bool auto_reply_enabled
  }
  MESSAGES {
    uuid organization_id FK "FK composta para conversations"
    enum channel "unico com external_message_id"
    string external_message_id "idempotencia"
    enum direction
    enum status
  }
  HANDOFFS {
    uuid organization_id FK "FK composta para conversations"
    uuid lead_id FK "FK simples"
    enum state "1 aberto por conversa"
  }
  DELIVERY_EVENTS {
    uuid message_id FK
    string provider "unico com external_event_id"
    string external_event_id
  }
```

### ai

```mermaid
erDiagram
  CONVERSATIONS ||--o{ AI_RUNS : gera
  AI_RUNS ||--o{ CAMPAIGN_LEADS : usada_em
  KNOWLEDGE_DOCUMENTS ||--o{ CAMPAIGNS : playbook
  AI_RUNS {
    uuid conversation_id FK "FK simples, opcional"
    enum kind "CLASSIFY SUGGEST_REPLY SIMULATION"
    enum status
  }
  KNOWLEDGE_DOCUMENTS {
    enum kind
    enum index_status
  }
  TRAINING_SCENARIOS {
    uuid organization_id FK
  }
```

### studio

```mermaid
erDiagram
  TEMPLATE_CATALOG ||--o{ CLIENT_SITES : modelo
  OPPORTUNITIES ||--o| CLIENT_SITES : site
  CLIENT_SITES {
    uuid organization_id FK "FK composta para opportunities"
    uuid opportunity_id FK "unico: 1 site por oportunidade"
    uuid template_id FK
    enum status
  }
  TEMPLATE_CATALOG {
    uuid organization_id FK "por organizacao"
  }
```

## Fluxos de dados

Quem executa cada passo é o **backend**; o banco só impõe as invariantes citadas. Regras marcadas "backend"
não estão no SQL.

### Prospecção: busca até lead

```mermaid
sequenceDiagram
  participant U as Usuario
  participant B as Backend
  participant P as Google Places
  participant D as Postgres
  U->>B: estimar busca
  B->>D: INSERT search_runs com status nulo e estimate_expires_at
  U->>B: confirmar
  B->>D: UPDATE search_runs status QUEUED e confirmed_at
  B->>P: chamadas limitadas por max_calls
  loop cada candidato
    B->>D: dedup por place_id, CNPJ, dominio+telefone, nome+endereco
    alt place_id ou cnpj ja existe
      D-->>B: reaproveita a company existente
    else incerto
      B->>D: nova company + company_match_reviews PENDING
    else novo
      B->>D: INSERT companies
    end
    B->>D: INSERT search_run_results unico search_run_id+company_id
    B->>D: INSERT lead_sources com fetched_at e expires_at
  end
  U->>B: salvar como lead
  B->>D: INSERT leads unico organization_id+company_id
```

Níveis de deduplicação:

| Nível | Sinal | No banco | Observação |
|---|---|---|---|
| 1 | `place_id` | único `(organization_id, place_id)` | certeza; o banco impede duplicata |
| 2 | CNPJ (14 dígitos) | único `(organization_id, cnpj)` + CHECK | certeza; NULL não colide |
| 3 | domínio + telefone | só índices (`normalized_domain`, `normalized_phone`) | baixa confiança; decisão no backend; vai a `company_match_reviews` |
| 4 | nome + endereço | índice `normalized_name_address_key` | baixa confiança; idem |

A ordem de avaliação e os limiares dos níveis 3 e 4 são do backend (`MatchMethod`/`MatchConfidence`); o banco
guarda o resultado em `search_run_results.match_method/match_confidence`. O teste "sinais de baixa confiança
... não são únicos" confirma que 3 e 4 não são constraints.

### Histórico de estágio (lead e oportunidade)

```mermaid
sequenceDiagram
  participant B as Backend
  participant D as Postgres
  B->>D: BEGIN
  B->>D: UPDATE leads SET status
  B->>D: INSERT crm.stage_history com kind, from_value, to_value, actor, reason
  B->>D: INSERT core.audit_log
  B->>D: COMMIT
  Note over D: stage_history e audit_log bloqueiam UPDATE e DELETE via core.forbid_mutation
```

`docs/contracts/README.md`: toda transição grava `stage_history` e `audit_log`. Oportunidade usa o mesmo
`stage_history` (`kind` distingue lead de oportunidade). Que as escritas ocorram na mesma transação é dever do
backend (o banco não força).

### Conversa, mensagens e handoff

```mermaid
sequenceDiagram
  participant G as Gateway ou canal
  participant B as Backend
  participant D as Postgres
  G->>B: mensagem recebida com external_message_id
  B->>D: INSERT messages unico organization_id+channel+external_message_id
  alt reentrega
    D-->>B: P2002 ou skipDuplicates, nada novo
  else nova
    B->>D: UPDATE conversations last_inbound_at
    B->>B: avalia AgentAction
    opt HANDOFF
      B->>D: conversations.state HUMAN_PENDING + INSERT handoffs PENDING na mesma transacao
    end
  end
  G->>B: evento de entrega com external_event_id
  B->>D: INSERT delivery_events unico organization_id+provider+external_event_id
```

O índice parcial `handoffs_one_open_per_conversation_key` impede dois handoffs `PENDING`/`ACCEPTED` na mesma
conversa. A atomicidade conversa+handoff vem do contrato (`ConversationState`), não de constraint.

### Outbox: domain_events para BullMQ

```mermaid
flowchart LR
  T["Backend: transação de negócio"] -->|"INSERT domain_events com idempotency_key"| DE[("core.domain_events published_at NULL")]
  DE -->|"leitura pelo índice parcial created_at WHERE published_at IS NULL"| PUB["Publicador"]
  PUB -->|"job com jobId = id do evento"| Q[("Redis BullMQ")]
  PUB -->|"UPDATE published_at"| DE
  Q --> C["Consumidores"]
```

Do banco: `idempotency_key` único e o índice parcial de não publicados. Controle por consumidor fica no BullMQ
(`jobId = id do evento`, ver "Desvios e pendências"). **Incerto:** quem executa o publicador e como (polling
no worker, por exemplo) está no backend e não foi conferido aqui.

### Supressão (opt-out permanente)

```mermaid
flowchart TD
  S1["Opt-out detectado ou pedido do usuário"] --> S2["INSERT contact_suppressions, na mesma transação da transição para OPTED_OUT"]
  S2 --> S3{"já existe ativa com revoked_at NULL?"}
  S3 -- "sim" --> S4["único parcial rejeita: P2002"]
  S3 -- "não" --> S5["linha ativa criada"]
  S5 --> S6["Antes de qualquer envio o backend consulta supressões ativas"]
  S5 --> S7["DELETE e TRUNCATE: trigger rejeita"]
  S5 --> S8["UPDATE: só revoked_at, revoked_by_user_id, revoke_reason, uma única vez"]
  S8 --> S9["revogada fica imutável; nova supressão cria linha nova"]
```

## Máquinas de estado

Os **valores** são impostos pelo banco (enums `core.lead_status` e `core.conversation_state`); as
**transições** são regra do backend, conforme [docs/contracts/README.md](../docs/contracts/README.md). O banco
não tem trigger que valide `de → para` (só há o CHECK que exige `lost_reason` em `LOST`).

### LeadStatus

```mermaid
stateDiagram-v2
  [*] --> NEW
  NEW --> RESEARCHED
  RESEARCHED --> QUALIFIED
  QUALIFIED --> CONTACT_ALLOWED
  CONTACT_ALLOWED --> CONTACTED
  CONTACTED --> REPLIED
  REPLIED --> INTERESTED
  INTERESTED --> PROPOSAL
  PROPOSAL --> WON
  PROPOSAL --> LOST
  NEW --> LOST
  RESEARCHED --> LOST
  QUALIFIED --> LOST
  CONTACT_ALLOWED --> LOST
  CONTACTED --> LOST
  REPLIED --> LOST
  INTERESTED --> LOST
  LOST --> RESEARCHED : reabertura por admin
  NEW --> OPTED_OUT
  CONTACTED --> OPTED_OUT
  REPLIED --> OPTED_OUT
  OPTED_OUT --> [*]
```

`OPTED_OUT` é terminal e irreversível e vale "de qualquer" estado (o diagrama mostra só alguns exemplos);
cria `contact_suppression` na mesma transação. O contrato não lista saída de `WON`. `LOST` exige motivo
(CHECK no banco) e só `admin`+ reabre.

### ConversationState

```mermaid
stateDiagram-v2
  [*] --> AI_ACTIVE
  AI_ACTIVE --> HUMAN_PENDING : handoff atomico
  AUTOMATION_PAUSED --> HUMAN_PENDING : handoff atomico
  HUMAN_PENDING --> HUMAN_ACTIVE : vendedor aceita
  HUMAN_ACTIVE --> AI_ACTIVE : devolve a IA, auditado
  AI_ACTIVE --> AUTOMATION_PAUSED : pausa manual ou falha da fila
  AUTOMATION_PAUSED --> AI_ACTIVE : retomada manual
  AI_ACTIVE --> CLOSED
  AUTOMATION_PAUSED --> CLOSED
  HUMAN_PENDING --> CLOSED
  HUMAN_ACTIVE --> CLOSED
  CLOSED --> [*]
```

Só `AI_ACTIVE` permite envio automático. Handoff aberto (`PENDING`/`ACCEPTED`) corresponde, conceitualmente, a
`HUMAN_PENDING`/`HUMAN_ACTIVE`; o banco não cruza as duas colunas.

## Integridade e segurança

```mermaid
flowchart TD
  W["Escrita do backend"] --> O{"organization_id NOT NULL"}
  O --> FK{"FK composta organization_id + x_id"}
  FK -- "pai de outra organização" --> R1["rejeitada: P2003"]
  FK --> CK{"CHECKs: e-mail minúsculo, E.164, CNPJ, score 0-100, LOST com motivo"}
  CK -- "viola" --> R2["rejeitada com o nome da constraint"]
  CK --> UQ{"únicos e únicos parciais: owner, handoff aberto, supressão ativa, idempotência"}
  UQ -- "viola" --> R3["rejeitada: P2002"]
  UQ --> TR{"triggers: append-only e supressão"}
  TR -- "UPDATE ou DELETE proibido" --> R4["rejeitada: mensagem append-only"]
  TR --> OK[("gravada")]
```

| Mecanismo | Onde | Detalhe |
|---|---|---|
| Isolamento por organização | FKs compostas | lista em "Restrições no banco"; RLS continua PENDENTE |
| CHECK | `migration.sql` | lista em "Restrições no banco" |
| Insert-only | trigger `core.forbid_mutation` | `audit_log`, `stage_history`, `lead_scores`, `contact_permissions` |
| Supressão | triggers `no_delete`, `no_truncate`, `guard_update` | revogação única |
| Únicos parciais | `partialIndexes` (preview) | owner, handoff aberto, supressão ativa, outbox |
| Guard de teste | `scripts/local-db.ts` (`requireLocalTestUrl`) | só `localhost`, `127.0.0.1`, `::1`; usado por `migrate:dev` e `test/global-setup.ts` |

O guard de localhost vale para `TEST_DATABASE_URL`; `migrate:deploy` e `seed` usam `DATABASE_URL` e **não**
passam por ele. O teste cria e derruba só o banco `fareja_it_<timestamp>_<pid>`.

## Como o banco conversa com o resto (Docker)

```mermaid
flowchart LR
  subgraph HOST["Máquina do desenvolvedor"]
    CLI["pnpm migrate:dev, test, backend dev no host"]
  end
  subgraph INT["rede internal"]
    PGC[("postgres 17.12-alpine, volume fareja_pg_data")]
    BEC["backend"]
    WKC["worker"]
  end
  BEC -->|"postgres:5432"| PGC
  WKC -->|"postgres:5432"| PGC
  CLI -->|"127.0.0.1:5432 só com compose.dev.yml, rede dev_ports"| PGC
```

- `docker/compose.yml` (projeto `fareja`): `postgres` só na rede `internal`, sem porta publicada; dados no
  volume `pg_data` (nome real `fareja_pg_data`, por causa do `name: fareja`); perfil `core`; healthcheck `pg_isready`.
- `docker/compose.dev.yml`: acrescenta a rede `dev_ports` e publica `127.0.0.1:${POSTGRES_HOST_PORT:-5432}:5432`
  (o Docker não publica porta de container só em rede `internal: true`). Nunca usar fora da máquina local.
- `DATABASE_URL` do backend/worker no compose usa o host `postgres`; no `.env` da raiz aponta para
  `localhost` (apps no host).
- Imagem do backend (`docker/backend/Dockerfile`): builda `database/` antes e copia
  `database/{package.json,node_modules,dist,prisma}` para o runtime. **Não verificado:** quem dispara
  `migrate:deploy` no ambiente (ver `docs/DEPLOY.md`).

## Escolhas que o DATABASE.md deixava em aberto

- **Estágio da oportunidade** (`OpportunityStage`, proposta): `INTERESTED`, `PROPOSAL`, `NEGOTIATION`,
  `WON`, `LOST`. Mapeamento para `LeadStatus`: INTERESTED→INTERESTED, PROPOSAL e NEGOTIATION→PROPOSAL,
  WON→WON, LOST→LOST.
- **Estimativa de busca**: colunas em `search_runs`. A linha nasce na estimativa com `status` nulo e
  `estimate_expires_at`; confirmar define `status = QUEUED` e `confirmed_at` (CHECK). O `id` é o
  `estimate_id` e o id da execução.
- **`lost_reason`**: enum `LostReason` (`PROPOSAL_REJECTED`, `NO_INTEREST`, `NO_RESPONSE`, `NOT_A_FIT`,
  `DUPLICATE`, `OTHER`) + `lost_note` livre, para derivar `prospecting_status = PROPOSAL_REJECTED`.
- **Revisão de identidade**: o candidato incerto vira `companies` própria (place_id diferente) e
  `company_match_reviews` liga `candidate_company_id` (+ `candidate_data`) à `suspected_company_id`.
- **E-mail único**: único simples + CHECK `email = lower(email)` (equivale a único por `lower(email)`).
- Demais enums internos (canal, base legal, status de campanha/proposta/mensagem etc.) são propostas.

## Desvios e pendências

- `core.users.password_hash` (pedido do Tech Lead) no lugar de `auth_subject`, que o DATABASE.md deixa
  PENDENTE até a escolha do provedor de identidade.
- `core.domain_events.published_at` (DATABASE.md) — o briefing citava `processed_at`; mantido o nome do
  documento canônico. Controle por consumidor fica no BullMQ (jobId = id do evento).
- `messages` único inclui `channel` (DATABASE.md tinha só `(organization_id, external_message_id)`).
- `ai_runs.kind`: `CLASSIFY`, `SUGGEST_REPLY`, `SIMULATION` (nomes do DATABASE.md; o briefing dizia
  classify/suggest/simulate).
- `studio.template_catalog` e `studio.client_sites` estão na migration (FR-STUDIO-002 é "Deve"), embora
  o DATABASE.md diga que nenhuma tabela `studio` entra na primeira migration.
- `companies` e `lead_sources` foram migradas com a retenção da Places ainda PENDENTE (ADR-04); o prazo
  de `expires_at` é decidido no backend.
- `core.webhook_endpoints` ficou de fora ("MVP a confirmar", depende de ADR-07).
- `partialIndexes` é preview no Prisma 7.10.1.
- `contact_permissions` e `audit_log` imutáveis podem conflitar com a política de retenção/LGPD
  (eliminação de dados pessoais); quando a política existir, uma migration ajusta os triggers.
- `template_catalog` é por organização; um catálogo global exigiria `organization_id` nulo.
- RLS continua PENDENTE (isolamento no backend).
- FKs ainda de coluna única onde a FK composta seria possível: `contact_suppressions.company_id`/`lead_id`,
  `company_match_reviews.*_company_id`, `handoffs.lead_id`, `stage_history`/`notes`/`lead_scores`→leads.
  O backend deve validar a organização nesses vínculos.
- `pnpm seed` precisa das devDependencies (`tsx`); não roda em instalação `--prod`.
- DATABASE.md ("Migrações") e plano-fundacao ainda citam `prisma.config.ts` no backend e
  `pnpm --dir backend db:*`; o real é `prisma.config.ts` em `database/` e `pnpm --dir database <script>`.
