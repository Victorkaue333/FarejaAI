# Contratos v1 — Fareja.AI

> **Status:** proposta v1 (Fase 1.1, 2026-11-18). Nenhum destes contratos está implementado. Fonte única: os JSON Schemas em [`schemas/`](schemas/). As especificações OpenAPI referenciam esses schemas por `$ref` e não redefinem tipos.

| Arquivo | Conteúdo |
|---|---|
| [`schemas/`](schemas/) | JSON Schema 2020-12 dos tipos compartilhados |
| [`openapi.backend.v1.yaml`](openapi.backend.v1.yaml) | API pública do backend NestJS (`/v1`), consumida pelo frontend |
| [`openapi.ai-engine.v1.yaml`](openapi.ai-engine.v1.yaml) | API interna do AI Engine, consumida **somente** pelo backend |

## Princípios

1. **Autoridade do backend.** Transições de `LeadStatus` e `ConversationState`, a decisão `AgentAction` e todo envio de mensagem acontecem no backend. O AI Engine não acessa o banco, não conhece o canal de mensagens e não possui endpoint de envio.
2. **IA sugere, backend decide.** `AIClassification` e `SuggestedReply` são insumos. O backend pode rebaixar uma recomendação (`RESPOND` → `WAIT`/`HANDOFF`/`STOP`), nunca promovê-la.
3. **Versionamento.** Rotas sob `/v1`; payloads de IA carregam `schema_version`. Mudança incompatível exige `/v2` e atualização de PRD, SDD, API e testes (CLAUDE.md, "Decisões fixas").
4. **Erros.** Sempre [`ProblemDetails`](schemas/ProblemDetails.schema.json) com `code` estável e `requestId` (eco de `X-Request-ID`).
5. **Idempotência.** Comandos que causam efeito externo (executar busca, agendar campanha, enviar mensagem, criar handoff) exigem `Idempotency-Key`.
6. **Autenticação serviço-serviço.** Backend → AI Engine usa `Authorization: Bearer ${AI_INTERNAL_TOKEN}` em rede interna Docker.

## Tipos

| Tipo | Schema | Produzido por | Consumido por | Requisitos |
|---|---|---|---|---|
| `LeadCandidate` | [schema](schemas/LeadCandidate.schema.json) | backend `prospecting` | frontend, backend `leads` | FR-PROS-001, FR-PROS-003, FR-PROS-005, FR-LEAD-001, FR-LEAD-002 |
| `ProspectingSearch` | [schema](schemas/ProspectingSearch.schema.json) | frontend (request), backend (estimate/run) | frontend | FR-PROS-001, FR-PROS-002 |
| `LeadStatus` | [schema](schemas/LeadStatus.schema.json) | backend `leads` | todos | FR-LEAD-004 |
| `ConversationState` | [schema](schemas/ConversationState.schema.json) | backend `conversations` | frontend, motor de decisão | FR-MSG-001, FR-MSG-003 |
| `AgentAction` | [schema](schemas/AgentAction.schema.json) | backend (decisão), AI Engine (recomendação) | backend | FR-MSG-004, FR-AI-003 |
| `AIClassification` | [schema](schemas/AIClassification.schema.json) | AI Engine | backend | FR-AI-002 |
| `SuggestedReply` | [schema](schemas/SuggestedReply.schema.json) | AI Engine | backend, frontend (inspeção) | FR-AI-003, FR-CAMP-002 |
| `HumanHandoff` | [schema](schemas/HumanHandoff.schema.json) | backend `conversations` | frontend, notificações | FR-MSG-003, FR-NOTIF-001 |
| `CommercialCatalog` | [schema](schemas/CommercialCatalog.schema.json) | backend `settings` (`PUT /v1/settings/commercial-catalog`) | backend (validador comercial, `catalog`/`commercial_terms` do AI Engine), frontend/onboarding | FR-ADMIN-001, FR-AI-003 |
| `OrganizationAgentConfig` | [schema](schemas/OrganizationAgentConfig.schema.json) | backend `agent-config` (versão de `ai.agent_configs`) | AI Engine (`agent_config` em classify/suggest-reply/simulations, prompt universal) | FR-ADMIN-002, FR-AI-006 |
| `PromptRunMeta` | [schema](schemas/PromptRunMeta.schema.json) | AI Engine (`prompt_meta` em `AIClassification`/`SuggestedReply`) | backend (`ai.ai_runs`) | FR-AI-006 |

## LeadStatus

Funil principal. `OPTED_OUT` é terminal e irreversível (FR-COMP-002).

| De | Para | Quem dispara | Pré-condição |
|---|---|---|---|
| `NEW` | `RESEARCHED` | usuário `sales`+ ou job de detalhamento | Place Details ou revisão manual registrada |
| `RESEARCHED` | `QUALIFIED` | usuário `sales`+ | score calculado com `rules_version` |
| `QUALIFIED` | `CONTACT_ALLOWED` | usuário `sales`+ | existe `contact_permission` válida e nenhuma `contact_suppression` |
| `CONTACT_ALLOWED` | `CONTACTED` | sistema, ao confirmar o primeiro envio | envio aprovado pela política (ver AgentAction) |
| `CONTACTED` | `REPLIED` | sistema, ao ingerir mensagem recebida | mensagem nova e idempotente |
| `REPLIED` | `INTERESTED` | usuário `sales`+ | — |
| `INTERESTED` | `PROPOSAL` | usuário `sales`+ | proposta registrada (FR-CRM-003) |
| `PROPOSAL` | `WON` / `LOST` | usuário `sales`+ | — |
| qualquer não terminal | `LOST` | usuário `sales`+ | motivo obrigatório |
| `LOST` | `RESEARCHED` | usuário `admin`+ | reabertura auditada |
| qualquer | `OPTED_OUT` | sistema (classificação `OPT_OUT` confirmada) ou usuário | cria `contact_suppression` na mesma transação |

Toda transição grava `crm.stage_history` e `core.audit_log`. Transição fora da tabela retorna `409 LEAD_TRANSITION_INVALID`. A IA nunca dispara transição diretamente: sinais de IA viram eventos que o backend avalia.

Lead `WON` (cliente) pode ter oportunidades novas abertas por usuário `sales`+ (pós-venda); o status do lead não muda, nem na criação nem nos movimentos de estágio dessas oportunidades (cliente não volta ao funil).

## ConversationState

| De | Para | Gatilho |
|---|---|---|
| `AI_ACTIVE` | `HUMAN_PENDING` | sinal `requests_human`/`purchase_intent`, confiança abaixo do limiar, IA indisponível, ação manual, **mensagem de cliente (pós-venda) ou de número associado a mais de um lead** — **atômico com criação de `HumanHandoff`** |
| `AUTOMATION_PAUSED` | `HUMAN_PENDING` | handoff manual ou sinal de pedido de humano durante a pausa — atômico com `HumanHandoff` |
| `HUMAN_PENDING` | `HUMAN_ACTIVE` | vendedor aceita o handoff |
| `HUMAN_ACTIVE` | `AI_ACTIVE` | vendedor devolve explicitamente à IA (auditado) |
| `AI_ACTIVE` | `AUTOMATION_PAUSED` | pausa manual ou falha repetida da fila |
| `AUTOMATION_PAUSED` | `AI_ACTIVE` | retomada manual |
| qualquer | `CLOSED` | encerramento manual, `WON`/`LOST` ou opt-out |

Mensagem de cliente (pós-venda) em `AUTOMATION_PAUSED` não muda o estado (um humano pausou): gera no máximo uma notificação `HANDOFF` não lida por conversa. Contato com opt-out/supressão que escreve de novo não abre conversa ativa: a mensagem é registrada na última conversa `CLOSED` do lead naquele número (ou numa criada já `CLOSED`), sem notificação e sem IA.

Somente `AI_ACTIVE` permite avaliar uma sugestão de IA. `HUMAN_PENDING`, `HUMAN_ACTIVE`, `AUTOMATION_PAUSED` e `CLOSED` bloqueiam envio automático (invariante de CLAUDE.md).

## AgentAction — motor de decisão do backend

Avaliado para cada mensagem recebida, na ordem; a primeira regra verdadeira decide:

1. Contato suprimido ou `signals.opt_out` → `STOP` (+ transição para `OPTED_OUT`).
2. Conversa fora de `AI_ACTIVE` → `WAIT` (nada é enviado).
3. `signals.requests_human` ou `signals.purchase_intent` → `HANDOFF`. Também **lead cliente** (`WON` ou com oportunidade `WON`) **ou número associado a mais de um lead** → `HANDOFF` (motivo `POLICY_BLOCK`; a notificação leva `signal` `POST_SALE`/`AMBIGUOUS_CONTACT`), avaliado antes da regra 4: a IA nunca redige rascunho para cliente, nem com o AI Engine de volta após falha. Cliente não volta ao funil: nenhuma transição automática do lead nem da oportunidade.
4. AI Engine indisponível, resposta inválida no schema ou `confidence` abaixo do limiar configurado → `HANDOFF` (motivo `AI_UNAVAILABLE`/`LOW_CONFIDENCE`).
5. `guardrail_flags` não vazio ou `requires_human_review` → `WAIT` com rascunho para revisão humana.
6. Política de canal, janela de horário ou limite de taxa não atendidos → `WAIT`.
7. Caso contrário → `RESPOND`, **somente se** a organização habilitou resposta automática; senão `WAIT` com rascunho.

## Dados do Google Places

- Chave de deduplicação: `(organization_id, place_id)`.
- `place_id` pode ser guardado sem prazo; demais campos têm `expires_at`. A política exata de retenção e exibição está **PENDENTE** de confirmação nos termos vigentes da Google Maps Platform (ADR-04).
- Resultados da Places são exibidos apenas em mapa Google, com atribuição.
