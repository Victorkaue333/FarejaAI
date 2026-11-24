# DATABASE — Fareja.AI

> Modelo lógico **proposto** para PostgreSQL 17 com Prisma 7.10.1 (ADR-02, ver [DECISIONS](DECISIONS.md)). O diretório `database/` está vazio: não existe `schema.prisma`, migration nem banco criado. Nomes de entidade seguem a lista canônica de [`spec/rastreabilidade.md`](spec/rastreabilidade.md); este documento é a referência de campos, restrições e índices.


> Versão anterior arquivada em [archive/pre-fase-1.1/docs/DATABASE.md](archive/pre-fase-1.1/docs/DATABASE.md).

---

## Visão geral

O banco é organizado em schemas lógicos por domínio. O uso de `multiSchema` do Prisma 7.10 para criar esses schemas fisicamente ainda precisa ser validado na fundação; se for inviável, o mesmo agrupamento vira prefixo de tabela (`core_users`, `crm_campaigns` etc.) sem mudar o modelo.

| Schema | Domínio | Módulo do backend que escreve |
|---|---|---|
| `core` | identidade, organizações, papéis, auditoria, outbox, configurações, permissão e supressão de contato | `auth`, `organizations`, `users`, `audit`, `compliance` |
| `prospecting` | execuções de busca na Places API, empresas, proveniência e leads | `prospecting`, `leads` |
| `crm` | score, qualificação, campanhas, oportunidades, histórico, atividades, notas e propostas | `leads`, `campaigns`, `crm` |
| `messaging` | conversas, mensagens, handoff, notificações e eventos de entrega | `conversations`, `notifications` |
| `ai` | registros de execução da IA, base de conhecimento e cenários de simulação | `ai-gateway`, `knowledge` |
| `studio` | Website Studio (Pós-MVP) | nenhum no MVP |

Princípios que valem para todas as tabelas:

- **Tenancy explícita.** Toda entidade de negócio tem `organization_id UUID NOT NULL` com FK para `core.organizations`; toda consulta filtra por ele (FR-ACCESS-002). As exceções são `core.organizations` e `core.users`, cujo vínculo é feito por `core.memberships`.
- **Identificadores e tempo.** Chave primária `id UUID`; `created_at` e `updated_at` em `timestamptz` UTC.
- **Conteúdo do Google com prazo.** `place_id` pode ser guardado sem prazo; todo outro campo vindo da Places API tem `fetched_at` e `expires_at`. Diferente do repositório de referência leads-google-automation, que deduplica por nome e endereço e guarda o conteúdo indefinidamente, aqui a deduplicação é por `(organization_id, place_id)` e o conteúdo vence.
- **Autoridade do backend.** Só o backend grava; o AI Engine não tem credencial de banco (ADR-06).
- **Opt-out imutável.** `core.contact_suppressions` não tem caminho de exclusão.
- **Seeds fictícios.** Nenhum dado real de empresa ou pessoa entra em seed.

## Diagrama entidade-relacionamento

```mermaid
erDiagram
  ORGANIZATIONS ||--o{ MEMBERSHIPS : has
  USERS ||--o{ MEMBERSHIPS : joins
  ORGANIZATIONS ||--o{ SEARCH_RUNS : runs
  SEARCH_RUNS ||--o{ LEAD_SOURCES : records
  COMPANIES ||--o{ LEAD_SOURCES : "provenance of"
  COMPANIES ||--o| LEADS : "becomes"
  LEADS ||--o{ LEAD_SCORES : scored
  LEADS ||--o{ STAGE_HISTORY : transitions
  LEADS ||--o{ OPPORTUNITIES : generates
  OPPORTUNITIES ||--o{ ACTIVITIES : logs
  OPPORTUNITIES ||--o{ PROPOSALS : offers
  CAMPAIGNS ||--o{ CAMPAIGN_LEADS : targets
  LEADS ||--o{ CAMPAIGN_LEADS : joins
  LEADS ||--o{ CONVERSATIONS : talks
  CONVERSATIONS ||--o{ MESSAGES : contains
  CONVERSATIONS ||--o{ HANDOFFS : transfers
  MESSAGES ||--o{ DELIVERY_EVENTS : tracks
  ORGANIZATIONS ||--o{ CONTACT_SUPPRESSIONS : blocks
  ORGANIZATIONS ||--o{ KNOWLEDGE_DOCUMENTS : owns
```

O diagrama mostra as relações do MVP; o schema `studio` fica de fora por ser Pós-MVP.

### Schema `core`

`core` concentra o que é transversal. `organizations` é o tenant; `users` é a identidade de pessoa; `memberships` liga as duas com o papel. Em relação às listas anteriores, o antigo `audit_events` passou a ser `core.audit_log`, `memberships` passou a ser explicitamente `core.memberships` (substituindo a ideia de uma tabela separada de concessões de papel), e permissão e supressão de contato ficam em `core`, não em `crm`, porque valem para qualquer canal.

Enums compartilhados (`core.enums`), com valores idênticos aos JSON Schemas de [`contracts/schemas/`](contracts/schemas/):

| Enum | Valores | Fonte |
|---|---|---|
| `LeadStatus` | `NEW`, `RESEARCHED`, `QUALIFIED`, `CONTACT_ALLOWED`, `CONTACTED`, `REPLIED`, `INTERESTED`, `PROPOSAL`, `WON`, `LOST`, `OPTED_OUT` | `LeadStatus.schema.json` |
| `ConversationState` | `AI_ACTIVE`, `AUTOMATION_PAUSED`, `HUMAN_PENDING`, `HUMAN_ACTIVE`, `CLOSED` | `ConversationState.schema.json` |
| `AgentAction` | `RESPOND`, `WAIT`, `HANDOFF`, `STOP` | `AgentAction.schema.json` |
| `MembershipRole` | `owner`, `admin`, `sales`, `viewer` | RBAC de FR-ACCESS-001 |
| `SearchRunStatus` | `QUEUED`, `RUNNING`, `COMPLETED`, `FAILED`, `CANCELLED`, `BUDGET_EXCEEDED` | `ProspectingSearch.schema.json` (`run.status`) |
| `HandoffReason` / `HandoffState` | `REQUESTED_BY_CONTACT`, `PURCHASE_INTENT`, `LOW_CONFIDENCE`, `POLICY_BLOCK`, `AI_UNAVAILABLE`, `MANUAL` / `PENDING`, `ACCEPTED`, `RETURNED_TO_AI`, `CANCELLED` | `HumanHandoff.schema.json` |

Um teste de equivalência deve comparar os enums do Prisma com os schemas; qualquer divergência falha a CI.

`core.audit_log` é append-only: `actor_user_id` (nulo para o sistema), `action`, `target_type`, `target_id`, `request_id`, `payload` JSONB sem PII sensível e `created_at`. `core.domain_events` é o outbox (FR-EVT-001), com `event_type`, `aggregate_id`, `payload`, `published_at` nulo até o envio à fila e chave de idempotência única.

### Schema `crm` (visão por domínio)

| Entidade | Campos-chave | Restrições |
|---|---|---|
| `crm.lead_scores` | `lead_id`, `score` (0–100), `score_breakdown` JSONB, `rules_version` | um registro por cálculo; nunca sobrescrito |
| `crm.lead_qualifications` | `lead_id`, diagnóstico, `qualified_by_user_id` | FK para `prospecting.leads` |
| `crm.campaigns` | `name`, `status`, `approved_by_user_id`, `approved_at`, janela de horário, limite de taxa | não agenda sem `approved_at` |
| `crm.campaign_leads` | `campaign_id`, `lead_id`, rascunho, `ai_run_id`, motivo de rejeição | único `(campaign_id, lead_id)` |
| `crm.opportunities` | ver seção própria abaixo | FK para `prospecting.leads` |
| `crm.stage_history` | `lead_id`, `opportunity_id` (nulo para transição de lead), `from_value`, `to_value`, `actor_user_id`, `reason`, `request_id` | append-only |
| `crm.activities` | `opportunity_id`, `type`, `author_user_id`, `occurred_at` | autor e data obrigatórios |
| `crm.notes` | `lead_id` ou `opportunity_id`, `author_user_id`, `body` | ao menos um dos dois alvos |
| `crm.proposals` | `opportunity_id`, `amount NUMERIC(12,2)`, `currency CHAR(3)`, `created_by_user_id` | valor sempre informado por humano (FR-CRM-003) |

Todas as linhas acima também carregam `organization_id`, `created_at` e `updated_at`, conforme os princípios da visão geral.

### Schemas `ai` e `studio`

O schema `ai` guarda apenas o que o backend precisa auditar sobre a IA; o índice vetorial em si fica no volume `txtai_indexes` do AI Engine, não no Postgres, e não há pgvector no MVP. `ai.ai_runs` registra cada chamada ao AI Engine: tipo (`classify`, `suggest_reply`, `simulation`), modelo Ollama usado, `schema_version`, latência, resultado validado e a ação final decidida pelo backend. `ai.knowledge_documents` versiona documentos e playbooks (`version` inteiro crescente, `index_version` devolvido pelo AI Engine). `ai.training_scenarios` guarda os cenários de regressão do simulador, incluindo os críticos de handoff, opt-out e preço.

O schema `studio` (`template_catalog`, `client_sites`, `site_exports`, `media_assets`, `deployments`) é Pós-MVP; nenhuma tabela dele entra na primeira migration.

## Tabelas

Catálogo completo das entidades canônicas. Em relação às versões anteriores, `prospecting.search_runs` é nova e `ai.training_scenarios` passou a ter schema explícito.

| Schema | Entidade | Responsabilidade | Requisitos | Fase |
|---|---|---|---|---|
| core | `organizations` | tenant e dados da organização (`website` nulo, http/https até 2048, migration `20261118230200_settings`) | FR-AUTH-002, FR-ADMIN-003 | MVP |
| core | `users` | identidade da pessoa e perfil comercial | FR-AUTH-001, FR-USER-001 | MVP |
| core | `memberships` | papel do usuário em cada organização | FR-AUTH-002, FR-AUTH-003, FR-ACCESS-001 | MVP |
| core | `audit_log` | trilha de ações sensíveis | FR-ACCESS-003, FR-ANALYTICS-001 | MVP |
| core | `domain_events` | outbox de eventos de domínio | FR-EVT-001, FR-ANALYTICS-001 | MVP |
| core | `webhook_endpoints` | webhooks de entrada e saída | sem requisito na matriz | MVP (a confirmar) |
| core | `app_settings` | configurações da organização, tetos e tabela de preços | FR-PROS-002, FR-AI-001, FR-ADMIN-001 | MVP |
| core | `contact_permissions` | permissão de contato com evidência e base legal | FR-COMP-001 | MVP |
| core | `contact_suppressions` | opt-out permanente | FR-COMP-002 | MVP |
| core | `enums` | enums compartilhados (tipos, não tabela) | sem linha própria na matriz; usado por FR-LEAD-004, FR-MSG-001 e FR-MSG-004 | MVP |
| prospecting | `search_runs` | execução de busca, chamadas feitas e custo | FR-PROS-001, FR-PROS-002, FR-PROS-006 | MVP |
| prospecting | `companies` | empresa encontrada, com campos do Google e `expires_at` | FR-PROS-004, FR-PROS-005, FR-LEAD-001, FR-COMP-003 | MVP |
| prospecting | `lead_sources` | proveniência: fonte (`google_places`, `simulated_places`, `csv_import`), `place_id`, field mask, `fetched_at`, `expires_at` (nulo = dado próprio do usuário, sem retenção da Places), `lead_import_id` | FR-PROS-003, FR-COMP-003, FR-LEAD-006 | MVP |
| prospecting | `lead_imports` | lote de importação CSV: impressão digital (sha256 do arquivo + mapeamento), contagens e relatório sem dado pessoal; o arquivo não é gravado (migration `20261118230100_lead_import`) | FR-LEAD-006 | MVP |
| prospecting | `leads` | empresa importada no funil, com `LeadStatus` | FR-LEAD-001, FR-LEAD-003, FR-LEAD-004 | MVP |
| crm | `campaigns` | campanha, aprovação e agenda | FR-CAMP-001, FR-CAMP-003 | MVP |
| crm | `campaign_leads` | lead participante e rascunho | FR-CAMP-001, FR-CAMP-002 | MVP |
| crm | `campaign_followups` | follow-up de campanha: no máximo um por lead (único `(organization_id, lead_id)` e `campaign_lead_id`), rascunho, aprovação, envio e motivo de cancelamento; `crm.campaigns.followup_after_business_days` (0–10, padrão 2) — migration `20261121100600_alerts_followups` | FR-CAMP-004 | MVP |
| prospecting | `companies.phone_owned_at` | telefone digitado por humano no CRM: dado próprio, não vence com o conteúdo da Google/Maps nem é sobrescrito por nova coleta — migration `20261121120000_company_phone_owned` | FR-LEAD-003 | MVP |
| core | `alert_settings` | alertas ao dono: celular E.164 BR (CHECK) e eventos ligados, um por organização | FR-NOTIF-003 | MVP |
| messaging | `alert_deliveries` | tentativa de alerta sem texto (evento, conversa, desfecho, id externo); único `(organization_id, source_key)` = um alerta por evento de domínio | FR-NOTIF-003 | MVP |
| crm | `opportunities` | funil comercial | FR-CRM-001 | MVP |
| crm | `stage_history` | histórico de transições de lead e de estágio | FR-LEAD-004, FR-CRM-001 | MVP |
| crm | `activities` | atividades por oportunidade | FR-CRM-002 | MVP |
| crm | `notes` | notas de lead e de oportunidade | FR-LEAD-003, FR-CRM-002 | MVP |
| crm | `lead_scores` | score explicável e versionado | FR-LEAD-002 | MVP |
| crm | `lead_qualifications` | diagnóstico de qualificação | FR-LEAD-002 | MVP |
| crm | `proposals` | proposta com valor humano | FR-CRM-003 | MVP |
| messaging | `conversations` | conversa e `ConversationState` | FR-MSG-001, FR-MSG-003 | MVP |
| messaging | `conversation_members` | participantes internos da conversa; `last_read_at` = última leitura da pessoa (não lidas da lista, migration `20261121100300_conversation_reads`); `favorited_at`/`archived_at` = favorita e arquivada da pessoa (migration `20261124100000_conversation_member_flags`) | FR-MSG-001, FR-MSG-005 | MVP |
| messaging | `message_hides` | "apagar para mim": esconde a mensagem só da pessoa; a mensagem nunca é removida (migration `20261124100000_conversation_member_flags`) | FR-MSG-005 | MVP |
| messaging | `messages` | mensagens enviadas e recebidas | FR-MSG-002, FR-MSG-004 | MVP |
| messaging | `notifications` | alertas in-app | FR-NOTIF-001 | MVP |
| messaging | `push_subscriptions` | inscrições de push | FR-NOTIF-002 | Pós-MVP |
| messaging | `handoffs` | transferência IA → humano | FR-MSG-003 | MVP |
| messaging | `delivery_events` | eventos de entrega do gateway | FR-CAMP-003, FR-MSG-004, FR-INT-001 | MVP |
| ai | `ai_runs` | registro de cada chamada ao AI Engine | FR-CAMP-002, FR-AI-002, FR-AI-003, FR-AI-005 | MVP |
| ai | `knowledge_documents` | documentos e playbooks versionados | FR-AI-004 | MVP |
| ai | `training_scenarios` | cenários de simulação e regressão | FR-AI-005 | MVP |
| studio | `template_catalog` | templates próprios ou licenciados | FR-STUDIO-001 | Pós-MVP |
| studio | `client_sites` | site instanciado por cliente | FR-STUDIO-001 | Pós-MVP |
| studio | `site_exports` | artefatos de código exportados | FR-STUDIO-001 | Pós-MVP |
| studio | `media_assets` | mídias dos sites | FR-STUDIO-001 | Pós-MVP |
| studio | `deployments` | publicações de sites | FR-STUDIO-001 | Pós-MVP |

Onde ficam a estimativa de busca (`estimate_id` com validade curta) e as buscas salvas como entidade própria está **PENDENTE**: o catálogo canônico não tem tabela para elas, e a opção entre Redis com TTL e colunas em `search_runs` será decidida na fundação do módulo.

### core.users

| Campo | Tipo | Restrição |
|---|---|---|
| `id` | `uuid` | PK |
| `email` | `text` | `NOT NULL`; único por `lower(email)` |
| `display_name` | `text` | `NOT NULL` |
| `message_signature` | `text` | nulo; assinatura usada nos rascunhos (FR-USER-001) |
| `auth_subject` | `text` | identificador no provedor de identidade; tipo, unicidade e campos de credencial **PENDENTES** até a escolha do provedor |
| `deactivated_at` | `timestamptz` | nulo; usuário desativado não abre sessão |
| `created_at` / `updated_at` | `timestamptz` | `NOT NULL` |

`core.users` não tem `organization_id`. O vínculo com a organização e o papel ficam em `core.memberships` (`organization_id`, `user_id`, `role MembershipRole`, `invited_by_user_id`, `created_at`), com unicidade `(organization_id, user_id)` e exatamente um `owner` criado no primeiro acesso.

### crm.opportunities

| Campo | Tipo | Restrição |
|---|---|---|
| `id` | `uuid` | PK |
| `organization_id` | `uuid` | `NOT NULL`, FK `core.organizations` |
| `lead_id` | `uuid` | `NOT NULL`, FK `prospecting.leads` |
| `owner_user_id` | `uuid` | nulo, FK `core.users` (vendedor responsável) |
| `title` | `text` | `NOT NULL` |
| `stage` | enum | **PENDENTE:** a lista de estágios do kanban não existe nos contratos |
| `expected_value` | `numeric(12,2)` | nulo; só preenchido por humano |
| `currency` | `char(3)` | nulo; ISO 4217 |
| `closed_at` | `timestamptz` | nulo |
| `created_at` / `updated_at` | `timestamptz` | `NOT NULL` |

Cada mudança de `stage` grava uma linha em `crm.stage_history` com `opportunity_id` preenchido. Se um lead pode ter mais de uma oportunidade aberta ainda não foi decidido, por isso não há índice único em `lead_id`.

### prospecting.leads

| Campo | Tipo | Restrição |
|---|---|---|
| `id` | `uuid` | PK |
| `organization_id` | `uuid` | `NOT NULL`, FK `core.organizations` |
| `company_id` | `uuid` | `NOT NULL`, FK `prospecting.companies` |
| `imported_from_run_id` | `uuid` | nulo, FK `prospecting.search_runs` |
| `status` | `LeadStatus` | `NOT NULL`, padrão `NEW`; alterado só pela FSM do backend |
| `lost_reason` | `text` | obrigatório quando `status = LOST` (check constraint) |
| `tags` | `text[]` | `NOT NULL`, padrão vazio |
| `owner_user_id` | `uuid` | nulo, FK `core.users` |
| `created_at` / `updated_at` | `timestamptz` | `NOT NULL` |

A deduplicação por `place_id` acontece em dois níveis: `prospecting.companies` é único em `(organization_id, place_id)` e `prospecting.leads` é único em `(organization_id, company_id)`. Assim, importar o mesmo lugar duas vezes não cria lead novo (FR-LEAD-001). Antes da importação, o score do candidato (`score`, `score_breakdown` e `rules_version` de `LeadCandidate`) fica em `prospecting.companies` e é recalculado a cada execução; depois da importação, cada cálculo é gravado em `crm.lead_scores`. O lead não copia campos do Google; nome, endereço e telefone são lidos de `companies`, que respeita `expires_at`. O score atual é o registro mais recente de `crm.lead_scores`; desnormalizar o score em `leads` para ordenação só será avaliado depois do baseline de desempenho (NFR-002).

## Relações

- `core.memberships` liga `core.users` a `core.organizations` (N:N com papel).
- `prospecting.search_runs` pertence à organização; cada `prospecting.lead_sources` aponta para a execução que trouxe o dado e para a `prospecting.companies` correspondente.
- `prospecting.leads` aponta para uma `companies` (1:0..1 por organização); `crm.lead_scores`, `crm.lead_qualifications`, `crm.notes` e `crm.stage_history` apontam para o lead.
- `crm.opportunities` aponta para o lead; `crm.activities` e `crm.proposals` apontam para a oportunidade.
- `crm.campaign_leads` liga `crm.campaigns` a `prospecting.leads` e, quando houver rascunho de IA, a `ai.ai_runs`.
- `messaging.conversations` aponta para o lead; `messages` e `handoffs` apontam para a conversa; `delivery_events` aponta para a mensagem.
- `core.contact_permissions` e `core.contact_suppressions` referenciam o contato (lead ou identificador do canal normalizado); a supressão é consultada antes de todo envio.
- Exclusão física não é usada para entidades com valor de auditoria; FKs usam `ON DELETE RESTRICT`, exceto vínculos puramente técnicos.

## Índices

| Tabela | Índice | Motivo |
|---|---|---|
| `prospecting.companies` | único `(organization_id, place_id)` | deduplicação (FR-LEAD-001) |
| `prospecting.companies` | `(expires_at)` | job de retenção (FR-COMP-003) |
| `prospecting.leads` | único `(organization_id, company_id)` | um lead por empresa |
| `prospecting.leads` | `(organization_id, status, updated_at DESC)` | tabela e filtros de leads |
| `prospecting.leads` | GIN `(tags)` | filtro por tag |
| `prospecting.search_runs` | `(organization_id, created_at DESC)` | histórico de buscas e teto diário |
| `messaging.messages` | único `(organization_id, external_message_id)` | ingestão idempotente (FR-MSG-002) |
| `messaging.conversations` | `(organization_id, state, updated_at DESC)` | inbox por estado |
| `core.contact_suppressions` | único `(organization_id, channel, normalized_contact)` | verificação rápida antes do envio |
| `core.domain_events` | `(published_at)` parcial onde nulo | leitura do outbox |
| `core.audit_log` | `(organization_id, created_at DESC)` | consulta de auditoria |

## Migrações

O `schema.prisma` ficará em `database/prisma/` e as migrations em `database/prisma/migrations/`, apontados pelo `prisma.config.ts` do pacote `@fareja/database` (em `database/`). Comandos planejados: `pnpm --dir database migrate:dev` apenas em banco local descartável, `pnpm --dir database migrate:deploy` no deploy e `pnpm --dir database seed` com dados fictícios. Mudanças seguem o padrão expand/contract, para que a versão anterior da imagem continue funcionando durante um rollback. `prisma migrate reset` nunca roda fora de banco descartável. A migration de `prospecting.companies` depende da confirmação dos termos de retenção e exibição da Places (ADR-04).

## Políticas de acesso (RLS)

**PENDENTE:** não há decisão sobre Row-Level Security no Postgres. No MVP o isolamento é garantido no backend, com `organization_id` obrigatório em toda consulta e testes de IDOR (FR-ACCESS-002, NFR-003); RLS só será avaliada como segunda camada depois da escolha do provedor de identidade, porque depende de como a sessão chega ao banco.
