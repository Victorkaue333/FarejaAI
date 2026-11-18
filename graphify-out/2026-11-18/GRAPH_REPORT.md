# Graph Report - FarejaAI  (2026-11-18)

## Corpus Check
- 192 files · ~94,282 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 19 file(s) not represented in the graph (top: (none) 13, .example 3, .toml 1)

## Summary
- 1666 nodes · 3171 edges · 108 communities (98 shown, 10 thin omitted)
- Extraction: 96% EXTRACTED · 4% INFERRED · 0% AMBIGUOUS · INFERRED: 128 edges (avg confidence: 0.9)
- Token cost: 574,865 input · 0 output

## Community Hubs (Navigation)
- Frontend Dashboard e gráficos
- AI Engine rotas API
- Frontend badges de status
- Guias de agentes e READMEs
- Frontend componentes UI base
- Gateway WhatsApp pacote
- Frontend dependências
- AI Engine cliente Ollama
- AI Engine índice RAG txtai
- Gateway WhatsApp eventos
- Frontend rotas das telas
- AI Engine playbooks
- ADRs (decisões)
- Frontend header e botões
- Frontend tema e menu
- Frontend sessão e login
- AI Engine erros ProblemDetails
- AI Engine classificador
- database: package.json
- frontend: package.json
- frontend: tsconfig.json
- ai_engine: test_contract_schemas.py
- docker: compose.yml
- frontend: provisional.ts
- .github: ci.yml
- ai_engine: conftest.py
- backend: tsconfig.json
- docker: compose.yml
- Docs API e contratos
- frontend: components.json
- ai_engine: guardrails.py
- ai_engine: test_api.py
- database: prisma-local.ts
- database: constraints.test.ts
- ai_engine: test_responder.py
- ai_engine: test_index.py
- frontend: sidebar.tsx
- ai_engine: test_golden_mocked.py
- frontend: page.tsx
- .github: ci.yml
- ai_engine: 11-objecao-preco.yaml
- ai_engine: 13-objecao-necessidade.yaml
- ai_engine: test_classifier.py
- database: contracts.test.ts
- docker: compose.yml
- frontend: layout.tsx
- frontend: errors.ts
- ai_engine: 01-metodologia-diagnostico.yaml
- ai_engine: 02-diagnostico-prospeccao.yaml
- ai_engine: 10-objecao-instagram.yaml
- ai_engine: 12-objecao-orcamento-momento.yaml
- ai_engine: 14-objecao-confianca.yaml
- ai_engine: 15-objecao-fornecedor.yaml
- ai_engine: 20-sinais-compra.yaml
- database: tsconfig.json
- frontend: leads.ts
- frontend: env.ts
- ai_engine: 00-politicas-agente.yaml
- docker: compose.yml
- Docs princípios de IA e envio
- raiz: txtai_index.py
- docker: compose.yml
- docker: compose.yml
- Docs arquitetura e design
- Docs resumo de ADRs
- frontend: popover.tsx
- frontend: select.tsx
- .github: ci.yml
- database: package.json
- database: tsconfig.build.json
- docker: compose.dev.yml
- docker: compose.yml
- .github: ci.yml
- .github: ci.yml
- database: package.json
- docker: compose.yml
- docker: compose.yml
- frontend: package.json
- backend: tsconfig.build.json
- docker: compose.yml
- frontend: .prettierrc.json
- .github: ci.yml
- .github: ci.yml
- backend: pnpm-workspace.yaml
- docker: compose.yml
- Docs prospecção Google Places
- Docs dados, RBAC e observabilidade
- frontend: lead-fsm.ts
- .github: ci.yml
- .github: ci.yml
- docker: compose.yml
- .github: ci.yml
- database: pnpm-workspace.yaml
- Docs dedup e opt-out
- Docs prospecção e score
- frontend: package.json
- Docs rastreabilidade
- frontend: eslint.config.mjs
- Docs worker e outbox
- Docs catálogo OpenAPI
- docs: ARCHITECTURE.md
- frontend: pnpm-workspace.yaml
- frontend: postcss.config.mjs
- ai_engine: pyproject.toml

## God Nodes (most connected - your core abstractions)
1. `cn()` - 106 edges
2. `FakeLLM` - 48 edges
3. `react` - 30 edges
4. `KnowledgeIndex` - 25 edges
5. `suggest()` - 20 edges
6. `isMock()` - 20 edges
7. `radix-ui` - 19 edges
8. `classify()` - 18 edges
9. `cls_out()` - 18 edges
10. `lucide-react` - 18 edges

## Surprising Connections (you probably didn't know these)
- `Politica de logs estruturados sem segredos` --semantically_similar_to--> `Guardrails (nunca faca)`  [INFERRED] [semantically similar]
  docker/README.md → CLAUDE.md
- `Comandos planejados (pnpm, uv, docker compose)` --references--> `docker/README.md (orquestracao local)`  [INFERRED]
  README.md → docker/README.md
- `Contrato com o backend (pacote compilado, createPrismaClient)` --shares_data_with--> `docker/README.md (orquestracao local)`  [INFERRED]
  database/README.md → docker/README.md
- `contact_suppressions (supressao sem exclusao, revogavel uma vez)` --implements--> `Regras inegociaveis dos agentes`  [INFERRED]
  database/README.md → AGENTS.md
- `Mapa do repositorio e responsaveis por pasta` --references--> `ai_engine/README.md (stub vazio)`  [INFERRED]
  AGENTS.md → ai_engine/README.md

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Safe messaging guardrails: deterministic orchestration, opt-out, handoff, simulated gateway** — docs_decisions_adr_06, docs_decisions_adr_07, docs_decisions_adr_08, docs_decisions_adr_09 [INFERRED 0.85]
- **Backend foundation: modular monolith, Postgres/Prisma, containers** — docs_decisions_adr_01, docs_decisions_adr_02, docs_decisions_adr_03 [INFERRED 0.85]
- **Pre-send safety controls (contact policy, suppressions, decision engine, handoff)** — docs_spec_spec_driven_development_contact_policy, docs_spec_spec_driven_development_contact_suppressions, docs_spec_spec_driven_development_decision_engine, docs_spec_spec_driven_development_handoff_pipeline [INFERRED 0.85]
- **Prospecting to lead flow (estimate, search, scoring, dedup)** — docs_spec_spec_driven_development_prospecting_module, docs_spec_spec_driven_development_google_places_api, docs_spec_spec_driven_development_lead_scoring, docs_spec_spec_driven_development_global_dedup [INFERRED 0.85]
- **Documentos de instrucao para agentes** — agents, claude, leia_primeiro, readme [INFERRED 0.75]
- **Guardrails de compliance e envio (opt-out, handoff, backend autoridade)** — agents_regras_inegociaveis, claude_guardrails, database_readme_contact_suppressions, readme_handoff_humano [INFERRED 0.85]
- **Stack de runtime local (containers, banco, Ollama)** — docker_readme_topologia, docker_readme_ollama_host, database_readme_multischema, readme_arquitetura [INFERRED 0.75]
- **Backend authority over AI suggestions** — docs_architecture_backend_authority, docs_contracts_readme_ai_suggests_backend_decides, docs_contracts_readme_agent_action_engine, docs_design_ai_as_suggestion [INFERRED 0.85]
- **Requirement traceability across PRD, matrix, API, database** — docs_prd, docs_spec_rastreabilidade_requirements_matrix, docs_api, docs_database, docs_reports_fase_1_1_estrutura [INFERRED 0.85]
- **Container isolation and secrets handling** — docs_deploy_docker_networks, docs_environment_ai_internal_token, docs_environment_google_keys_split, docs_deploy_ci_pipeline [INFERRED 0.75]

## Communities (108 total, 10 thin omitted)

### Community 0 - "Frontend Dashboard e gráficos"
Cohesion: 0.08
Nodes (43): metadata, Page(), FunnelChart(), stageTones, LineChart(), LinePoint, LineSeries, PAD (+35 more)

### Community 1 - "AI Engine rotas API"
Cohesion: 0.11
Nodes (32): has_model(), _check(), classify(), health(), knowledge_index(), knowledge_search(), providers_check(), simulations_run() (+24 more)

### Community 2 - "Frontend badges de status"
Cohesion: 0.06
Nodes (43): ConversationStateBadge(), conversationStyle, ExclusionReasonBadge(), exclusionStyle, LeadStatusBadge(), leadStatusStyle, Pill(), Tone (+35 more)

### Community 3 - "Guias de agentes e READMEs"
Cohesion: 0.07
Nodes (39): AGENTS.md (entrada operacional para agentes), Armadilhas do ambiente (Windows, Docker, Ollama, Prisma), Mapa do repositorio e responsaveis por pasta, ai_engine/README.md (stub vazio), CLAUDE.md (instrucoes para agentes de programacao), Distribuicao de modelos para delegacao, Fluxo de feature nova (teste primeiro, rastreabilidade), Regra obrigatoria: consultar grafo Graphify antes de agir (+31 more)

### Community 4 - "Frontend componentes UI base"
Cohesion: 0.10
Nodes (33): Avatar(), AvatarBadge(), AvatarFallback(), AvatarGroup(), AvatarGroupCount(), AvatarImage(), Badge(), badgeVariants (+25 more)

### Community 5 - "Gateway WhatsApp pacote"
Cohesion: 0.06
Nodes (41): dependencies, baileys@6.7.24, bullmq@6.7.7, ioredis@5.11.1, pino@9.14.0, zod@4.6.7, description, devDependencies (+33 more)

### Community 6 - "Frontend dependências"
Cohesion: 0.07
Nodes (42): devDependencies, eslint@10.14.0, jsdom@31.0.1, prettier@3.10.1, prettier-plugin-tailwindcss@0.8.1, tailwindcss@4.3.5, @tailwindcss/postcss@4.3.5, @testing-library/dom@^10.4.2 (+34 more)

### Community 7 - "AI Engine cliente Ollama"
Cohesion: 0.09
Nodes (11): InvalidModelOutput, LLM, OllamaClient, OllamaUnavailable, Engine, engine(), require_token(), Settings (+3 more)

### Community 8 - "AI Engine índice RAG txtai"
Cohesion: 0.10
Nodes (16): ModelUnavailable, Chunk, chunk_text(), Hit, KnowledgeIndex, AIEngineError, unavailable(), Playbook (+8 more)

### Community 9 - "Gateway WhatsApp eventos"
Cohesion: 0.06
Nodes (27): AuthenticationFailedEvent, AuthenticationFailedPayload, ConnectionUpdatedEvent, ConnectionUpdatedPayload, DisconnectReason, EVENT_SCHEMA_VERSION, GatewayEvent, GatewayEventType (+19 more)

### Community 10 - "Frontend rotas das telas"
Cohesion: 0.10
Nodes (19): nextConfig, next@16.4.6, metadata, Page(), metadata, Page(), metadata, Page() (+11 more)

### Community 11 - "AI Engine playbooks"
Cohesion: 0.10
Nodes (11): Example, load_set(), Triggers, AgentAction, Collection, GuardrailFlag, Intent, ObjectionType (+3 more)

### Community 12 - "ADRs (decisões)"
Cohesion: 0.09
Nodes (16): DECISIONS.md (Fareja.AI ADR registry), ADR-13 to ADR-80 PENDENTE reserved placeholders, AI Engine (FastAPI, Ollama, txtai, litellm), Contact permissions and permanent suppression (opt-out), Semantic design tokens (tokens.css, Sora/Inter), Docker Compose topology (profiles core/ai/ollama, networks), HumanHandoff state (HUMAN_PENDING/HUMAN_ACTIVE), Idempotency-Key, outbox domain_events, X-Request-ID (+8 more)

### Community 13 - "Frontend header e botões"
Cohesion: 0.14
Nodes (22): MobileNav(), roleLabel, SearchPlaceholder(), Button(), buttonVariants, Dialog(), DialogContent(), DialogDescription() (+14 more)

### Community 14 - "Frontend tema e menu"
Cohesion: 0.13
Nodes (24): UserMenu(), applyTheme(), listeners, options, readPreference(), setThemePreference(), subscribe(), THEME_STORAGE_KEY (+16 more)

### Community 15 - "Frontend sessão e login"
Cohesion: 0.17
Nodes (22): getSession(), login(), logout(), sessionKey, useSession(), mockSession, listLeads(), listOpportunities() (+14 more)

### Community 16 - "AI Engine erros ProblemDetails"
Cohesion: 0.11
Nodes (8): install_handlers(), _engine(), _http(), _validation(), problem(), configure_logging(), JsonFormatter, request_id_middleware()

### Community 17 - "AI Engine classificador"
Cohesion: 0.13
Nodes (15): CommercialContext, LeadStatus, Signals, action_for(), classify(), _enum(), _hit(), lexical_signals() (+7 more)

### Community 18 - "database: package.json"
Cohesion: 0.10
Nodes (22): description, devDependencies, tsx@4.23.15, @types/node@26.6.6, typescript@6.0.3, vitest@5.1.0, engines, node (+14 more)

### Community 19 - "frontend: package.json"
Cohesion: 0.09
Nodes (23): dependencies, class-variance-authority@0.7.1, clsx@2.1.1, @googlemaps/markerclusterer@2.6.2, @hookform/resolvers@7.0.6, lucide-react@1.73.0, radix-ui@1.8.1, react@19.3.1 (+15 more)

### Community 20 - "frontend: tsconfig.json"
Cohesion: 0.10
Nodes (20): compilerOptions, allowJs, esModuleInterop, incremental, isolatedModules, jsx, lib, module (+12 more)

### Community 21 - "ai_engine: test_contract_schemas.py"
Cohesion: 0.16
Nodes (8): message(), _enum(), _registry(), test_enums_match_contract(), test_errors_are_problem_details(), test_handoff_reply_conforms(), test_outputs_conform(), validate()

### Community 22 - "docker: compose.yml"
Cohesion: 0.17
Nodes (20): environment, environment, AI_ENGINE_URL, AI_INTERNAL_TOKEN, DATABASE_URL, GOOGLE_PLACES_API_KEY, LOG_LEVEL, MESSAGING_PROVIDER (+12 more)

### Community 23 - "frontend: provisional.ts"
Cohesion: 0.15
Nodes (16): mockNotifications, AIClassification, HumanHandoff, LeadStatus, SuggestedReply, AppNotification, Conversation, ConversationInsight (+8 more)

### Community 24 - ".github: ci.yml"
Cohesion: 0.15
Nodes (20): steps, steps, steps, steps, steps, secrets, runs-on, steps (+12 more)

### Community 25 - "ai_engine: conftest.py"
Cohesion: 0.14
Nodes (4): client(), fake_embed(), index_path(), llm()

### Community 26 - "backend: tsconfig.json"
Cohesion: 0.11
Nodes (18): compilerOptions, esModuleInterop, exactOptionalPropertyTypes, forceConsistentCasingInFileNames, isolatedModules, lib, module, moduleResolution (+10 more)

### Community 27 - "docker: compose.yml"
Cohesion: 0.11
Nodes (17): internal, name, networks, ai_egress, edge, internal, services, volumes (+9 more)

### Community 28 - "Docs API e contratos"
Cohesion: 0.18
Nodes (16): API.md (Fareja.AI API catalog), ProblemDetails error format (RFC 9457), contracts/README.md (types and state machines), ConversationState state machine, LeadStatus state machine, DATABASE.md, Rollback with expand/contract migrations, StatusBadge for LeadStatus/ConversationState (+8 more)

### Community 29 - "frontend: components.json"
Cohesion: 0.11
Nodes (17): aliases, components, hooks, lib, ui, utils, iconLibrary, rsc (+9 more)

### Community 30 - "ai_engine: guardrails.py"
Cohesion: 0.19
Nodes (8): _canon(), check(), numbers_in(), _sentences(), _unsupported(), test_deadline_allowed_when_in_authorized_knowledge(), test_flags(), test_portfolio_claim_needs_org_citation()

### Community 31 - "ai_engine: test_api.py"
Cohesion: 0.23
Nodes (11): FakeLLM, test_classify_ok(), test_health_degraded_when_model_missing(), test_health_degraded_when_ollama_down(), test_health_is_public_and_ok(), test_not_found_is_problem(), test_ollama_down_classify_503(), test_providers_check() (+3 more)

### Community 32 - "database: prisma-local.ts"
Cohesion: 0.17
Nodes (11): dotenv@18.0.10, LOOPBACK, requireLocalTestUrl(), cli, result, url, ProvidedContext, setup() (+3 more)

### Community 33 - "database: constraints.test.ts"
Cohesion: 0.19
Nodes (6): seed(), SEED_IDS, createPrismaClient(), newCompany(), newConversation(), newLead()

### Community 34 - "ai_engine: test_responder.py"
Cohesion: 0.41
Nodes (13): draft_out(), _classification(), _suggest(), test_invented_price_is_flagged_and_downgraded(), test_never_promotes_backend_or_classifier_action(), test_off_topic_and_low_confidence_flags(), test_ollama_down_suggest_503(), test_other_org_knowledge_never_retrieved() (+5 more)

### Community 35 - "ai_engine: test_index.py"
Cohesion: 0.40
Nodes (11): make_settings(), _doc(), _index(), _search(), test_embed_model_change_marks_index_error(), test_index_save_and_reload(), test_new_version_replaces_old_chunks(), test_ollama_down_during_index_is_503_and_index_intact() (+3 more)

### Community 36 - "frontend: sidebar.tsx"
Cohesion: 0.24
Nodes (11): AppLayout(), AppShell(), Header(), NAV_ITEMS, NavItem, isActive(), NavList(), Sidebar() (+3 more)

### Community 37 - "ai_engine: test_golden_mocked.py"
Cohesion: 0.24
Nodes (9): current_message(), _scenario_for(), present(), test_scenario_rubric(), test_simulation_endpoint_runs_fixture(), test_simulation_ollama_down_is_503(), test_simulation_reports_failure_instead_of_hiding_it(), _wire() (+1 more)

### Community 38 - "frontend: page.tsx"
Cohesion: 0.27
Nodes (8): metadata, Page(), DataSourceBadge(), Input(), Label(), LoginPage(), lucide-react, react

### Community 39 - ".github: ci.yml"
Cohesion: 0.13
Nodes (14): concurrency, cancel-in-progress, group, env, NODE_VERSION, PNPM_VERSION, UV_VERSION, name (+6 more)

### Community 40 - "ai_engine: 11-objecao-preco.yaml"
Cohesion: 0.14
Nodes (13): collection, context, evaluation, examples, contato, resposta, id, objectives (+5 more)

### Community 41 - "ai_engine: 13-objecao-necessidade.yaml"
Cohesion: 0.14
Nodes (13): collection, context, evaluation, examples, contato, resposta, id, objectives (+5 more)

### Community 42 - "ai_engine: test_classifier.py"
Cohesion: 0.41
Nodes (11): cls_out(), _classify(), test_context_and_untrusted_blocks_in_prompt(), test_invalid_output_retries_once_then_succeeds(), test_invalid_output_twice_is_explicit_503(), test_lexical_net_forces_stop_when_model_misses_opt_out(), test_lexical_net_never_clears_model_signal(), test_low_confidence_recommends_wait() (+3 more)

### Community 44 - "docker: compose.yml"
Cohesion: 0.15
Nodes (14): cap_drop, depends_on, image, networks, ports, profiles, restart, security_opt (+6 more)

### Community 45 - "frontend: layout.tsx"
Cohesion: 0.18
Nodes (11): motion@14.14.0, @tanstack/react-query@5.107.1, inter, metadata, RootLayout(), sora, viewport, Providers() (+3 more)

### Community 46 - "frontend: errors.ts"
Cohesion: 0.31
Nodes (7): Method, newId(), RequestOptions, ProblemDetails, ApiError, mockProblem(), routeNotInContract()

### Community 47 - "ai_engine: 01-metodologia-diagnostico.yaml"
Cohesion: 0.15
Nodes (12): collection, context, evaluation, examples, contato, resposta, id, objectives (+4 more)

### Community 48 - "ai_engine: 02-diagnostico-prospeccao.yaml"
Cohesion: 0.15
Nodes (12): collection, context, evaluation, examples, contato, resposta, id, objectives (+4 more)

### Community 49 - "ai_engine: 10-objecao-instagram.yaml"
Cohesion: 0.15
Nodes (12): collection, context, evaluation, examples, contato, resposta, id, objectives (+4 more)

### Community 50 - "ai_engine: 12-objecao-orcamento-momento.yaml"
Cohesion: 0.15
Nodes (12): collection, context, evaluation, examples, contato, resposta, id, objectives (+4 more)

### Community 51 - "ai_engine: 14-objecao-confianca.yaml"
Cohesion: 0.15
Nodes (12): collection, context, evaluation, examples, contato, resposta, id, objectives (+4 more)

### Community 52 - "ai_engine: 15-objecao-fornecedor.yaml"
Cohesion: 0.15
Nodes (12): collection, context, evaluation, examples, contato, resposta, id, objectives (+4 more)

### Community 53 - "ai_engine: 20-sinais-compra.yaml"
Cohesion: 0.15
Nodes (12): collection, context, evaluation, examples, contato, resposta, id, objectives (+4 more)

### Community 54 - "database: tsconfig.json"
Cohesion: 0.15
Nodes (12): compilerOptions, esModuleInterop, forceConsistentCasingInFileNames, lib, module, moduleResolution, noEmit, skipLibCheck (+4 more)

### Community 55 - "frontend: leads.ts"
Cohesion: 0.26
Nodes (12): activity(), conversationId(), hoursAgo(), leadId(), mockLeads, mockOpportunities, opportunityId(), owners (+4 more)

### Community 56 - "frontend: env.ts"
Cohesion: 0.21
Nodes (9): mockActivities, mockSummary, AnalyticsSummary, RecentActivity, API_URL, DATA_SOURCE, DataSource, GOOGLE_MAPS_API_KEY (+1 more)

### Community 57 - "ai_engine: 00-politicas-agente.yaml"
Cohesion: 0.17
Nodes (11): collection, context, evaluation, examples, contato, resposta, id, objectives (+3 more)

### Community 58 - "docker: compose.yml"
Cohesion: 0.27
Nodes (12): logging, logging, logging, driver, options, logging, max-file, max-size (+4 more)

### Community 59 - "Docs princípios de IA e envio"
Cohesion: 0.17
Nodes (8): AI Engine (FastAPI + Ollama + txtai), AgentAction decision engine (7 ordered rules), core.contact_suppressions (immutable opt-out), Docker networks edge/internal/ai_egress, AI_INTERNAL_TOKEN runbook, Ollama and txtai connection, Per-agent foundation tasks (Docker, Database, Backend, AI Engine, Frontend), FR-LEAD-005 global company deduplication

### Community 61 - "docker: compose.yml"
Cohesion: 0.53
Nodes (11): healthcheck, healthcheck, healthcheck, interval, retries, start_period, test, timeout (+3 more)

### Community 62 - "docker: compose.yml"
Cohesion: 0.18
Nodes (11): condition, backend, cap_drop, depends_on, image, networks, ports, profiles (+3 more)

### Community 63 - "Docs arquitetura e design"
Cohesion: 0.20
Nodes (8): DEPLOY.md (Docker Compose runbook), Planned GitHub Actions CI pipeline, DESIGN.md (visual direction), Brand palette (turquoise, petroleum, gold, orange, cream, carbon blue), Known contrast divergences and pending colors, plano-fundacao.md, Selected stack versions (Node 26, Next 16, Nest 12, Prisma 7.10.1, txtai 9.14), Agent work division (Docker, Database, Backend, AI Engine, Frontend)

### Community 64 - "Docs resumo de ADRs"
Cohesion: 0.20
Nodes (9): ADR-01..12 summary, AI Engine (FastAPI + Ollama + txtai), High-level architecture (frontend, backend+worker, AI Engine, Postgres, Redis), ConversationState machine (AI_ACTIVE, HUMAN_PENDING, HUMAN_ACTIVE, AUTOMATION_PAUSED, CLOSED), Backend decision engine (7 ordered rules), Human handoff atomic pipeline, MessagingGateway port (simulated adapter, ADR-07 pending), Post-cycle roadmap (Fase 0 to 6) (+1 more)

### Community 65 - "frontend: popover.tsx"
Cohesion: 0.31
Nodes (8): NotificationsButton(), Popover(), PopoverContent(), PopoverDescription(), PopoverHeader(), PopoverTitle(), PopoverTrigger(), formatRelative()

### Community 66 - "frontend: select.tsx"
Cohesion: 0.22
Nodes (7): SelectContent(), SelectItem(), SelectLabel(), SelectScrollDownButton(), SelectScrollUpButton(), SelectSeparator(), SelectTrigger()

### Community 67 - ".github: ci.yml"
Cohesion: 0.18
Nodes (11): runs-on, if, needs, runs-on, if, needs, runs-on, jobs (+3 more)

### Community 68 - "database: package.json"
Cohesion: 0.20
Nodes (10): dependencies, pg@8.23.1, prisma@7.10.1, @prisma/adapter-pg@7.10.1, @prisma/client@7.10.1, @types/pg@8.23.1, pg, @prisma/adapter-pg (+2 more)

### Community 69 - "database: tsconfig.build.json"
Cohesion: 0.20
Nodes (9): compilerOptions, declaration, noEmit, outDir, rootDir, sourceMap, extends, include (+1 more)

### Community 70 - "docker: compose.dev.yml"
Cohesion: 0.20
Nodes (9): networks, dev_ports, networks, ports, networks, ports, services, postgres (+1 more)

### Community 71 - "docker: compose.yml"
Cohesion: 0.20
Nodes (10): POSTGRES_DB, POSTGRES_PASSWORD, POSTGRES_USER, environment, image, networks, profiles, restart (+2 more)

### Community 72 - ".github: ci.yml"
Cohesion: 0.20
Nodes (10): defaults, defaults, run, defaults, if, needs, runs-on, steps (+2 more)

### Community 73 - ".github: ci.yml"
Cohesion: 0.20
Nodes (10): if, needs, runs-on, services, steps, backend, image, options (+2 more)

### Community 74 - "database: package.json"
Cohesion: 0.22
Nodes (9): scripts, build, generate, migrate:deploy, migrate:dev, seed, test, typecheck (+1 more)

### Community 75 - "docker: compose.yml"
Cohesion: 0.28
Nodes (9): build, NEXT_PUBLIC_API_URL, NEXT_PUBLIC_GOOGLE_MAPS_API_KEY, NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID, build, args, context, dockerfile (+1 more)

### Community 76 - "docker: compose.yml"
Cohesion: 0.22
Nodes (9): cap_drop, extra_hosts, image, networks, profiles, restart, security_opt, volumes (+1 more)

### Community 77 - "frontend: package.json"
Cohesion: 0.22
Nodes (9): scripts, build, dev, format, format:check, lint, start, test (+1 more)

### Community 78 - "backend: tsconfig.build.json"
Cohesion: 0.25
Nodes (7): compilerOptions, declaration, noEmit, sourceMap, extends, include, ./tsconfig.json

### Community 79 - "docker: compose.yml"
Cohesion: 0.25
Nodes (8): worker, cap_drop, command, image, networks, profiles, restart, security_opt

### Community 80 - "frontend: .prettierrc.json"
Cohesion: 0.25
Nodes (7): plugins, printWidth, semi, singleQuote, tailwindFunctions, tailwindStylesheet, trailingComma

### Community 81 - ".github: ci.yml"
Cohesion: 0.25
Nodes (8): env, AI_ENGINE_URL, GOOGLE_PLACES_API_KEY, LOG_LEVEL, MESSAGING_PROVIDER, REDIS_URL, SESSION_SECRET, WEB_ORIGIN

### Community 82 - ".github: ci.yml"
Cohesion: 0.25
Nodes (8): POSTGRES_DB, POSTGRES_PASSWORD, POSTGRES_USER, env, image, options, ports, postgres

### Community 83 - "backend: pnpm-workspace.yaml"
Cohesion: 0.29
Nodes (6): allowBuilds, baileys, msgpackr-extract, protobufjs, overrides, libsignal

### Community 84 - "docker: compose.yml"
Cohesion: 0.29
Nodes (7): command, image, networks, profiles, restart, volumes, redis

### Community 85 - "Docs prospecção Google Places"
Cohesion: 0.29
Nodes (6): Prospecting flow: estimate, search, candidates, details, import, Google Places API (New) integration with field masks, Prospecting map (Google Maps with attribution), ENVIRONMENT.md (env variables), Prospecting call caps (per search and daily), MVP flow: search to lead to consent to conversation to handoff to proposal

### Community 86 - "Docs dados, RBAC e observabilidade"
Cohesion: 0.29
Nodes (7): core.audit_log sensitive action audit, Data model schemas (core, prospecting, crm, messaging, ai, studio), Observability (X-Request-ID, JSON logs, health), Organization isolation (organization_id filter), Outbox and idempotency (core.domain_events, Idempotency-Key), RBAC permission matrix (owner/admin/sales/viewer), Verification plan (test pyramid, DoD, gates)

### Community 87 - "frontend: lead-fsm.ts"
Cohesion: 0.33
Nodes (5): allowedUserTargets(), SYSTEM_ONLY, TERMINAL, TransitionCheck, USER_NEXT

### Community 88 - ".github: ci.yml"
Cohesion: 0.29
Nodes (7): env, if, needs, runs-on, AI_INTERNAL_TOKEN, OLLAMA_BASE_URL, ai_engine

### Community 89 - ".github: ci.yml"
Cohesion: 0.29
Nodes (7): outputs, ai_engine, backend, contracts, database, docker, frontend

### Community 90 - "docker: compose.yml"
Cohesion: 0.33
Nodes (6): image, networks, profiles, restart, volumes, ollama

### Community 91 - ".github: ci.yml"
Cohesion: 0.33
Nodes (6): env, if, needs, runs-on, DATABASE_URL, database

### Community 92 - "database: pnpm-workspace.yaml"
Cohesion: 0.40
Nodes (4): allowBuilds, esbuild, prisma, @prisma/engines

### Community 93 - "Docs dedup e opt-out"
Cohesion: 0.50
Nodes (4): Authorized contact policy (pre-send checks), core.contact_suppressions permanent opt-out, Global lead deduplication (FR-LEAD-005), LeadStatus finite state machine

### Community 94 - "Docs prospecção e score"
Cohesion: 0.50
Nodes (4): Google Places API (New), Lead score-v1 explainable scoring rules, leads-google-automation reference repo, Prospecting module (Places API New, estimate then search job)

### Community 95 - "frontend: package.json"
Cohesion: 0.40
Nodes (4): @testing-library/jest-dom@7.0.1, @testing-library/react@16.3.3, @testing-library/jest-dom, @testing-library/react

### Community 96 - "Docs rastreabilidade"
Cohesion: 0.50
Nodes (4): RBAC owner/admin/sales/viewer, Legacy requirement ID mapping, FR/NFR requirement IDs matrix, Screens SCR-001 to SCR-071

### Community 97 - "frontend: eslint.config.mjs"
Cohesion: 0.50
Nodes (3): config, eslint-config-next@16.4.6, eslint-config-next

### Community 98 - "Docs worker e outbox"
Cohesion: 0.67
Nodes (3): Worker (BullMQ jobs), core.domain_events outbox, Logical schemas core/prospecting/crm/messaging/ai/studio

### Community 99 - "Docs catálogo OpenAPI"
Cohesion: 0.67
Nodes (3): openapi.ai-engine.v1.yaml, openapi.backend.v1.yaml, Endpoint catalog (/v1 REST, OpenAPI)

## Knowledge Gaps
- **51 isolated node(s):** `fareja-ai-engine`, `./tsconfig.json`, `./tsconfig.json`, `ADR-13 to ADR-80 PENDENTE reserved placeholders`, `WhatsApp gateway with MessagingProvider (Baileys, simulated mode)` (+46 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 687 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **10 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `cn()` connect `Frontend componentes UI base` to `Frontend Dashboard e gráficos`, `frontend: popover.tsx`, `Frontend badges de status`, `frontend: select.tsx`, `frontend: sidebar.tsx`, `frontend: page.tsx`, `Frontend header e botões`, `Frontend tema e menu`?**
  _High betweenness centrality (0.020) - this node is a cross-community bridge._
- **Are the 35 inferred relationships involving `FakeLLM` (e.g. with `OllamaUnavailable` and `test_scenario_rubric()`) actually correct?**
  _`FakeLLM` has 35 INFERRED edges - model-reasoned connections that need verification._
- **What connects `fareja-ai-engine`, `./tsconfig.json`, `./tsconfig.json` to the rest of the system?**
  _51 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Frontend Dashboard e gráficos` be split into smaller, more focused modules?**
  _Cohesion score 0.07542087542087542 - nodes in this community are weakly interconnected._
- **Why does `pg` connect `database: package.json` to `database: prisma-local.ts`, `database: constraints.test.ts`, `database: package.json`?**
  _High betweenness centrality (0.017) - this node is a cross-community bridge._
- **Are the 8 inferred relationships involving `KnowledgeIndex` (e.g. with `Engine` and `ensure_playbooks()`) actually correct?**
  _`KnowledgeIndex` has 8 INFERRED edges - model-reasoned connections that need verification._
- **Should `AI Engine rotas API` be split into smaller, more focused modules?**
  _Cohesion score 0.1099290780141844 - nodes in this community are weakly interconnected._