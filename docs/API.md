# API — Fareja.AI

> Catálogo de contratos **propostos**, não evidência de endpoints em produção. Nenhuma rota está implementada: o diretório `backend/` ainda não contém código. A fonte normativa de rotas, parâmetros e corpos é [`contracts/openapi.backend.v1.yaml`](contracts/openapi.backend.v1.yaml); este documento apenas resume os grupos e aponta requisitos, papéis, idempotência e erros.


> Versão anterior arquivada em [archive/pre-fase-1.1/docs/API.md](archive/pre-fase-1.1/docs/API.md).

---

## Visão geral

O backend é um monólito modular NestJS (ADR-01, ver [DECISIONS](DECISIONS.md)) que expõe uma API JSON versionada sob `/v1`, consumida exclusivamente pelo frontend. Em desenvolvimento, a base proposta é `http://localhost:3101/v1`, com a porta publicada somente em `127.0.0.1` ([plano da fundação](spec/plano-fundacao.md)). Datas trafegam em ISO 8601 UTC e identificadores internos são UUID.

O AI Engine (FastAPI + Ollama + txtai, ADR-05) tem um contrato próprio e interno em [`contracts/openapi.ai-engine.v1.yaml`](contracts/openapi.ai-engine.v1.yaml). Ele não é acessível pelo frontend, não envia mensagens, não acessa o banco e não decide transições (ADR-06). Os tipos compartilhados são JSON Schema 2020-12 em [`contracts/schemas/`](contracts/schemas/), descritos em [`contracts/README.md`](contracts/README.md). Os requisitos citados aqui são definidos apenas em [`spec/rastreabilidade.md`](spec/rastreabilidade.md).

## Autenticação

Toda rota, exceto `GET /v1/health`, exige sessão autenticada e escopo de organização. O contrato declara o esquema `session` como `http bearer` apenas como marcador: o mecanismo definitivo (sessão própria no Nest ou provedor externo) está **PENDENTE** até a escolha do provedor de identidade, que precisa ocorrer antes de FR-AUTH-001.

A autorização segue o RBAC `owner`/`admin`/`sales`/`viewer` aplicado no backend (FR-ACCESS-001). O isolamento por organização vale para toda leitura e escrita: recurso de outra organização responde `404`, nunca `403`, para não revelar existência (FR-ACCESS-002). Ações sensíveis, como transições, handoff, supressão e troca de chaves, geram registro em `core.audit_log` com ator, alvo e `requestId` (FR-ACCESS-003). A matriz de permissões por rota está **PENDENTE**: o SDD só nomeia os quatro papéis, e as restrições citadas nas seções abaixo são apenas as que a matriz de rastreabilidade e os contratos já declaram.

A chamada backend → AI Engine usa `Authorization: Bearer ${AI_INTERNAL_TOKEN}` dentro da rede Docker interna; esse token nunca chega ao navegador.

## Convenções

- **Prefixo e versão:** rotas sob `/v1`; mudança incompatível exige `/v2` e atualização de PRD, SDD, API e testes.
- **Paginação:** por cursor opaco no parâmetro `cursor`. Hoje só a lista de candidatos declara `next_cursor` na resposta; estender o mesmo formato às demais listas é proposta a confirmar no contrato.
- **Correlação:** o cliente pode enviar `X-Request-ID`; o backend ecoa o valor como `requestId` nos erros e nos logs.
- **Idempotência:** comandos com efeito externo exigem o cabeçalho `Idempotency-Key` (8 a 128 caracteres). No contrato atual são seis operações, marcadas na tabela de endpoints.
- **Validação:** corpos validados contra os JSON Schemas; campos extras são rejeitados quando o schema declara `additionalProperties: false`.
- **Erros:** sempre `application/problem+json` no formato [`ProblemDetails`](contracts/schemas/ProblemDetails.schema.json), sem PII, segredos ou stack trace.
- **Nomenclatura:** parâmetros de caminho em camelCase (`{runId}`, `{leadId}`); campos de corpo em snake_case, como nos schemas.

## Endpoints

Índice completo das 41 operações do contrato. "Idem." indica `Idempotency-Key` obrigatório.

| Método | Rota | Requisito | Idem. |
|---|---|---|---|
| GET | `/v1/health` | NFR-006 | — |
| GET | `/v1/auth/session` | FR-AUTH-001, FR-USER-001, FR-ACCESS-001 | — |
| POST | `/v1/organizations` | FR-AUTH-002 | — |
| GET | `/v1/organizations/current/members` | FR-ACCESS-001 | — |
| POST | `/v1/organizations/current/members` | FR-AUTH-003 | — |
| PATCH | `/v1/users/me` | FR-USER-001 | — |
| GET | `/v1/organizations/current` | FR-ADMIN-003 | — |
| PATCH | `/v1/organizations/current` | FR-ADMIN-003 | — |
| GET | `/v1/messaging/whatsapp/pairing` | FR-INT-003 | — |
| POST | `/v1/messaging/whatsapp/pairing` | FR-INT-003 | sim |
| POST | `/v1/messaging/whatsapp/logout` | FR-INT-003 | sim |
| POST | `/v1/prospecting/estimates` | FR-PROS-002 | — |
| POST | `/v1/prospecting/searches` | FR-PROS-001 | sim |
| GET | `/v1/prospecting/searches` | FR-PROS-006 | — |
| GET | `/v1/prospecting/searches/{runId}` | FR-PROS-001 | — |
| GET | `/v1/prospecting/searches/{runId}/candidates` | FR-PROS-003, FR-PROS-004 | — |
| POST | `/v1/prospecting/candidates/{placeId}/details` | FR-PROS-005 | sim |
| POST | `/v1/prospecting/searches/{runId}/import` | FR-LEAD-001 | sim |
| GET | `/v1/leads` | FR-LEAD-003 | — |
| GET | `/v1/leads/{leadId}` | FR-LEAD-002 | — |
| PATCH | `/v1/leads/{leadId}` | FR-LEAD-003 | — |
| POST | `/v1/leads/{leadId}/transitions` | FR-LEAD-004 | — |
| POST | `/v1/leads/{leadId}/legal-basis` | FR-COMP-001 | sim |
| PATCH | `/v1/leads/{leadId}/phone` | FR-LEAD-003 | — |
| POST | `/v1/leads/imports/preview` | FR-LEAD-006 | — |
| POST | `/v1/leads/imports` | FR-LEAD-006 | sim |
| POST | `/v1/compliance/permissions` | FR-COMP-001 | — |
| GET | `/v1/compliance/suppressions` | FR-COMP-002 | — |
| POST | `/v1/compliance/suppressions` | FR-COMP-002 | — |
| GET | `/v1/campaigns` | FR-CAMP-001 | — |
| POST | `/v1/campaigns` | FR-CAMP-001 | — |
| POST | `/v1/campaigns/{campaignId}/drafts` | FR-CAMP-002 | — |
| POST | `/v1/campaigns/{campaignId}/approval` | FR-CAMP-002 | — |
| POST | `/v1/campaigns/{campaignId}/schedule` | FR-CAMP-003 | sim |
| GET | `/v1/campaigns/{campaignId}/followup-settings` | FR-CAMP-004 | — |
| PUT | `/v1/campaigns/{campaignId}/followup-settings` | FR-CAMP-004 | — |
| GET | `/v1/followups` | FR-CAMP-004 | — |
| POST | `/v1/followups/approval` | FR-CAMP-004 | — |
| PATCH | `/v1/followups/{followupId}` | FR-CAMP-004 | — |
| POST | `/v1/followups/{followupId}/discard` | FR-CAMP-004 | — |
| GET | `/v1/alerts/settings` | FR-NOTIF-003 | — |
| PUT | `/v1/alerts/settings` | FR-NOTIF-003 | — |
| POST | `/v1/alerts/test` | FR-NOTIF-003 | — |
| GET | `/v1/opportunities` | FR-CRM-001 | — |
| POST | `/v1/opportunities` | FR-CRM-001 | sim |
| PATCH | `/v1/opportunities/{opportunityId}/stage` | FR-CRM-001 | — |
| POST | `/v1/opportunities/{opportunityId}/activities` | FR-CRM-002 | — |
| PATCH | `/v1/opportunities/{opportunityId}/activities/{activityId}` | FR-CRM-002 | — |
| GET | `/v1/leads/{leadId}/timeline` | FR-CRM-002 | — |
| POST | `/v1/opportunities/{opportunityId}/proposals` | FR-CRM-003 | — |
| GET | `/v1/conversations` | FR-MSG-001 | — |
| GET | `/v1/conversations/{conversationId}/messages` | FR-MSG-001 | — |
| POST | `/v1/conversations/{conversationId}/read` | FR-MSG-001 | — |
| PATCH | `/v1/conversations/{conversationId}/preferences` | FR-MSG-005 | — |
| DELETE | `/v1/conversations/{conversationId}/messages/{messageId}` | FR-MSG-005 | — |
| GET | `/v1/conversations/{conversationId}/insight` | FR-AI-002 | — |
| POST | `/v1/conversations/{conversationId}/messages` | FR-MSG-004 | sim |
| POST | `/v1/messages/{messageId}/send-review` | FR-MSG-004 | — |
| POST | `/v1/conversations/{conversationId}/handoff` | FR-MSG-003 | sim |
| POST | `/v1/conversations/{conversationId}/handoff/accept` | FR-MSG-003 | — |
| POST | `/v1/conversations/{conversationId}/automation` | FR-MSG-003 | — |
| POST | `/v1/ai/providers/test` | FR-AI-001 | — |
| POST | `/v1/ai/simulations` | FR-AI-005 | — |
| POST | `/v1/ai/simulations/message` | FR-AI-005 | — |
| GET | `/v1/ai/scenarios` | FR-AI-005 | — |
| GET | `/v1/knowledge/documents` | FR-AI-004 | — |
| POST | `/v1/knowledge/documents` | FR-AI-004 | — |
| GET | `/v1/notifications` | FR-NOTIF-001 | — |
| PATCH | `/v1/notifications/{notificationId}/read` | FR-NOTIF-001 | — |
| POST | `/v1/notifications/read-all` | FR-NOTIF-001 | — |
| GET | `/v1/analytics/activities` | FR-ANALYTICS-001 | — |
| GET | `/v1/analytics/summary` | FR-ANALYTICS-001 | — |

Oito operações não aparecem na coluna "Endpoints" da matriz de rastreabilidade: `GET /v1/health`, `GET /v1/organizations/current/members`, `GET /v1/campaigns`, `GET /v1/compliance/suppressions`, `POST /v1/opportunities`, `GET /v1/conversations/{conversationId}/messages`, `POST /v1/conversations/{conversationId}/automation` e `GET /v1/knowledge/documents`. Para elas, o requisito indicado acima é o mais próximo e deve ser confirmado na revisão da matriz.

### `auth` — `/v1/auth`

`GET /v1/auth/session` devolve o usuário, a organização ativa e o papel. É a única rota do grupo no contrato e responde `401` quando não há sessão válida (FR-AUTH-001). O perfil comercial do usuário, incluindo a assinatura usada nos rascunhos, também chega por essa resposta (FR-USER-001). Login, logout e renovação de sessão não têm rotas definidas porque dependem do provedor de identidade ainda não escolhido.

#### Exemplo detalhado — POST `/v1/prospecting/estimates`

A estimativa é a primeira etapa obrigatória da prospecção (FR-PROS-002): calcula chamadas e custo **sem chamar o Google** e devolve um `estimate_id` com validade limitada. Os corpos seguem `ProspectingSearch#/$defs/request` e `#/$defs/estimate`. Os valores abaixo são ilustrativos.

```http
POST /v1/prospecting/estimates HTTP/1.1
Host: localhost:3101
Content-Type: application/json
X-Request-ID: 7f3c2a10-demo

{
  "segment": "clínica odontológica",
  "city": "Campinas",
  "radius_m": 5000,
  "max_calls": 7
}
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

{
  "estimate_id": "0b6f1a52-3c1e-4f8e-9d2a-5a7e1c0f9b11",
  "request": { "segment": "clínica odontológica", "city": "Campinas", "radius_m": 5000, "max_calls": 7 },
  "calls_planned": 7,
  "sku": "Text Search Pro",
  "field_mask": ["places.id", "places.displayName", "places.formattedAddress", "places.location"],
  "estimated_cost": null,
  "daily_budget_remaining_calls": 120,
  "expires_at": "2026-11-18T15:30:00Z"
}
```

`estimated_cost` é `null` enquanto a organização não configurar a tabela de preços da Places (FR-ADMIN-001); o contrato não fixa preços e o SKU deve ser confirmado na tabela oficial vigente. Entradas fora dos limites do schema (`radius_m` entre 500 e 50000, `max_calls` entre 1 e 21) retornam `422`.

Com a fonte `maps_scraper` (FR-PROS-008), a estimativa confere a cota antes de criar o `estimate_id`, e a confirmação confere de novo: pausa após bloqueio do Google (`503`), uma coleta por vez (`409`), teto diário e intervalo mínimo entre buscas (`429`). Desde 2026-11-24, `skip_interval: true` deixa owner/admin buscar antes do fim do intervalo (outros papéis recebem `403`). O resto da cota continua valendo, e a confirmação registra `interval_skipped` na auditoria.

### `health` — `/v1/health`

Rota pública, sem sessão, usada pelo healthcheck do container. Responde `200` com `status` (`ok`, `degraded` ou `down`) e um mapa `checks` com `up`/`down` para banco, Redis e AI Engine. O AI Engine tem um `GET /health` equivalente, sem prefixo `/v1`, acessível apenas na rede interna.

### `users` — `/v1/users`

Os dados do usuário corrente chegam por `GET /v1/auth/session`. `PATCH /v1/users/me` (2026-11-18) altera só o nome de exibição do próprio usuário. **PENDENTE:** assinatura de mensagem e troca de e-mail/senha.

### `organizations` — `/v1/organizations`

| Operação | Papel | Respostas declaradas |
|---|---|---|
| `POST /v1/organizations` | usuário autenticado sem organização | `201` |
| `GET /v1/organizations/current/members` | não definido no contrato | `200` |
| `POST /v1/organizations/current/members` | `owner` ou `admin` | `201`, `403` |

| `GET /v1/organizations/current/agent-config` | `owner`, `admin`, `sales` | `200`, `403` |
| `PUT /v1/organizations/current/agent-config/draft/{step}` | `owner` ou `admin` | `200`, `403`, `404`, `409`, `422` |
| `POST /v1/organizations/current/agent-config/draft/simulations` (Idempotency-Key) | `owner` ou `admin` | `202`, `403`, `409`, `422` |
| `GET /v1/organizations/current/agent-config/versions/{version}/simulation` | `owner`, `admin`, `sales` | `200`, `404` |
| `POST /v1/organizations/current/agent-config/draft/activate` (Idempotency-Key) | `owner` ou `admin` | `200`, `403`, `409` |
| `POST /v1/organizations/current/agent-config/versions/{version}/restore` (Idempotency-Key) | `owner` ou `admin` | `200`, `404`, `409` |

Onboarding do agente (FR-ADMIN-002, Fase 1.4): as etapas 1–5 (`organization`, `services`, `ideal_customer`, `offer`, `agent_identity`) gravam o rascunho de `ai.agent_configs` (versão N+1, concorrência por `draft_revision`); a etapa 6 simula o rascunho com os cenários críticos (job `ai.simulation`, nada é enviado) e ativa só com 100% aprovados para a mesma versão, o mesmo `config_hash` e a mesma revisão do catálogo. Catálogo, preço, prazo e condições ficam em `PUT /v1/settings/commercial-catalog`. Ativar não liga resposta automática. `handoff_triggers` ainda não têm detecção (**PENDENTE**).

Configurações (FR-ADMIN-003, FR-USER-001, FR-INT-003): `PATCH /v1/users/me` altera só o nome de exibição do próprio usuário (qualquer papel). `GET /v1/organizations/current` (qualquer papel) e `PATCH /v1/organizations/current` (owner/admin, só `website`). Nome comercial, apresentação e regiões continuam no rascunho do agente (FR-ADMIN-002), fonte única. Conexão WhatsApp, só owner/admin da organização dona da sessão do gateway (`GATEWAY_ORGANIZATION_ID`; outra → 404): `POST /v1/messaging/whatsapp/pairing` (`{method:"qr"}` ou `{method:"code", phone_e164}`, `Idempotency-Key`, resposta sem segredo), `GET /v1/messaging/whatsapp/pairing` (QR/código atuais e `expires_at`, `Cache-Control: no-store`) e `POST /v1/messaging/whatsapp/logout`. `MESSAGING_PROVIDER=simulated` ou gateway em `MESSAGING_MODE=simulated` → 409 `REAL_SESSION_DISABLED`; sessão aberta → 409 `SESSION_BUSY`; gateway fora → 503 `GATEWAY_UNAVAILABLE`. `GET /v1/messaging/status` continua sem QR. Conectar não envia mensagem.

No primeiro acesso o criador da organização vira `owner` único (FR-AUTH-002). Convites por `sales` ou `viewer` recebem `403` (FR-AUTH-003). A organização "corrente" é a da sessão; não há rota que aceite `organizationId` de outra organização.

### `opportunities` — `/v1/opportunities` — **Authenticated**

| Operação | Função | Respostas declaradas |
|---|---|---|
| `GET /v1/opportunities` | funil kanban por estágio (FR-CRM-001); cada item com `last_contact_at` e `next_action` (FR-CRM-002) | `200` |
| `POST /v1/opportunities` | cria oportunidade; `Idempotency-Key` obrigatória (2026-11-21): repetir não cria outra | `201`, `400` |
| `PATCH /v1/opportunities/{opportunityId}/stage` | move de estágio e grava `crm.stage_history` | `200`, `409` |
| `POST /v1/opportunities/{opportunityId}/activities` | atividade ou nota com autor e data (FR-CRM-002); TASK com `due_at` = próxima ação | `201` |
| `PATCH /v1/opportunities/{opportunityId}/activities/{activityId}` | `{ completed: true }` conclui a atividade (idempotente) | `200`, `404` |
| `GET /v1/leads/{leadId}/timeline` | histórico do lead: atividades, notas, etapas e propostas, com último contato e próxima ação | `200`, `404` |
| `POST /v1/opportunities/{opportunityId}/proposals` | proposta com valor informado por humano (FR-CRM-003) | `201` |

O `409` da mudança de estágio indica movimento não permitido. A IA nunca preenche preço de proposta. A lista de estágios da oportunidade ainda não está definida nos contratos.

### `prospecting` — estimativas e execuções de busca

A prospecção é um módulo do backend (ADR-04), não um serviço separado. O fluxo tem duas etapas: estimativa sem chamada externa e execução confirmada em job BullMQ.

| Operação | Respostas declaradas | Observação |
|---|---|---|
| `POST /v1/prospecting/estimates` | `200`, `422` | ver exemplo acima |
| `POST /v1/prospecting/searches` | `202`, `409`, `429` | corpo `{ "estimate_id": "<uuid>" }`; idempotente |
| `GET /v1/prospecting/searches` | `200` | histórico paginado por cursor (FR-PROS-006) |
| `GET /v1/prospecting/searches/{runId}` | `200` | estado da execução no formato `ProspectingSearch#/$defs/run` |

O `409` cobre execução sem estimativa válida ou expirada (FR-PROS-002). O `429` está declarado para o caso de limite atingido antes do enfileiramento; a fronteira exata entre `429` e o estado `BUDGET_EXCEEDED` será fixada nos testes de contrato. Uma execução interrompida por teto termina com `status` `BUDGET_EXCEEDED`. Os estados possíveis estão em `run.status` de [`ProspectingSearch`](contracts/schemas/ProspectingSearch.schema.json). Reexecutar uma busca salva exige nova estimativa. Nenhum teste chama a Places API real.

Fonte (FR-PROS-007, aditivo em 2026-11-18): estimativa, execução e candidato trazem `source` (`google_places` ou `openstreetmap`). Com `PLACES_PROVIDER=osm` a busca usa OpenStreetMap (Nominatim + Overpass), `estimated_cost.amount` é 0, o teto diário de chamadas continua valendo e o `place_id` tem a forma `osm:node/<id>` (na rota de detalhes vai codificado, `osm%3Anode%2F<id>`); detalhes OSM não têm custo nem contam no teto. Nenhum teste chama Nominatim ou Overpass de verdade.

### `leads` — `/v1/leads`

| Operação | Respostas declaradas | Observação |
|---|---|---|
| `GET /v1/leads` | `200` | filtros `status` (`LeadStatus`), `tag` e `cursor` |
| `GET /v1/leads/{leadId}` | `200`, `404` | inclui `score_breakdown`, `rules_version` e histórico |
| `PATCH /v1/leads/{leadId}` | `200` | apenas tags e notas; **não** altera status |
| `POST /v1/leads/{leadId}/transitions` | `200`, `409` | corpo `{ "to": LeadStatus, "reason"?: string }` |
| `POST /v1/leads/{leadId}/legal-basis` | `200`, `403`, `404`, `409`, `422` | owner/admin, `Idempotency-Key`; corpo `{ channel, justification (≥ 30) }`; interesse legítimo B2B + FSM até `CONTACT_ALLOWED` numa transação; repetir não duplica (`permission_created: false`); opt-out/supressão → `409 CONTACT_SUPPRESSED` (FR-COMP-001) |
| `PATCH /v1/leads/{leadId}/phone` | `200`, `404`, `409`, `422` | sales+; corpo `{ phone }`; normaliza (DDD 55 incluso), celular ou fixo BR (`422 PHONE_INVALID`); troca o número das conversas vindo da Google/OSM (origem passa a `CHANNEL`), nunca o que o cliente usou; opt-out/supressão → `409 CONTACT_SUPPRESSED`; auditado sem o número |
| `POST /v1/leads/imports/preview` | `200`, `403`, `413`, `422` | multipart (`file` ou `text`, até 2 MB / 5.000 linhas); devolve colunas, amostra e `suggested_mapping`; nada é gravado (FR-LEAD-006) |
| `POST /v1/leads/imports` | `200`, `403`, `409`, `413`, `422` | multipart + `mapping` (JSON) + `default_segment`; lead `NEW`, fonte `csv_import`, sem permissão de contato; mesmo arquivo devolve o relatório do lote (`replayed`) |

Os valores de [`LeadStatus`](contracts/schemas/LeadStatus.schema.json) estão no schema e em [DATABASE](DATABASE.md). A tabela de transições permitidas, com o papel exigido em cada uma, está em [`contracts/README.md`](contracts/README.md); transição fora dela retorna `409` com `code` `LEAD_TRANSITION_INVALID`. Em geral transições manuais exigem `sales` ou superior, e a reabertura `LOST` → `RESEARCHED` exige `admin` ou superior. `OPTED_OUT` é terminal.

### `campaigns` — campanhas, rascunhos, aprovação e agenda

| Operação | Respostas declaradas | Observação |
|---|---|---|
| `GET /v1/campaigns` | `200` | lista da organização |
| `POST /v1/campaigns` | `201`, `422` | `filters.niches` (top N por nicho) ou `filters.lead_ids` (lista explícita, até 100; aditivo 2026-11-20); exclusões obrigatórias nas duas origens, `excluded_leads` um a um na prévia/lote da lista (FR-CAMP-001) |
| `POST /v1/campaigns/{campaignId}/drafts` | `202` | rascunhos gerados pela IA local, em fila |
| `POST /v1/campaigns/{campaignId}/approval` | `200` | aprovação humana obrigatória (FR-CAMP-002) |
| `POST /v1/campaigns/{campaignId}/schedule` | `202`, `409` | idempotente; respeita limite de taxa e janela (FR-CAMP-003) |

**Follow-up (FR-CAMP-004, 2026-11-21):** `GET/PUT /v1/campaigns/{campaignId}/followup-settings` (`after_business_days` 0–10, padrão 2; 0 desliga), `GET /v1/followups?campaign_id=` (pendentes e os do dia), `POST /v1/followups/approval` (owner/admin, em lote; recusados voltam em `skipped` com motivo), `PATCH /v1/followups/{followupId}` (texto do rascunho) e `POST /v1/followups/{followupId}/discard`. O worker gera no máximo um follow-up por lead depois de N dias úteis sem resposta e envia pelo agendador da campanha (os follow-ups contam no teto diário).

O `422` da criação devolve o motivo de cada lead inelegível. Agendar uma campanha sem aprovação retorna `409`. Enquanto o canal de mensagens (ADR-07) não for decidido, o agendamento não produz envio real.

### `projects` — `/v1/projects`

**PENDENTE:** as telas de Projetos (SCR-050 e SCR-051) são Pós-MVP e ainda não têm requisito na matriz; sem requisito, não há rota nem schema a documentar.

### `jobs` — `/v1/jobs`

**PENDENTE:** o contrato não expõe uma API genérica de filas. Jobs BullMQ são internos ao backend e seu andamento aparece no recurso de negócio correspondente, como `GET /v1/prospecting/searches/{runId}`; uma rota de inspeção de filas só será avaliada se a operação precisar dela.

### `conversations` — `/v1/conversations`

| Operação | Respostas declaradas | Observação |
|---|---|---|
| `GET /v1/conversations` | `200` | filtro `state` (`ConversationState`) e `cursor`; cada item traz `last_message_preview` (até 80 caracteres), `last_message_at`, `unread_count` (da pessoa da sessão) e `handoff` aberto ou null |
| `GET /v1/conversations/{conversationId}/messages` | `200` | paginado por cursor; `conversation` traz o mesmo resumo da lista |
| `POST /v1/conversations/{conversationId}/read` | `204`, `404` | marca como lida pela pessoa da sessão (viewer+); não muda a conversa |
| `PATCH /v1/conversations/{conversationId}/preferences` | `200`, `404`, `422` | `favorite` e/ou `archived` da pessoa da sessão (viewer+); devolve o resumo com `is_favorite`/`is_archived`. Arquivada volta à lista sozinha quando chega mensagem ou há handoff pendente |
| `DELETE /v1/conversations/{conversationId}/messages/{messageId}` | `204`, `404` | "apagar para mim" (viewer+): esconde só da pessoa; a mensagem fica no banco e nada vai ao WhatsApp. Auditado (`message.hidden`) |
| `GET /v1/conversations/{conversationId}/insight` | `200`, `404` | última análise gravada (forma de `POST .../suggestions`), `{}` sem análise; `outdated=true` sem rascunho quando chegou mensagem depois; nunca chama a IA |
| `POST /v1/conversations/{conversationId}/messages` | `202`, `409`, `422`, `502`, `503` | envio humano, sempre pela política do backend; idempotente. 503 = não enviado (pode tentar de novo); 502 `SEND_OUTCOME_UNKNOWN` e 409 `SEND_OUTCOME_PENDING` = não reenvie (Fase 1.4) |
| `POST /v1/messages/{messageId}/send-review` | `200`, `403`, `404`, `409`, `422` | revisão humana de envio não confirmado (`OUTCOME_UNKNOWN`); nunca envia |
| `POST /v1/conversations/{conversationId}/handoff` | `201` | cria `HumanHandoff` e muda a conversa para `HUMAN_PENDING` na mesma transação; idempotente |
| `POST /v1/conversations/{conversationId}/handoff/accept` | `200` | vendedor assume; conversa passa a `HUMAN_ACTIVE` |
| `POST /v1/conversations/{conversationId}/automation` | `200`, `409`, `422` | corpo `{ "to": "AI_ACTIVE" \| "AUTOMATION_PAUSED", "reason"? }`; `reason` obrigatório para devolver à IA (HUMAN_ACTIVE → AI_ACTIVE); auditado |

Os valores de [`ConversationState`](contracts/schemas/ConversationState.schema.json) estão no schema e em [DATABASE](DATABASE.md). Só `AI_ACTIVE` permite avaliar sugestão de IA; os demais estados bloqueiam envio automático. A decisão por mensagem recebida é um [`AgentAction`](contracts/schemas/AgentAction.schema.json) calculado pelo motor determinístico do backend, que pode rebaixar a recomendação da IA, nunca promovê-la (FR-MSG-004, ADR-06). A ingestão de mensagens recebidas virá pelo webhook do gateway, ainda **PENDENTE** (ADR-07), com deduplicação por `external_message_id` (FR-MSG-002).

### `notifications` — `/v1/notifications`

`GET /v1/notifications` lista alertas in-app da organização: handoff pendente, Ollama indisponível e falha de fila (FR-NOTIF-001). `PATCH /v1/notifications/{notificationId}/read` marca uma como lida (só a do próprio usuário, idempotente, viewer+) e `POST /v1/notifications/read-all` marca todas as não lidas do usuário. Alertas no WhatsApp pessoal do dono (FR-NOTIF-003, owner/admin): `GET/PUT /v1/alerts/settings` (número E.164 BR e eventos) e `POST /v1/alerts/test`; com o WhatsApp desconectado o alerta vira notificação `OWNER_ALERT` no sino. Notificação por e-mail e push é Pós-MVP (FR-NOTIF-002) e não tem canal nem provedor escolhidos.

### `prospecting` — candidatos, detalhes e importação

| Operação | Respostas declaradas | Observação |
|---|---|---|
| `GET /v1/prospecting/searches/{runId}/candidates` | `200` | página de `LeadCandidate` com `next_cursor` |
| `POST /v1/prospecting/candidates/{placeId}/details` | `200`, `429` | Place Details só para candidatos selecionados e verificação HTTP própria do site; idempotente |
| `POST /v1/prospecting/searches/{runId}/import` | `200` | corpo `{ "place_ids": [...] }` (1 a 200); devolve `created`, `duplicates` e (aditivo 2026-11-20) `leads[]` = `{ place_id, lead_id }` de cada empresa com lead; idempotente |

Todo candidato carrega `source`, `place_id`, `fields_requested`, `fetched_at` e `expires_at` (FR-PROS-003). Os resultados só são exibidos em mapa Google com atribuição (FR-PROS-004). A verificação HTTP do site bloqueia IPs privados para evitar SSRF (FR-PROS-005). A importação deduplica por `(organization_id, place_id)`: importar o mesmo lugar duas vezes não cria lead novo (FR-LEAD-001). Ausência de site é sinal de score, nunca filtro (FR-LEAD-002).

### `templates` — `/v1/templates`

**PENDENTE:** o catálogo de templates pertence ao Website Studio, que é Pós-MVP (FR-STUDIO-001); os contratos serão preparados quando o Studio entrar em escopo.

### `ai` — `/v1/ai`

| Operação | Respostas declaradas | Observação |
|---|---|---|
| `POST /v1/ai/providers/test` | `200` | testa o Ollama configurado no servidor; **não aceita URL** do cliente (FR-AI-001) |
| `GET /v1/ai/status` | `200` | estado do engine/Ollama/índice, `prompt_template` (legacy/universal/null) e latência média real (`avg_latency_ms`, `latency_runs`: execuções CLASSIFY/SUGGEST_REPLY bem-sucedidas da org nos últimos 7 dias) (FR-AI-001) |
| `POST /v1/ai/simulations` | `202`, `422` | enfileira simulações e regressão com cenários; sem `scenario_ids` e sem cenário crítico, semeia o conjunto padrão; ids inexistentes → `NO_SCENARIOS` (FR-AI-005) |
| `POST /v1/ai/simulations/message` | `200`, `403`, `422` | laboratório (sales+): classify + suggest-reply + motor de decisão para uma mensagem digitada, com o contexto ativo da org e resposta automática desligada; não cria conversa, não grava `ai_run`, não envia nem aplica handoff/opt-out; engine fora → `ai_available: false` (FR-AI-005) |
| `GET /v1/ai/scenarios` | `200` | cenários de regressão da org com o último resultado (entre as 20 últimas simulações) (FR-AI-005) |

Por trás dessas rotas, o backend chama o AI Engine interno: `POST /v1/providers/check`, `POST /v1/classify` (`AIClassification`, FR-AI-002), `POST /v1/suggest-reply` (`SuggestedReply`, FR-AI-003) e `POST /v1/simulations/run`. Saída inválida no schema, confiança baixa ou indisponibilidade do AI Engine resultam em `HANDOFF` decidido pelo backend. Desde a Fase 1.4 o backend manda a versão ativa do contexto da organização (`agent_config`, `OrganizationAgentConfig`) e grava o carimbo `prompt_meta` (`PromptRunMeta`) de cada execução em `ai.ai_runs` (FR-AI-006); o prompt universal só é usado com `PROMPT_TEMPLATE=universal` no AI Engine (padrão `legacy`).

### `knowledge` — `/v1/knowledge` (RAG de vendas)

`GET /v1/knowledge/documents` lista documentos e versões; `POST /v1/knowledge/documents` cadastra um documento autorizado ou playbook versionado e o envia para indexação, respondendo `201` (FR-AI-004). A indexação ocorre no AI Engine (`POST /v1/knowledge/index`, txtai), cujo índice persiste em volume próprio. O AI Engine também oferece `POST /v1/knowledge/search` para inspeção e depuração, sem rota pública correspondente no backend.

### `content-knowledge` — `/v1/content`

**PENDENTE:** não existe grupo `/v1/content` no contrato. Catálogo de serviços, preços e materiais comerciais entram pela base de conhecimento (`/v1/knowledge/documents`) ou pelas configurações da organização (FR-ADMIN-001); um recurso separado só será criado se a revisão de produto o justificar.

### `studio` — `/v1/studio`

**PENDENTE:** o Website Studio (SCR-040 a SCR-046) está fora do MVP; instanciação de template, exportação de código e publicação ainda não têm contrato nem decisão aceita (ADR-11 é proposta).

### `compliance` — `/v1/compliance`

| Operação | Respostas declaradas | Observação |
|---|---|---|
| `POST /v1/compliance/permissions` | `201` | registra permissão de contato com evidência e base legal (FR-COMP-001) |
| `GET /v1/compliance/suppressions` | `200` | lista supressões da organização |
| `POST /v1/compliance/suppressions` | `201` | opt-out permanente (FR-COMP-002) |

Não existe `DELETE` de supressão: o opt-out é irreversível e é verificado antes de qualquer envio. O lead só chega a `CONTACT_ALLOWED` com permissão registrada e sem supressão. A expiração de conteúdo do Google e de dados pessoais é um job interno, sem rota (FR-COMP-003).

### `privacy` — `/v1/privacy`

**PENDENTE:** o contrato não define rotas de acesso, correção ou eliminação de dados pessoais a pedido do titular. O fluxo depende da política de retenção (termos da Places ainda em aberto) e da base legal registrada em `core.contact_permissions`; até lá, o único mecanismo exposto é a supressão em `/v1/compliance/suppressions`.

### `admin` — `/v1/admin` (guard `owner`/`admin`)

**PENDENTE:** FR-ADMIN-001 prevê identidade comercial, catálogo de serviços com preços informados por humano e tabela de preços da Places, alteráveis só por `owner`/`admin`, mas as rotas de settings ainda não foram desenhadas no contrato.

### WebSocket — conversas em tempo real

**PENDENTE:** o contrato não define canal em tempo real. A decisão entre WebSocket, SSE ou polling via TanStack Query será tomada na fundação do inbox; qualquer canal escolhido deverá exigir sessão, respeitar o escopo da organização e permitir ressincronização pelas rotas REST.

### Exemplos de uso

Fluxo típico de prospecção até a transição do lead, com identificadores fictícios:

1. `POST /v1/prospecting/estimates` com segmento, cidade, raio e teto de chamadas; guardar o `estimate_id`.
2. `POST /v1/prospecting/searches` com `{ "estimate_id": "..." }` e `Idempotency-Key: busca-0b6f1a52`; a resposta `202` traz o `id` da execução.
3. `GET /v1/prospecting/searches/{runId}` até `status` `COMPLETED` (ou `BUDGET_EXCEEDED`).
4. `GET /v1/prospecting/searches/{runId}/candidates` para popular mapa e lista.
5. `POST /v1/prospecting/candidates/{placeId}/details` só para os candidatos selecionados.
6. `POST /v1/prospecting/searches/{runId}/import` com os `place_ids` escolhidos; conferir `created` e `duplicates`.
7. `POST /v1/leads/{leadId}/transitions` com `{ "to": "RESEARCHED" }` após a revisão.

Reenviar o passo 2 com a mesma `Idempotency-Key` deve devolver a mesma execução, sem nova chamada ao Google.

## Erros

Todo erro usa `ProblemDetails` (RFC 9457): campos obrigatórios `type`, `title`, `status`, `code` e `requestId`; opcionais `detail` e `details`. O `code` segue o padrão `^[A-Z][A-Z0-9_]+$` e é estável entre versões.

| Status | Uso no contrato |
|---|---|
| `401` | sessão ausente ou inválida |
| `403` | papel insuficiente, como convite por `sales`/`viewer` |
| `404` | recurso inexistente ou de outra organização |
| `409` | transição inválida, estimativa ausente ou vencida, campanha sem aprovação, envio bloqueado pela política |
| `422` | corpo fora do schema ou lead inelegível para campanha |
| `429` | teto de chamadas ou limite de taxa atingido |

O único `code` já fixado nos contratos é `LEAD_TRANSITION_INVALID`. O catálogo completo de códigos está **PENDENTE** e será fechado junto com os testes de contrato do backend.

### 429 — contrato de rate limit

O contrato declara `429` em `POST /v1/prospecting/searches` e `POST /v1/prospecting/candidates/{placeId}/details`, ligados aos tetos de chamadas à Places configurados por `PROSPECTING_MAX_CALLS_PER_SEARCH` e `PROSPECTING_DAILY_CALL_LIMIT` (ver [ENVIRONMENT](ENVIRONMENT.md)). Cabeçalhos como `Retry-After` e limites por usuário ou por IP ainda estão **PENDENTES**, assim como o limite na borda, já que nenhum provedor de borda foi escolhido.

## Planejado (SDD §7) × implementado

| Status | Regra |
|---|---|
| Proposto | Rota presente em `openapi.backend.v1.yaml` e resumida aqui; situação de todas as rotas hoje |
| Confirmado | Controller e teste de contrato existem no repositório e o OpenAPI gerado pelo Nest bate com o contrato |
| Implementado | Testes de integração verdes na CI, com Places API e AI Engine mockados |
