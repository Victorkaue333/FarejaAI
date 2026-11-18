# DATABASE — Fareja.AI

> Modelo lógico **proposto**. O schema real, migrations e bancos existentes ainda devem ser auditados. Não executar mudanças destrutivas.


> Origem estrutural: `DATABASE(6).md`. Hierarquia de **14 títulos preservada**. Detalhes legados estão arquivados integralmente em `templates_originais/DATABASE(6).md`.

---

## Visão geral

| Entidade candidata | Responsabilidade |
|---|---|
| `organizations` | tenant/equipe |
| `users` | identidade |
| `memberships` | roles por organização |
| `companies` | negócios encontrados |
| `lead_sources` | proveniência de dados |
| `leads` | candidatos e score |
| `contact_permissions` | evidência de autorização |
| `contact_suppressions` | opt-out permanente |
| `campaigns` | campanhas e segmentação |
| `campaign_leads` | participações |
| `conversations` | estado e propriedade |
| `messages` | mensagens e deduplicação |
| `opportunities` | funil comercial |
| `stage_history` | histórico de etapas |
| `handoffs` | transição IA↔humano |
| `ai_runs` | decisões e modelo usado |
| `knowledge_documents` | referências recuperáveis |
| `training_scenarios` | casos de teste |
| `template_catalog` | templates próprios/licenciados |
| `client_sites` | instâncias independentes |
| `site_exports` | artefatos exportados |
| `audit_events` | registro de operações |


## Diagrama entidade-relacionamento

```mermaid
erDiagram
 ORGANIZATIONS ||--o{ LEADS : owns
 ORGANIZATIONS ||--o{ CAMPAIGNS : owns
 LEADS ||--o{ OPPORTUNITIES : generates
 OPPORTUNITIES ||--o{ CONVERSATIONS : involves
 CONVERSATIONS ||--o{ MESSAGES : contains
 CONVERSATIONS ||--o{ HANDOFFS : transfers
 TEMPLATE_CATALOG ||--o{ CLIENT_SITES : instantiates
```


### Schema `core`

Schemas lógicos candidatos: `core` (identidade, auditoria), `prospecting`, `crm`, `messaging`, `ai`, `studio`. Validar custos e viabilidade no Prisma antes de criar schemas físicos.


### Schema `crm` (visão por domínio)

| Entidade candidata | Responsabilidade |
|---|---|
| `organizations` | tenant/equipe |
| `users` | identidade |
| `memberships` | roles por organização |
| `companies` | negócios encontrados |
| `lead_sources` | proveniência de dados |
| `leads` | candidatos e score |
| `contact_permissions` | evidência de autorização |
| `contact_suppressions` | opt-out permanente |
| `campaigns` | campanhas e segmentação |
| `campaign_leads` | participações |
| `conversations` | estado e propriedade |
| `messages` | mensagens e deduplicação |
| `opportunities` | funil comercial |
| `stage_history` | histórico de etapas |
| `handoffs` | transição IA↔humano |
| `ai_runs` | decisões e modelo usado |
| `knowledge_documents` | referências recuperáveis |
| `training_scenarios` | casos de teste |
| `template_catalog` | templates próprios/licenciados |
| `client_sites` | instâncias independentes |
| `site_exports` | artefatos exportados |
| `audit_events` | registro de operações |


### Schemas `ai` e `studio`

Schemas lógicos candidatos: `core` (identidade, auditoria), `prospecting`, `crm`, `messaging`, `ai`, `studio`. Validar custos e viabilidade no Prisma antes de criar schemas físicos.


## Tabelas

| Entidade candidata | Responsabilidade |
|---|---|
| `organizations` | tenant/equipe |
| `users` | identidade |
| `memberships` | roles por organização |
| `companies` | negócios encontrados |
| `lead_sources` | proveniência de dados |
| `leads` | candidatos e score |
| `contact_permissions` | evidência de autorização |
| `contact_suppressions` | opt-out permanente |
| `campaigns` | campanhas e segmentação |
| `campaign_leads` | participações |
| `conversations` | estado e propriedade |
| `messages` | mensagens e deduplicação |
| `opportunities` | funil comercial |
| `stage_history` | histórico de etapas |
| `handoffs` | transição IA↔humano |
| `ai_runs` | decisões e modelo usado |
| `knowledge_documents` | referências recuperáveis |
| `training_scenarios` | casos de teste |
| `template_catalog` | templates próprios/licenciados |
| `client_sites` | instâncias independentes |
| `site_exports` | artefatos exportados |
| `audit_events` | registro de operações |


### core.users

Entidade proposta sujeita a análise do schema existente. Campos mínimos: `id UUID`, `organization_id` quando aplicável, `created_at`, `updated_at`, origem, estado e auditoria. Não declarar tabela criada sem migration verificada.


### crm.opportunities

Entidade proposta sujeita a análise do schema existente. Campos mínimos: `id UUID`, `organization_id` quando aplicável, `created_at`, `updated_at`, origem, estado e auditoria. Não declarar tabela criada sem migration verificada.


### prospecting.leads

Entidade proposta sujeita a análise do schema existente. Campos mínimos: `id UUID`, `organization_id` quando aplicável, `created_at`, `updated_at`, origem, estado e auditoria. Não declarar tabela criada sem migration verificada.


## Relações

Toda entidade operacional de negócio deve pertencer a uma organização; mensagens vinculam conversas, oportunidades vinculam leads, exportações vinculam instâncias de sites. Integridade referencial definida em migrations.


## Índices

Índices compostos por organização, estado e timestamps; índices únicos por identificadores externos normalizados; índice `message_id` para idempotência; índices txtai geridos pelo serviço de IA, não automaticamente pgvector.


## Migrações

Migration expand/contract, backup pré-prod, seeds apenas fictícios, nunca realizar `reset` em produção. Schema real deve ser auditado antes de escrever migration.


## Políticas de acesso (RLS)

RLS apenas se habilitado no provedor; caso contrário, isolamento no serviço e testes contra IDOR. Segredos cifrados, PII limitada e opt-out imutável na operação.
