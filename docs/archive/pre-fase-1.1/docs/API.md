# API — Fareja.AI

> Catálogo de contratos **propostos**, não evidência de endpoints em produção. Toda rota deve ser confirmada por inspeção de controllers e OpenAPI antes de marcar como implementada.


> Origem estrutural: `API(6).md`. Hierarquia de **32 títulos preservada**. Detalhes legados estão arquivados integralmente em `templates_originais/API(6).md`.

---

## Visão geral

Base proposta `http://localhost:3001/v1`, JSON, ISO 8601 UTC, API tipada e versionada. Porta e prefixo dependem de inspeção do NestJS.


## Autenticação

Bearer JWT/sessão com controle de organização e papéis. Escolha de provedor de identidade em aberto; não copiar Supabase Auth do Glipy sem decisão.


## Convenções

Paginação por cursor quando necessária, códigos HTTP semânticos, `X-Request-ID`, validação DTO, RFC 7807 (proposta), idempotency key em comandos e limites de taxa.


## Endpoints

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


### `auth` — `/v1/auth`

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


#### Exemplo detalhado — POST `/v1/auth/register`

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `health` — `/v1/health`

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `users` — `/v1/users`

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `organizations` — `/v1/organizations`

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `opportunities` — `/v1/opportunities` — **Authenticated**

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `prospecting` — intents, checklist, wishlist, summary

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `leads` — `/v1/leads`

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `campaigns` — posts, comentários, votos, denúncias, feed

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `projects` — `/v1/projects`

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `jobs` — `/v1/jobs`

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `conversations` — `/v1/conversations`

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `notifications` — `/v1/notifications`

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `prospecting` · `search` · `map` · `geo` · `listings`

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `templates` — `/v1/templates`

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `ai` — `/v1/ai`

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `knowledge` — `/v1/knowledge` (RAG de vendas)

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `content-knowledge` — `/v1/content` (M38 · [ADR-43](DECISIONS.md#adr-43))

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `studio` — `/v1/studio`

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `compliance` — `/v1/compliance`

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `privacy` — `/v1/privacy` (M83 · [ADR-61](DECISIONS.md#adr-61))

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### `admin` — `/v1/admin` (guard `Admin`, `Mod` onde indicado)

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


### WebSocket — conversas em tempo real

Canal autenticado para eventos de atualização de conversas, notificações e handoff, com re-sync via REST. Não assumir Socket.io existente.


### Exemplos de uso

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


## Erros

Erro padronizado com `code`, `message`, `requestId` e `details` seguros; `401`, `403`, `404`, `409`, `422`, `429`, `500` e sem vazar PII.


### 429 — contrato de rate limit

**Contrato sugerido para este grupo:** CRUD autenticado, paginação, validação de organização e auditoria; confirmar nomes de rotas na auditoria.


## Planejado (SDD §7) × implementado

| Status | Regra |
|---|---|
| Proposto | Aparece neste catálogo |
| Confirmado | Só após controller, teste e OpenAPI no repo |
| Implementado | Só após validação automatizada |
