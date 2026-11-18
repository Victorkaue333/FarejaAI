# Spec-Driven Development — Fareja.AI

> **Contrato de especificação do Fareja.AI — versão 0.1 (rascunho).** Preserva a hierarquia e numeração do SDD-modelo, adaptando domínios para prospecção, vendas assistidas, CRM, IA e Website Studio.

> **Rastreabilidade-alvo:** FR ⇄ tela ⇄ entidade ⇄ endpoint/evento ⇄ critério de aceite ⇄ teste. Sem execução autorizada até ratificar decisões e auditar o código.


> Origem estrutural: `spec-driven-development(3).md`. Hierarquia de **140 títulos preservada**. Detalhes legados estão arquivados integralmente em `templates_originais/spec-driven-development(3).md`.

---

## Índice

A ordem dos **22 capítulos** e a hierarquia de subtítulos originais foram preservadas. O catálogo de 37 entidades e 15 grupos de endpoints abaixo é **proposta**, não espelho de código.


## 1. Visão e Contexto do Produto

**Fareja.AI** é uma plataforma B2B para encontrar oportunidades de serviços digitais, qualificar empresas, apoiar conversas comerciais com IA local e conduzir oportunidades até atendimento humano, proposta e produção de sites. Inclui prospecção, CRM, campanhas, inbox, Ollama + txtai e Website Studio. A prioridade do primeiro MVP é o fluxo **lead → qualificação → conversa consentida → oportunidade → handoff humano**.


### 1.1. O que é

**Fareja.AI** é uma plataforma B2B para encontrar oportunidades de serviços digitais, qualificar empresas, apoiar conversas comerciais com IA local e conduzir oportunidades até atendimento humano, proposta e produção de sites. Inclui prospecção, CRM, campanhas, inbox, Ollama + txtai e Website Studio. A prioridade do primeiro MVP é o fluxo **lead → qualificação → conversa consentida → oportunidade → handoff humano**.


### 1.2. Ecossistema modular de produtos

| Módulo | Escopo |
|---|---|
| **Auth e organização** | identidade, RBAC, equipe e auditoria |
| **Prospecção** | pesquisa por segmento/cidade, origem, deduplicação, enriquecimento e qualificação |
| **Leads** | cadastro, tags, score explicável e opt-out |
| **Campanhas** | segmentação, revisão, agendamento e histórico |
| **Conversas** | mensagens, estados, handoff humano e mídia |
| **CRM** | pipeline, oportunidades, atividades e propostas |
| **Agente comercial** | Ollama, regras de estado e geração de respostas |
| **Conhecimento** | txtai, documentos autorizados, playbooks e versionamento |
| **Treinamento** | simulador, cenários, avaliação e regressão |
| **Notificações** | alertas, push/e-mail e solicitações de atendimento |
| **Website Studio** | templates próprios/licenciados, preview, editor e exportação |
| **Projetos** | contratação, tarefas, SEO/GEO, entrega |
| **Analytics** | eventos auditáveis, indicadores e conversão |


### 1.3. Objetivo do ciclo (produto)

Seção preservada do contrato modelo, reinterpretada para Fareja.AI. Refinar durante a validação da spec; não reutilizar regras do domínio de viagens.


### 1.4. Personas (briefing §1)

| Ator | Meta |
|---|---|
| Owner | Configurar operação |
| Vendedor | Assumir oportunidades |
| Operador | Pesquisar e qualificar leads |
| Viewer | Consultar relatórios |


### 1.5. Princípios (briefing §2 — guiam toda decisão)

**Invariantes:** contato comercial apenas quando a base legal/autorização e as regras do canal permitirem; opt-out persistente; nunca inventar preço/portfólio/prazo; não enviar sem política de aprovação; `HUMAN_PENDING` e `HUMAN_ACTIVE` bloqueiam envio pelo agente; segredos somente no servidor; logs sem credenciais/dados desnecessários; limite de taxa, idempotência e auditoria. Baileys é experimental e não oficial.


### 1.6. Metas do MVP (primeiro ciclo, briefing §1)

| Indicador | Definição | Meta inicial |
|---|---|---|
| Leads qualificados | Empresas deduplicadas com problema potencial documentado | Linha de base a medir |
| Contatos autorizados | Contatos com evidência de permissão aplicável | 100% dos envios automáticos |
| Handoffs corretos | Solicitações de humano/compra transferidas e IA pausada | 100% em testes críticos |
| Erros de negócio/IA | Respostas inventadas, envio após opt-out, resposta após handoff | 0 nos cenários de aceite |
| Conversão | Oportunidades fechadas / oportunidades qualificadas | Meta após baseline |


## 2. Atores e Permissões (RBAC × Organizações)

Papéis propostos `owner`, `admin`, `sales`, `viewer`; toda ação validada no backend com escopo de organização. Não herdar Trust Tiers, KYC ou níveis de viagem.


### 2.1. Atores

Papéis propostos `owner`, `admin`, `sales`, `viewer`; toda ação validada no backend com escopo de organização. Não herdar Trust Tiers, KYC ou níveis de viagem.


### 2.2. Matriz de permissões por papel e organização

Papéis propostos `owner`, `admin`, `sales`, `viewer`; toda ação validada no backend com escopo de organização. Não herdar Trust Tiers, KYC ou níveis de viagem.


### 2.3. Transições de tier (detalhe em §10.2)

Seção preservada do contrato modelo, reinterpretada para Fareja.AI. Refinar durante a validação da spec; não reutilizar regras do domínio de viagens.


### 2.4. Fora do RBAC deste ciclo

Seção preservada do contrato modelo, reinterpretada para Fareja.AI. Refinar durante a validação da spec; não reutilizar regras do domínio de viagens.


## 3. Requisitos Funcionais (FR-*)

Seção preservada do contrato modelo, reinterpretada para Fareja.AI. Refinar durante a validação da spec; não reutilizar regras do domínio de viagens.


### 3.1. Autenticação e organizações (`auth`)

**FR-01:** Especificar o domínio de Autenticação e organizações (`auth`), incluindo operação CRUD/comando, autorização por organização, auditoria, casos negativos e critério de aceite automatizável.

**Aceite mínimo:** sucesso registrado, erro controlado, sem vazamento entre organizações e sem violar políticas de contato/IA.


### 3.2. Usuários e perfis comerciais (`users`)

**FR-02:** Especificar o domínio de Usuários e perfis comerciais (`users`), incluindo operação CRUD/comando, autorização por organização, auditoria, casos negativos e critério de aceite automatizável.

**Aceite mínimo:** sucesso registrado, erro controlado, sem vazamento entre organizações e sem violar políticas de contato/IA.


### 3.3. Permissões e auditoria (`access`)

**FR-03:** Especificar o domínio de Permissões e auditoria (`access`), incluindo operação CRUD/comando, autorização por organização, auditoria, casos negativos e critério de aceite automatizável.

**Aceite mínimo:** sucesso registrado, erro controlado, sem vazamento entre organizações e sem violar políticas de contato/IA.


### 3.4. Prospecção (`prospecting`)

**FR-04:** Especificar o domínio de Prospecção (`prospecting`), incluindo operação CRUD/comando, autorização por organização, auditoria, casos negativos e critério de aceite automatizável.

**Aceite mínimo:** sucesso registrado, erro controlado, sem vazamento entre organizações e sem violar políticas de contato/IA.


### 3.5. Leads e qualificação (`leads`)

**FR-05:** Especificar o domínio de Leads e qualificação (`leads`), incluindo operação CRUD/comando, autorização por organização, auditoria, casos negativos e critério de aceite automatizável.

**Aceite mínimo:** sucesso registrado, erro controlado, sem vazamento entre organizações e sem violar políticas de contato/IA.


### 3.6. Campanhas (`campaigns`)

**FR-06:** Especificar o domínio de Campanhas (`campaigns`), incluindo operação CRUD/comando, autorização por organização, auditoria, casos negativos e critério de aceite automatizável.

**Aceite mínimo:** sucesso registrado, erro controlado, sem vazamento entre organizações e sem violar políticas de contato/IA.


### 3.7. CRM e oportunidades (`crm`)

**FR-07:** Especificar o domínio de CRM e oportunidades (`crm`), incluindo operação CRUD/comando, autorização por organização, auditoria, casos negativos e critério de aceite automatizável.

**Aceite mínimo:** sucesso registrado, erro controlado, sem vazamento entre organizações e sem violar políticas de contato/IA.


### 3.8. Mensagens e inbox (`conversations`)

**FR-08:** Especificar o domínio de Mensagens e inbox (`conversations`), incluindo operação CRUD/comando, autorização por organização, auditoria, casos negativos e critério de aceite automatizável.

**Aceite mínimo:** sucesso registrado, erro controlado, sem vazamento entre organizações e sem violar políticas de contato/IA.


### 3.9. Notificações (`notifications`)

**FR-09:** Especificar o domínio de Notificações (`notifications`), incluindo operação CRUD/comando, autorização por organização, auditoria, casos negativos e critério de aceite automatizável.

**Aceite mínimo:** sucesso registrado, erro controlado, sem vazamento entre organizações e sem violar políticas de contato/IA.


### 3.10. Consentimento e supressão (`compliance`)

**FR-10:** Especificar o domínio de Consentimento e supressão (`compliance`), incluindo operação CRUD/comando, autorização por organização, auditoria, casos negativos e critério de aceite automatizável.

**Aceite mínimo:** sucesso registrado, erro controlado, sem vazamento entre organizações e sem violar políticas de contato/IA.


### 3.11. Agente de IA (`ai`)

**FR-11:** Especificar o domínio de Agente de IA (`ai`), incluindo operação CRUD/comando, autorização por organização, auditoria, casos negativos e critério de aceite automatizável.

**Aceite mínimo:** sucesso registrado, erro controlado, sem vazamento entre organizações e sem violar políticas de contato/IA.


### 3.12. Website Studio (`website-studio`)

**FR-12:** Especificar o domínio de Website Studio (`website-studio`), incluindo operação CRUD/comando, autorização por organização, auditoria, casos negativos e critério de aceite automatizável.

**Aceite mínimo:** sucesso registrado, erro controlado, sem vazamento entre organizações e sem violar políticas de contato/IA.


### 3.13. Administração (`admin`)

**FR-13:** Especificar o domínio de Administração (`admin`), incluindo operação CRUD/comando, autorização por organização, auditoria, casos negativos e critério de aceite automatizável.

**Aceite mínimo:** sucesso registrado, erro controlado, sem vazamento entre organizações e sem violar políticas de contato/IA.


### 3.14. Integrações (`integrations`)

**FR-14:** Especificar o domínio de Integrações (`integrations`), incluindo operação CRUD/comando, autorização por organização, auditoria, casos negativos e critério de aceite automatizável.

**Aceite mínimo:** sucesso registrado, erro controlado, sem vazamento entre organizações e sem violar políticas de contato/IA.


### 3.15. Eventos e agendamentos (`events`)

**FR-15:** Especificar o domínio de Eventos e agendamentos (`events`), incluindo operação CRUD/comando, autorização por organização, auditoria, casos negativos e critério de aceite automatizável.

**Aceite mínimo:** sucesso registrado, erro controlado, sem vazamento entre organizações e sem violar políticas de contato/IA.


### 3.16. Busca e filtros (`search`)

**FR-16:** Especificar o domínio de Busca e filtros (`search`), incluindo operação CRUD/comando, autorização por organização, auditoria, casos negativos e critério de aceite automatizável.

**Aceite mínimo:** sucesso registrado, erro controlado, sem vazamento entre organizações e sem violar políticas de contato/IA.


### 3.16. Busca e filtros (`search`)

**FR-16:** Especificar o domínio de Busca e filtros (`search`), incluindo operação CRUD/comando, autorização por organização, auditoria, casos negativos e critério de aceite automatizável.

**Aceite mínimo:** sucesso registrado, erro controlado, sem vazamento entre organizações e sem violar políticas de contato/IA.


## 4. Requisitos Não-Funcionais (NFR-01..09)

NFR-01 responsividade + AA; NFR-02 observabilidade e métricas; NFR-03 segurança e isolamento; NFR-04 pt-BR; NFR-05 LGPD; NFR-06 disponibilidade/healthcheck; NFR-07 IA governada; NFR-08 testes; NFR-09 deploy reproduzível.


## 5. Arquitetura de Alto Nível

**Modelo-alvo:** frontend Next.js/TypeScript; backend NestJS modular; `ai_engine` Python/FastAPI com Ollama e txtai; prospector existente integrado por contrato; PostgreSQL/Prisma para transações; Redis/BullMQ para jobs; gateway de mensageria isolado; Docker Compose para desenvolvimento. O código real prevalece sobre hipóteses de stack.


### 5.1. Visão macro

**Fareja.AI** é uma plataforma B2B para encontrar oportunidades de serviços digitais, qualificar empresas, apoiar conversas comerciais com IA local e conduzir oportunidades até atendimento humano, proposta e produção de sites. Inclui prospecção, CRM, campanhas, inbox, Ollama + txtai e Website Studio. A prioridade do primeiro MVP é o fluxo **lead → qualificação → conversa consentida → oportunidade → handoff humano**.


### 5.2. Decisões estruturais (detalhe nos ADRs, §15)

**Modelo-alvo:** frontend Next.js/TypeScript; backend NestJS modular; `ai_engine` Python/FastAPI com Ollama e txtai; prospector existente integrado por contrato; PostgreSQL/Prisma para transações; Redis/BullMQ para jobs; gateway de mensageria isolado; Docker Compose para desenvolvimento. O código real prevalece sobre hipóteses de stack.


## 6. Modelo de Dados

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


### 6.1. `core.enums` — enums compartilhados

**Entidade candidata:** `core.enums`. Finalidade: enums compartilhados. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.2. `core.users` — identidade

**Entidade candidata:** `core.users`. Finalidade: identidade. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.3. `core.contact_permissions` — permissões de contato

**Entidade candidata:** `core.contact_permissions`. Finalidade: permissões de contato. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.4. `core.domain_events` — outbox

**Entidade candidata:** `core.domain_events`. Finalidade: outbox. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.5. `core.webhook_endpoints` — webhooks

**Entidade candidata:** `core.webhook_endpoints`. Finalidade: webhooks. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.6. `crm.organizations` — organizações

**Entidade candidata:** `crm.organizations`. Finalidade: organizações. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.7. `prospecting.companies` — empresas

**Entidade candidata:** `prospecting.companies`. Finalidade: empresas. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.8. `prospecting.lead_sources` — fontes

**Entidade candidata:** `prospecting.lead_sources`. Finalidade: fontes. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.9. `prospecting.leads` — leads

**Entidade candidata:** `prospecting.leads`. Finalidade: leads. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.10. `crm.campaigns` — campanhas

**Entidade candidata:** `crm.campaigns`. Finalidade: campanhas. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.11. `crm.campaign_leads` — leads da campanha

**Entidade candidata:** `crm.campaign_leads`. Finalidade: leads da campanha. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.12. `crm.opportunities` — negociações

**Entidade candidata:** `crm.opportunities`. Finalidade: negociações. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.13. `crm.stage_history` — transições

**Entidade candidata:** `crm.stage_history`. Finalidade: transições. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.14. `crm.activities` — atividades

**Entidade candidata:** `crm.activities`. Finalidade: atividades. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.15. `crm.notes` — notas

**Entidade candidata:** `crm.notes`. Finalidade: notas. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.16. `crm.contact_suppressions` — não contatar

**Entidade candidata:** `crm.contact_suppressions`. Finalidade: não contatar. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.17. `crm.lead_scores` — pontuação

**Entidade candidata:** `crm.lead_scores`. Finalidade: pontuação. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.18. `crm.lead_qualifications` — diagnóstico

**Entidade candidata:** `crm.lead_qualifications`. Finalidade: diagnóstico. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.19. `messaging.conversations` — conversas

**Entidade candidata:** `messaging.conversations`. Finalidade: conversas. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.20. `messaging.conversation_members` — participantes

**Entidade candidata:** `messaging.conversation_members`. Finalidade: participantes. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.21. `messaging.messages` — mensagens

**Entidade candidata:** `messaging.messages`. Finalidade: mensagens. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.22. `messaging.notifications` — avisos

**Entidade candidata:** `messaging.notifications`. Finalidade: avisos. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.23. `messaging.push_subscriptions` — push

**Entidade candidata:** `messaging.push_subscriptions`. Finalidade: push. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.24. `messaging.handoffs` — handoff

**Entidade candidata:** `messaging.handoffs`. Finalidade: handoff. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.25. `messaging.delivery_events` — entregas

**Entidade candidata:** `messaging.delivery_events`. Finalidade: entregas. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.26. `ai.ai_runs` — execuções do agente

**Entidade candidata:** `ai.ai_runs`. Finalidade: execuções do agente. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.27. `ai.knowledge_documents` — base de conhecimento

**Entidade candidata:** `ai.knowledge_documents`. Finalidade: base de conhecimento. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.28. `studio.template_catalog` — templates

**Entidade candidata:** `studio.template_catalog`. Finalidade: templates. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.29. `studio.client_sites` — sites de clientes

**Entidade candidata:** `studio.client_sites`. Finalidade: sites de clientes. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.30. `core.audit_log` — auditoria

**Entidade candidata:** `core.audit_log`. Finalidade: auditoria. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.31. `studio.site_exports` — exportações

**Entidade candidata:** `studio.site_exports`. Finalidade: exportações. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.32. `crm.proposals` — propostas

**Entidade candidata:** `crm.proposals`. Finalidade: propostas. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.33. `studio.media_assets` — mídias

**Entidade candidata:** `studio.media_assets`. Finalidade: mídias. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.34. `studio.deployments` — deploy

**Entidade candidata:** `studio.deployments`. Finalidade: deploy. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.35. `Migrations e seeds` — governança de schema

**Entidade candidata:** `Migrations e seeds`. Finalidade: governança de schema. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.36. `core.role_grants` — permissões

**Entidade candidata:** `core.role_grants`. Finalidade: permissões. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


### 6.37. `core.app_settings` — configurações

**Entidade candidata:** `core.app_settings`. Finalidade: configurações. Campos detalhados, índices, FKs e constraints serão fixados após auditoria do banco existente. **Não criar automaticamente.**


## 7. Catálogo de Endpoints

| Método | Rota (proposta) | Função |
|---|---|---|
| GET | `/v1/health` | saúde |
| GET/POST | `/v1/leads` | leads |
| GET/PATCH | `/v1/leads/:id` | detalhes e atualização |
| POST/GET | `/v1/prospecting/searches` | buscas e jobs |
| GET/POST | `/v1/campaigns` | campanhas |
| GET/POST | `/v1/opportunities` | oportunidades |
| PATCH | `/v1/opportunities/:id/stage` | movimento no funil |
| GET | `/v1/conversations` | inbox |
| GET | `/v1/conversations/:id/messages` | mensagens |
| POST | `/v1/conversations/:id/handoff` | transferência humana |
| POST | `/v1/ai/providers/test` | teste de conexão do provedor |
| POST | `/v1/ai/simulations` | simulador |
| GET/POST | `/v1/knowledge/documents` | base de conhecimento |
| GET | `/v1/website/templates` | templates |
| GET/POST | `/v1/website/projects` | sites por cliente |
| POST | `/v1/website/projects/:id/export` | exportação |
| GET | `/v1/notifications` | alertas |


### 7.1. Auth (`auth`)

Grupo de endpoints planejado; autenticação obrigatória, validação de organização, DTOs tipados, tratamento de erros e testes de contrato. Nomes e métodos precisam ser conciliados com o NestJS existente.


### 7.2. Usuários (`users`)

Grupo de endpoints planejado; autenticação obrigatória, validação de organização, DTOs tipados, tratamento de erros e testes de contrato. Nomes e métodos precisam ser conciliados com o NestJS existente.


### 7.3. Organizações (`organizations`)

Grupo de endpoints planejado; autenticação obrigatória, validação de organização, DTOs tipados, tratamento de erros e testes de contrato. Nomes e métodos precisam ser conciliados com o NestJS existente.


### 7.4. Leads (`leads`)

Grupo de endpoints planejado; autenticação obrigatória, validação de organização, DTOs tipados, tratamento de erros e testes de contrato. Nomes e métodos precisam ser conciliados com o NestJS existente.


### 7.5. Campanhas (`campaigns`)

Grupo de endpoints planejado; autenticação obrigatória, validação de organização, DTOs tipados, tratamento de erros e testes de contrato. Nomes e métodos precisam ser conciliados com o NestJS existente.


### 7.6. Oportunidades (`crm`)

Grupo de endpoints planejado; autenticação obrigatória, validação de organização, DTOs tipados, tratamento de erros e testes de contrato. Nomes e métodos precisam ser conciliados com o NestJS existente.


### 7.7. Conversas (`conversations`) — REST + eventos

Grupo de endpoints planejado; autenticação obrigatória, validação de organização, DTOs tipados, tratamento de erros e testes de contrato. Nomes e métodos precisam ser conciliados com o NestJS existente.


### 7.8. Consentimento (`compliance`)

Grupo de endpoints planejado; autenticação obrigatória, validação de organização, DTOs tipados, tratamento de erros e testes de contrato. Nomes e métodos precisam ser conciliados com o NestJS existente.


### 7.9. Notificações (`notifications`)

Grupo de endpoints planejado; autenticação obrigatória, validação de organização, DTOs tipados, tratamento de erros e testes de contrato. Nomes e métodos precisam ser conciliados com o NestJS existente.


### 7.10. Prospecção (`prospecting`)

Grupo de endpoints planejado; autenticação obrigatória, validação de organização, DTOs tipados, tratamento de erros e testes de contrato. Nomes e métodos precisam ser conciliados com o NestJS existente.


### 7.11. IA e treinamento (`ai`)

Grupo de endpoints planejado; autenticação obrigatória, validação de organização, DTOs tipados, tratamento de erros e testes de contrato. Nomes e métodos precisam ser conciliados com o NestJS existente.


### 7.12. Website Studio (`website-studio`)

Grupo de endpoints planejado; autenticação obrigatória, validação de organização, DTOs tipados, tratamento de erros e testes de contrato. Nomes e métodos precisam ser conciliados com o NestJS existente.


### 7.13. Admin (`admin`)

Grupo de endpoints planejado; autenticação obrigatória, validação de organização, DTOs tipados, tratamento de erros e testes de contrato. Nomes e métodos precisam ser conciliados com o NestJS existente.


### 7.14. Projetos (`projects`)

Grupo de endpoints planejado; autenticação obrigatória, validação de organização, DTOs tipados, tratamento de erros e testes de contrato. Nomes e métodos precisam ser conciliados com o NestJS existente.


### 7.15. Observabilidade (`observability`)

Grupo de endpoints planejado; autenticação obrigatória, validação de organização, DTOs tipados, tratamento de erros e testes de contrato. Nomes e métodos precisam ser conciliados com o NestJS existente.


## 8. Fluxos de Navegação e Rotas

1. Prospector existente retorna empresas com fonte, cidade, segmento e campos encontrados; normalizador registra `lead_sources`.
2. Deduplicação por identificador de origem, contatos normalizados e regras conservadoras; ausência de site é **sinal**, não prova.
3. Lead passa por revisão de qualidade, autorização de contato e supressões.
4. Campanha pode gerar rascunhos com IA local; envio depende de canal, autorização e controles.
5. Mensagens recebidas alimentam classificador Ollama + consulta txtai; motor determinístico decide `RESPOND`, `WAIT`, `HANDOFF`, `STOP`.
6. Pedido de humano, compra ou opt-out provoca transição atômica; após handoff IA não responde.
7. Vendedor assume, gera proposta e pode instanciar template de site por cliente; exportação somente de código próprio/licenciado.


### 8.1. Route map — `apps/frontend` (Next.js (router a auditar))

1. Prospector existente retorna empresas com fonte, cidade, segmento e campos encontrados; normalizador registra `lead_sources`.
2. Deduplicação por identificador de origem, contatos normalizados e regras conservadoras; ausência de site é **sinal**, não prova.
3. Lead passa por revisão de qualidade, autorização de contato e supressões.
4. Campanha pode gerar rascunhos com IA local; envio depende de canal, autorização e controles.
5. Mensagens recebidas alimentam classificador Ollama + consulta txtai; motor determinístico decide `RESPOND`, `WAIT`, `HANDOFF`, `STOP`.
6. Pedido de humano, compra ou opt-out provoca transição atômica; após handoff IA não responde.
7. Vendedor assume, gera proposta e pode instanciar template de site por cliente; exportação somente de código próprio/licenciado.


### 8.2. Guards de rota (front)

Seção preservada do contrato modelo, reinterpretada para Fareja.AI. Refinar durante a validação da spec; não reutilizar regras do domínio de viagens.


### 8.3. Navegação principal (bottom nav — protótipo)

Seção preservada do contrato modelo, reinterpretada para Fareja.AI. Refinar durante a validação da spec; não reutilizar regras do domínio de viagens.


## 9. Catálogo de Telas

| Módulo | Telas planejadas |
|---|---:|
| Visão geral | 2 |
| Prospecção | 5 |
| CRM e vendas | 5 |
| Agente de IA | 7 |
| Website Studio | 7 |
| Projetos | 2 |
| Analytics | 1 |
| Configurações | 2 |
| **Total** | **31** |


### 9.1. Entrada e onboarding

Tela planejada do catálogo de 31 superfícies (contagem por módulos a validar). Documentar objetivo, ações, estados vazios, loading, erro, acesso, responsive e referência ao FR.


### 9.2. Dashboard e navegação

Tela planejada do catálogo de 31 superfícies (contagem por módulos a validar). Documentar objetivo, ações, estados vazios, loading, erro, acesso, responsive e referência ao FR.


### 9.3. Busca e prospecção

Tela planejada do catálogo de 31 superfícies (contagem por módulos a validar). Documentar objetivo, ações, estados vazios, loading, erro, acesso, responsive e referência ao FR.


### 9.4. Resultados e detalhes da empresa

Tela planejada do catálogo de 31 superfícies (contagem por módulos a validar). Documentar objetivo, ações, estados vazios, loading, erro, acesso, responsive e referência ao FR.


### 9.5. Leads e importação

Tela planejada do catálogo de 31 superfícies (contagem por módulos a validar). Documentar objetivo, ações, estados vazios, loading, erro, acesso, responsive e referência ao FR.


### 9.6. Funil e oportunidades

Tela planejada do catálogo de 31 superfícies (contagem por módulos a validar). Documentar objetivo, ações, estados vazios, loading, erro, acesso, responsive e referência ao FR.


### 9.7. Campanhas e propostas

Tela planejada do catálogo de 31 superfícies (contagem por módulos a validar). Documentar objetivo, ações, estados vazios, loading, erro, acesso, responsive e referência ao FR.


### 9.8. Conversas e handoff

Tela planejada do catálogo de 31 superfícies (contagem por módulos a validar). Documentar objetivo, ações, estados vazios, loading, erro, acesso, responsive e referência ao FR.


### 9.9. AI Studio e treinamento

Tela planejada do catálogo de 31 superfícies (contagem por módulos a validar). Documentar objetivo, ações, estados vazios, loading, erro, acesso, responsive e referência ao FR.


### 9.10. Conhecimento e integrações

Tela planejada do catálogo de 31 superfícies (contagem por módulos a validar). Documentar objetivo, ações, estados vazios, loading, erro, acesso, responsive e referência ao FR.


### 9.11. Conta e configurações

Tela planejada do catálogo de 31 superfícies (contagem por módulos a validar). Documentar objetivo, ações, estados vazios, loading, erro, acesso, responsive e referência ao FR.


### 9.12. Website Studio e projetos

Tela planejada do catálogo de 31 superfícies (contagem por módulos a validar). Documentar objetivo, ações, estados vazios, loading, erro, acesso, responsive e referência ao FR.


### 9.13. Modais globais e painéis

Tela planejada do catálogo de 31 superfícies (contagem por módulos a validar). Documentar objetivo, ações, estados vazios, loading, erro, acesso, responsive e referência ao FR.


## 10. Regras de Negócio Críticas

**Invariantes:** contato comercial apenas quando a base legal/autorização e as regras do canal permitirem; opt-out persistente; nunca inventar preço/portfólio/prazo; não enviar sem política de aprovação; `HUMAN_PENDING` e `HUMAN_ACTIVE` bloqueiam envio pelo agente; segredos somente no servidor; logs sem credenciais/dados desnecessários; limite de taxa, idempotência e auditoria. Baileys é experimental e não oficial.

`NEW → RESEARCHED → QUALIFIED → CONTACT_ALLOWED → CONTACTED → REPLIED → INTERESTED → PROPOSAL → WON/LOST`, com estados paralelos `OPTED_OUT`, `HUMAN_PENDING`, `HUMAN_ACTIVE` e `AUTOMATION_PAUSED`. Transições validadas por regras e registradas em histórico.


### 10.1. Score e qualificação do lead

**Invariantes:** contato comercial apenas quando a base legal/autorização e as regras do canal permitirem; opt-out persistente; nunca inventar preço/portfólio/prazo; não enviar sem política de aprovação; `HUMAN_PENDING` e `HUMAN_ACTIVE` bloqueiam envio pelo agente; segredos somente no servidor; logs sem credenciais/dados desnecessários; limite de taxa, idempotência e auditoria. Baileys é experimental e não oficial.

`NEW → RESEARCHED → QUALIFIED → CONTACT_ALLOWED → CONTACTED → REPLIED → INTERESTED → PROPOSAL → WON/LOST`, com estados paralelos `OPTED_OUT`, `HUMAN_PENDING`, `HUMAN_ACTIVE` e `AUTOMATION_PAUSED`. Transições validadas por regras e registradas em histórico.


### 10.2. Transições do funil

**Invariantes:** contato comercial apenas quando a base legal/autorização e as regras do canal permitirem; opt-out persistente; nunca inventar preço/portfólio/prazo; não enviar sem política de aprovação; `HUMAN_PENDING` e `HUMAN_ACTIVE` bloqueiam envio pelo agente; segredos somente no servidor; logs sem credenciais/dados desnecessários; limite de taxa, idempotência e auditoria. Baileys é experimental e não oficial.

`NEW → RESEARCHED → QUALIFIED → CONTACT_ALLOWED → CONTACTED → REPLIED → INTERESTED → PROPOSAL → WON/LOST`, com estados paralelos `OPTED_OUT`, `HUMAN_PENDING`, `HUMAN_ACTIVE` e `AUTOMATION_PAUSED`. Transições validadas por regras e registradas em histórico.


### 10.3. Pipeline de handoff humano

**Invariantes:** contato comercial apenas quando a base legal/autorização e as regras do canal permitirem; opt-out persistente; nunca inventar preço/portfólio/prazo; não enviar sem política de aprovação; `HUMAN_PENDING` e `HUMAN_ACTIVE` bloqueiam envio pelo agente; segredos somente no servidor; logs sem credenciais/dados desnecessários; limite de taxa, idempotência e auditoria. Baileys é experimental e não oficial.

`NEW → RESEARCHED → QUALIFIED → CONTACT_ALLOWED → CONTACTED → REPLIED → INTERESTED → PROPOSAL → WON/LOST`, com estados paralelos `OPTED_OUT`, `HUMAN_PENDING`, `HUMAN_ACTIVE` e `AUTOMATION_PAUSED`. Transições validadas por regras e registradas em histórico.


### 10.4. Política de contatos autorizados

**Invariantes:** contato comercial apenas quando a base legal/autorização e as regras do canal permitirem; opt-out persistente; nunca inventar preço/portfólio/prazo; não enviar sem política de aprovação; `HUMAN_PENDING` e `HUMAN_ACTIVE` bloqueiam envio pelo agente; segredos somente no servidor; logs sem credenciais/dados desnecessários; limite de taxa, idempotência e auditoria. Baileys é experimental e não oficial.

`NEW → RESEARCHED → QUALIFIED → CONTACT_ALLOWED → CONTACTED → REPLIED → INTERESTED → PROPOSAL → WON/LOST`, com estados paralelos `OPTED_OUT`, `HUMAN_PENDING`, `HUMAN_ACTIVE` e `AUTOMATION_PAUSED`. Transições validadas por regras e registradas em histórico.


### 10.5. Contrato do Website Studio

**Invariantes:** contato comercial apenas quando a base legal/autorização e as regras do canal permitirem; opt-out persistente; nunca inventar preço/portfólio/prazo; não enviar sem política de aprovação; `HUMAN_PENDING` e `HUMAN_ACTIVE` bloqueiam envio pelo agente; segredos somente no servidor; logs sem credenciais/dados desnecessários; limite de taxa, idempotência e auditoria. Baileys é experimental e não oficial.

`NEW → RESEARCHED → QUALIFIED → CONTACT_ALLOWED → CONTACTED → REPLIED → INTERESTED → PROPOSAL → WON/LOST`, com estados paralelos `OPTED_OUT`, `HUMAN_PENDING`, `HUMAN_ACTIVE` e `AUTOMATION_PAUSED`. Transições validadas por regras e registradas em histórico.


### 10.6. Outbox e idempotência

**Invariantes:** contato comercial apenas quando a base legal/autorização e as regras do canal permitirem; opt-out persistente; nunca inventar preço/portfólio/prazo; não enviar sem política de aprovação; `HUMAN_PENDING` e `HUMAN_ACTIVE` bloqueiam envio pelo agente; segredos somente no servidor; logs sem credenciais/dados desnecessários; limite de taxa, idempotência e auditoria. Baileys é experimental e não oficial.

`NEW → RESEARCHED → QUALIFIED → CONTACT_ALLOWED → CONTACTED → REPLIED → INTERESTED → PROPOSAL → WON/LOST`, com estados paralelos `OPTED_OUT`, `HUMAN_PENDING`, `HUMAN_ACTIVE` e `AUTOMATION_PAUSED`. Transições validadas por regras e registradas em histórico.


### 10.7. Aprovação e supervisão de IA

**Invariantes:** contato comercial apenas quando a base legal/autorização e as regras do canal permitirem; opt-out persistente; nunca inventar preço/portfólio/prazo; não enviar sem política de aprovação; `HUMAN_PENDING` e `HUMAN_ACTIVE` bloqueiam envio pelo agente; segredos somente no servidor; logs sem credenciais/dados desnecessários; limite de taxa, idempotência e auditoria. Baileys é experimental e não oficial.

`NEW → RESEARCHED → QUALIFIED → CONTACT_ALLOWED → CONTACTED → REPLIED → INTERESTED → PROPOSAL → WON/LOST`, com estados paralelos `OPTED_OUT`, `HUMAN_PENDING`, `HUMAN_ACTIVE` e `AUTOMATION_PAUSED`. Transições validadas por regras e registradas em histórico.


## 11. User Stories Consolidadas

- Como desenvolvedor, quero selecionar leads qualificados com origem verificável para não perder tempo com listas brutas.
- Como vendedor, quero receber handoff com resumo para assumir sem repetir perguntas.
- Como administrador, quero corrigir conversas no laboratório antes de usar o agente.
- Como prestador, quero instanciar site para cliente com exportação de código que posso manter.


## 12. Plano de Verificação

- Unit: FSM, scoring, política de contato e regras de handoff.
- Contract: DTOs, eventos e integração dos adaptadores.
- Integration: Postgres, Redis, AI Engine e persistência txtai.
- E2E: lead→proposta, opt-out e handoff.
- Security: IDOR, segredos, SSRF em endpoint Ollama e gestão de sessão.
- Visual: desktop/tablet/mobile e reduced motion.


### 12.1. Pirâmide

- Unit: FSM, scoring, política de contato e regras de handoff.
- Contract: DTOs, eventos e integração dos adaptadores.
- Integration: Postgres, Redis, AI Engine e persistência txtai.
- E2E: lead→proposta, opt-out e handoff.
- Security: IDOR, segredos, SSRF em endpoint Ollama e gestão de sessão.
- Visual: desktop/tablet/mobile e reduced motion.


### 12.2. Critérios de aceite do ciclo (SPEC §6 — Definition of Done do "80%")

- Unit: FSM, scoring, política de contato e regras de handoff.
- Contract: DTOs, eventos e integração dos adaptadores.
- Integration: Postgres, Redis, AI Engine e persistência txtai.
- E2E: lead→proposta, opt-out e handoff.
- Security: IDOR, segredos, SSRF em endpoint Ollama e gestão de sessão.
- Visual: desktop/tablet/mobile e reduced motion.


### 12.3. Gates

- Unit: FSM, scoring, política de contato e regras de handoff.
- Contract: DTOs, eventos e integração dos adaptadores.
- Integration: Postgres, Redis, AI Engine e persistência txtai.
- E2E: lead→proposta, opt-out e handoff.
- Security: IDOR, segredos, SSRF em endpoint Ollama e gestão de sessão.
- Visual: desktop/tablet/mobile e reduced motion.


## 13. Divisão de Trabalho (Equipe)

**Fareja.AI** é uma plataforma B2B para encontrar oportunidades de serviços digitais, qualificar empresas, apoiar conversas comerciais com IA local e conduzir oportunidades até atendimento humano, proposta e produção de sites. Inclui prospecção, CRM, campanhas, inbox, Ollama + txtai e Website Studio. A prioridade do primeiro MVP é o fluxo **lead → qualificação → conversa consentida → oportunidade → handoff humano**.


## 14. Riscos e Mitigações

Riscos principais: status não auditado de repositórios, licença de dados/templates, WhatsApp não oficial, disponibilidade do Ollama local, alucinações de IA e escopo amplo do Studio. Mitigações em `PROJECT_CONTEXT.md`.


## 15. ADRs (resumo — íntegra em [arquitetura-sistema.md](../docs/architecture/arquitetura-sistema.md) §2)

**Modelo-alvo:** frontend Next.js/TypeScript; backend NestJS modular; `ai_engine` Python/FastAPI com Ollama e txtai; prospector existente integrado por contrato; PostgreSQL/Prisma para transações; Redis/BullMQ para jobs; gateway de mensageria isolado; Docker Compose para desenvolvimento. O código real prevalece sobre hipóteses de stack.


## 16. CI/CD e Ambientes

Local Docker Compose; CI com lint, typecheck, testes, build e verificação de segredo; staging/produção a definir.


## 17. Variáveis de Ambiente

Ver `docs/ENVIRONMENT.md`; configurar URL interna Ollama, modelo, txtai, PostgreSQL, Redis, tokens internos e CORS, nunca segredos públicos.


## 18. Observabilidade

IDs de correlação, métricas de pipeline, logs sem PII, taxa de handoff, tempo de classificação, falhas da fila, indisponibilidade do Ollama e auditoria dos prompts/respostas conforme retenção.


## 19. Diagramas de Sequência

Seção preservada do contrato modelo, reinterpretada para Fareja.AI. Refinar durante a validação da spec; não reutilizar regras do domínio de viagens.


### 19.1. Prospecção → lead

```mermaid
sequenceDiagram
 participant U as Usuário/Cliente
 participant B as Backend
 participant A as Agente IA
 participant D as Banco
 U->>B: Evento/ação autorizada
 B->>D: Validar estado e permissão
 B->>A: Classificar/consultar (quando permitido)
 A-->>B: Sugestão estruturada
 B->>D: Decisão auditável
 B-->>U: Resposta ou handoff
```


### 19.2. Conversa → interesse

```mermaid
sequenceDiagram
 participant U as Usuário/Cliente
 participant B as Backend
 participant A as Agente IA
 participant D as Banco
 U->>B: Evento/ação autorizada
 B->>D: Validar estado e permissão
 B->>A: Classificar/consultar (quando permitido)
 A-->>B: Sugestão estruturada
 B->>D: Decisão auditável
 B-->>U: Resposta ou handoff
```


### 19.3. Pedido de humano → handoff

```mermaid
sequenceDiagram
 participant U as Usuário/Cliente
 participant B as Backend
 participant A as Agente IA
 participant D as Banco
 U->>B: Evento/ação autorizada
 B->>D: Validar estado e permissão
 B->>A: Classificar/consultar (quando permitido)
 A-->>B: Sugestão estruturada
 B->>D: Decisão auditável
 B-->>U: Resposta ou handoff
```


### 19.4. Treinamento e avaliação do agente

```mermaid
sequenceDiagram
 participant U as Usuário/Cliente
 participant B as Backend
 participant A as Agente IA
 participant D as Banco
 U->>B: Evento/ação autorizada
 B->>D: Validar estado e permissão
 B->>A: Classificar/consultar (quando permitido)
 A-->>B: Sugestão estruturada
 B->>D: Decisão auditável
 B-->>U: Resposta ou handoff
```


### 19.5. Proposta → projeto de site

```mermaid
sequenceDiagram
 participant U as Usuário/Cliente
 participant B as Backend
 participant A as Agente IA
 participant D as Banco
 U->>B: Evento/ação autorizada
 B->>D: Validar estado e permissão
 B->>A: Classificar/consultar (quando permitido)
 A-->>B: Sugestão estruturada
 B->>D: Decisão auditável
 B-->>U: Resposta ou handoff
```


## 20. Roadmap Pós-Ciclo (Backlog)

M0 auditoria; M1 infra/contratos; M2 Design System; M3 leads/CRM; M4 laboratório IA; M5 mensageria conforme autorização; M6 Website Studio.


## 21. Onboarding de Desenvolvedores

1. Ler PRD e SDD. 2. Auditar scripts locais. 3. Rodar stack de teste com dados fictícios. 4. Escolher FR e criar teste. 5. Alterar código em módulo único. 6. Atualizar contratos e changelog.


## 22. Estrutura do Projeto

Estrutura observada `ai_engine/`, `backend/`, `database/`, `docker/`, `frontend/`. Preservar até auditoria. Container por runtime; domínios lógicos permanecem modulares.


### 22.1. Monorepo (código — nasce na fundação)

Estrutura observada `ai_engine/`, `backend/`, `database/`, `docker/`, `frontend/`. Preservar até auditoria. Container por runtime; domínios lógicos permanecem modulares.


### 22.2. Planejamento (este repositório, hoje)

Seção preservada do contrato modelo, reinterpretada para Fareja.AI. Refinar durante a validação da spec; não reutilizar regras do domínio de viagens.


### 22.3. Política de camadas

Seção preservada do contrato modelo, reinterpretada para Fareja.AI. Refinar durante a validação da spec; não reutilizar regras do domínio de viagens.


### 22.4. Convenção de nomes dos planos

Seção preservada do contrato modelo, reinterpretada para Fareja.AI. Refinar durante a validação da spec; não reutilizar regras do domínio de viagens.
