# Plano da fundação técnica — Fareja.AI

> **Status:** plano para revisão (Fase 1.1, 2026-11-18). Nada foi instalado, gerado ou executado. Versões foram **selecionadas a partir de metadados dos registries (npm, PyPI, Docker Hub) consultados em 2026-11-18**, sem instalação; devem ser travadas por lockfile na fundação. Comandos abaixo são **planejados**: só valem depois que os scripts existirem.

Base: [rastreabilidade](rastreabilidade.md), [contratos](../contracts/README.md), [DECISIONS](../DECISIONS.md) (ADR-01 a ADR-06 e ADR-10 aceitos para planejamento).

## 1. Ambiente verificado na máquina de desenvolvimento

| Ferramenta | Encontrado | Observação |
|---|---|---|
| Node.js | 26.13.0 | Linha 26 é LTS ("Lithium"); 26.13.1 publicada em 2026-11-10 |
| pnpm | 11.3.0 | Mesmo do repositório de referência leads-google-automation |
| npm | 11.21.0 | — |
| Python | 3.13.17 | txtai 9.14.0 exige ≥3.11 |
| uv | 0.11.21 | — |
| Docker | cliente 29.9.2, Compose v5.6.1 | **Daemon desligado** em 2026-11-18; nada validado em container |
| Ollama | cliente 0.40.16 | **Servidor desligado**; modelos instalados desconhecidos |

## 2. Versões selecionadas

| Camada | Pacote | Versão alvo | Motivo / compatibilidade |
|---|---|---|---|
| Runtime JS | Node.js | 26 LTS (`node:26-alpine`) | Compatível com Prisma 7.10 (`>=24`), Vitest 5 (`>=26`), ESLint 10 |
| Front | next | 16.4.x | App Router; peer React 19 |
| Front | react / react-dom | 19.3.x | — |
| Front | tailwindcss | 4.3.x | — |
| Front | shadcn (CLI) | 4.23.x | Componentes copiados para `frontend/src/components/ui` |
| Front | @tanstack/react-query | 5.108.x | — |
| Front | @tanstack/react-table | 9.3.x | Major 9: API difere da v8; seguir docs da v9 |
| Front | react-hook-form / zod | 7.92.x / 4.6.x | Resolver `@hookform/resolvers` compatível com Zod 4 a confirmar na instalação |
| Front | motion | 14.14.x | Respeitar `prefers-reduced-motion` |
| Front | @vis.gl/react-google-maps | 1.10.2 (MIT) | Peer React ≥16.8 |
| Front | @googlemaps/markerclusterer | 2.6.2 | Clustering de marcadores |
| Back | @nestjs/core / common / platform-express | 12.5.x | Monólito modular (ADR-01) |
| Back | @nestjs/cli | 12.0.x | — |
| Back | @nestjs/config / @nestjs/swagger | 12.1.x | OpenAPI gerado e comparado com o contrato |
| Back | @nestjs/bullmq + bullmq | 12.0.x + 6.7.x | Peer `bullmq ^6` atendido; ioredis vem do bullmq |
| Dados | prisma / @prisma/client | **7.10.1** | A tag `latest` aponta para 8.0.0-rc.34 (release candidate): **não usar** |
| Qualidade | typescript | **6.0.3** | TS 7.0.2 está fora do peer do typescript-eslint 8.73 (`<6.1.0`) |
| Qualidade | eslint / typescript-eslint | 10.15.x / 8.73.x | Flat config |
| Qualidade | prettier | 3.10.x | — |
| Testes JS | vitest | 5.1.x | Nest com decorators exige transformação SWC (`unplugin-swc` + `@swc/core`); versões a confirmar na instalação |
| Testes E2E | @playwright/test | 1.65.x | Fase posterior |
| IA | Python | 3.13 (`python:3.13-slim`) | Igual ao ambiente local |
| IA | fastapi / uvicorn | 0.163.x / 0.54.x | — |
| IA | pydantic / pydantic-settings | 2.14.x / 2.16.x | Validação dos contratos de IA |
| IA | httpx | 0.28.x | Cliente HTTP |
| IA | litellm | 1.110.x | Ponte txtai/LLM → Ollama |
| IA | txtai | **9.14.0** com extra `pipeline-llm` | 9.15.0 do clone local não está publicada no PyPI |
| IA | pytest / pytest-asyncio | 9.2.x / 1.5.x | — |
| IA | ruff / mypy | 0.17.x / 2.4.x | Lint, formatação e tipos |
| Infra | postgres | `17.12-alpine` | Mesma major do repositório de referência |
| Infra | redis | `8.8-alpine` | Persistência AOF ligada |
| Infra | ollama | host Windows (padrão) ou `ollama/ollama` (perfil opcional) | Tag a fixar quando o perfil for usado |

## 3. Estrutura e configuração por pasta

### 3.1 `frontend/` — Next.js App Router

- `src/app/(auth)/` e `src/app/(app)/{dashboard,prospeccao,leads,crm,campanhas,conversas,ai-studio,configuracoes}`.
- `src/features/<feature>/{components,api,hooks,schemas}`; `src/components/ui/` (shadcn); `src/styles/tokens.css`; `src/lib/{api-client,query-client}`.
- Cliente de API tipado gerado a partir de [`openapi.backend.v1.yaml`](../contracts/openapi.backend.v1.yaml) (gerador a escolher na fundação).
- `tsconfig` com `strict: true`, `noUncheckedIndexedAccess: true`.
- Fontes Sora e Inter por `next/font`; logos existentes em `frontend/public/`.
- Mapa carregado só na rota de prospecção (import dinâmico).

### 3.2 `backend/` — NestJS

- `src/modules/{health,auth,organizations,users,audit,prospecting,leads,compliance,crm,campaigns,conversations,ai-gateway,knowledge,notifications,analytics}`.
- `src/infra/{prisma,redis,queue,google-places}`, `src/common/{errors,logging,idempotency,request-id}`.
- Processo `worker` = mesma imagem com entrypoint de filas BullMQ.
- Prisma: `prisma.config.ts` no backend apontando para `../database/prisma/schema.prisma` e `../database/prisma/migrations` (padrão já usado no repositório de referência).
- Referências portáveis do leads-google-automation (somente leitura): grade/paginação de `ai_engine/src/places.py`, regras de `scoring.py` (sem o descarte por site), fluxo de `backend/src/leads/leads.controller.ts`, logger de `backend/src/common/log`.

### 3.3 `database/`

- `prisma/schema.prisma`, `prisma/migrations/`, `seeds/` (somente dados fictícios), `README.md` com mapa entidade → requisito.
- Entidades canônicas em [rastreabilidade](rastreabilidade.md#entidades-nomes-canônicos); detalhes em [DATABASE](../DATABASE.md).
- Validar `multiSchema` do Prisma 7.10 para os schemas `core`, `prospecting`, `crm`, `messaging`, `ai`; se inviável, prefixo de tabela.

### 3.4 `ai_engine/` — FastAPI + uv

- `pyproject.toml` (uv), `src/fareja_ai/{main.py,api/routers,schemas,services/{classifier,responder,rag,simulator},adapters/{ollama,txtai_index},playbooks}`, `tests/{unit,golden}`.
- Schemas Pydantic gerados ou escritos a partir de [`schemas/`](../contracts/schemas/) com teste de equivalência.
- Spike obrigatório antes de fixar embeddings: (a) `txtai` mínimo + embeddings do Ollama via litellm × (b) instalação CPU com modelo HF pré-baixado. Critérios: recall em playbooks pt-BR, tamanho de imagem, latência.

### 3.5 `docker/`

- `compose.yml` com perfis: `core` (postgres, redis, backend, worker, frontend), `ai` (ai-engine), `ollama` (container opcional).
- Redes: `edge` (frontend, backend; com saída para a Places API) e `internal` (`internal: true`: backend, worker, postgres, redis, ai-engine, ollama). Rede `internal: true` bloqueia saída, então o ai-engine também entra na rede `ai_egress` (bridge comum, sem porta publicada) para alcançar o Ollama do host em `host.docker.internal`; o worker entra em `edge` se executar jobs de Places. Validar quando o daemon estiver ligado.
- Portas publicadas somente em `127.0.0.1`: frontend 3000, backend 3001. Para desenvolvimento com apps no host, postgres 5432 e redis 6379 podem ser publicados em `127.0.0.1` por arquivo `compose.dev.yml`.
- Volumes: `pg_data`, `redis_data`, `txtai_indexes`, `ollama_models`.
- Healthchecks: `pg_isready`, `redis-cli ping`, `GET /v1/health` (backend), `GET /health` (ai-engine), `GET /` (frontend).
- Dockerfiles multi-stage, usuário não root, em `docker/<serviço>/Dockerfile` com contexto na pasta do serviço.
- Ollama no host: `OLLAMA_BASE_URL=http://host.docker.internal:11434`; nenhuma configuração global do Windows é alterada pelo projeto.

## 4. Variáveis de ambiente (três arquivos)

| Arquivo | Usado por | Variáveis |
|---|---|---|
| `.env` (raiz, a partir de `.env.example`) | compose, backend, worker | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` (inicialização do container postgres), `DATABASE_URL`, `REDIS_URL`, `AI_ENGINE_URL`, `AI_INTERNAL_TOKEN`, `GOOGLE_PLACES_API_KEY`, `PROSPECTING_MAX_CALLS_PER_SEARCH`, `PROSPECTING_DAILY_CALL_LIMIT`, `WEB_ORIGIN`, `LOG_LEVEL`, `MESSAGING_PROVIDER` (PENDENTE, ADR-07) |
| `frontend/.env.local` | frontend | `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`, `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID` |
| `ai_engine/.env` | ai-engine | `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, `OLLAMA_EMBED_MODEL` (PENDENTE, spike), `TXTAI_INDEX_PATH`, `AI_INTERNAL_TOKEN` |

Só arquivos `.example` entram no Git. Valores de autenticação de usuário (segredo de sessão etc.) ficam PENDENTES até a escolha do provedor de identidade.

## 5. Comandos planejados

| Objetivo | Comando |
|---|---|
| Subir infraestrutura completa (validado na Fase 1.2) | `docker compose --env-file .env -f docker/compose.yml -f docker/compose.dev.yml --profile core --profile ai up -d --wait` |
| Só Postgres e Redis (apps no host) | `docker compose --env-file .env -f docker/compose.yml -f docker/compose.dev.yml up -d --wait postgres redis` |
| Migrations (banco local) | `pnpm --dir database migrate:deploy` com `DATABASE_URL` apontando para `localhost` |
| Gateway WhatsApp (simulado) | acrescentar `--profile whatsapp` |
| Frontend dev / build / testes | `pnpm --dir frontend dev` · `pnpm --dir frontend build` · `pnpm --dir frontend test` |
| Backend dev / build / testes | `pnpm --dir backend dev` · `pnpm --dir backend build` · `pnpm --dir backend test` · `pnpm --dir backend test:int` |
| Qualidade JS | `pnpm --dir <pasta> lint` · `pnpm --dir <pasta> typecheck` · `pnpm --dir <pasta> format:check` |
| Prisma (pacote `@fareja/database`) | `pnpm --dir database generate` · `pnpm --dir database build` · `pnpm --dir database migrate:dev` (só banco local descartável) · `pnpm --dir database migrate:deploy` · `pnpm --dir database seed` (dados fictícios) · `pnpm --dir database test` |
| AI Engine | `uv --directory ai_engine sync` · `uv --directory ai_engine run uvicorn fareja_ai.main:app --reload --port 8000` · `uv --directory ai_engine run pytest` (sem Ollama) · `uv --directory ai_engine run pytest -m ollama` (ao vivo) · `uv --directory ai_engine run ruff check .` · `uv --directory ai_engine run mypy src` |
| Gateway WhatsApp | `pnpm --dir backend/gateways/whatsapp test` · `test:int` · `build` (modo simulado por padrão) |
| Ollama no host | `ollama serve` e `ollama pull <modelo>` — modelo PENDENTE de avaliação |

## 6. Testes e CI

- **Unit:** Vitest (frontend, backend) e pytest (ai_engine). FSM de `LeadStatus`, motor de `AgentAction`, score e política de contato primeiro.
- **Contrato:** validar respostas contra [`schemas/`](../contracts/schemas/) (Ajv no backend, `jsonschema` no pytest); diff entre OpenAPI gerado pelo Nest e o contrato.
- **Integração:** backend com Postgres e Redis reais em container de serviço da CI; Places API e AI Engine mockados; Ollama nunca chamado na CI.
- **E2E:** Playwright para lead → proposta, opt-out e handoff (fase posterior).
- **CI (GitHub Actions):** jobs por caminho alterado — `frontend` (lint, typecheck, test, build), `backend` (lint, typecheck, test, test:int), `ai_engine` (ruff, mypy, pytest), `contracts` (validação dos JSON Schema e OpenAPI), `docker` (`compose config` e build), `secrets` (gitleaks).

## 7. Decisões pendentes

| Tema | Opções | Recomendação |
|---|---|---|
| Workspace na raiz | (a) sem `package.json` raiz, comandos `--dir`; (b) `pnpm-workspace.yaml` com frontend e backend; (c) Turborepo | Estado na Fase 1.2: (a) — cinco pacotes independentes com lockfile próprio (`frontend`, `backend`, `database`, `backend/gateways/whatsapp` e o projeto uv `ai_engine`); `backend` usa `@fareja/database` via `link:`. Unificar em (b) exige regerar lockfiles e ajustar os quatro Dockerfiles; adiado para não quebrar o que está validado |
| Provedor de identidade | — | Provisório adotado na Fase 1.2: sessão própria (argon2id, cookie httpOnly `fareja_session`, hash HMAC no banco). Definitivo continua pendente; não há rota de cadastro/aceite de convite || Canal de mensagens (ADR-07) | Evolution API/Baileys (não oficial) × WhatsApp Cloud API × só interface | só interface no MVP técnico |
| Termos da Places (ADR-04) | retenção e exibição exatas | confirmar nos termos vigentes antes da migration de `companies` |
| Embeddings | spike (a) × (b) | decidir pelo resultado do spike |
| Modelo Ollama | avaliar em cenários pt-BR | não fixar sem avaliação |
| Gerador do cliente OpenAPI no front | a escolher | decidir na fundação do frontend |
| Duplicata §3.16 do SDD | renomeada para §3.17 Analytics | confirmar |
| Estágios de oportunidade × `LeadStatus` | enum próprio de oportunidade × reutilizar `INTERESTED`/`PROPOSAL`/`WON`/`LOST` | definir antes do módulo `crm`; conversão medida por `LeadStatus` até lá |
| Rotas ainda sem contrato | settings (FR-ADMIN-001), edição de perfil (FR-USER-001), atualizar/remover membro, marcar notificação lida, webhook de entrada (ADR-07), tempo real do inbox, aceite de proposta | acrescentar ao OpenAPI v1 antes do backend implementar |
| Score na etapa de busca | as entradas do score (avaliações, nota, fotos, telefone) só vêm com Place Details | aceitar score provisório na busca ou pedir esses campos já no `searchText` (custo maior) |
| Permissões marcadas "proposta" no SDD §2.2 | ex.: `sales` executa busca paga, `viewer` lê conversas | revisar matriz RBAC |

## 8. Tarefas por agente

Cada agente usa `model: "opus"` (escreve código); revisões de leitura usam `sonnet`. Nenhum agente altera `docs/contracts/` — pedidos de mudança vão ao Tech Lead. Nenhum agente cria commit, roda migration em banco real, chama a Places API ou envia mensagem.

### 8.1 Docker/DevOps
- **Objetivo:** orquestração local reproduzível.
- **Diretórios:** `docker/**`, `.github/**`, `.gitignore`, `.dockerignore`, `.env.example` (raiz), `frontend/.env.example`, `ai_engine/.env.example`.
- **Dependências:** seção 3.5 e 4 deste plano.
- **Contratos:** portas e healthchecks de [`openapi.backend.v1.yaml`](../contracts/openapi.backend.v1.yaml) e [`openapi.ai-engine.v1.yaml`](../contracts/openapi.ai-engine.v1.yaml).
- **Entregáveis:** `compose.yml`, `compose.dev.yml`, Dockerfiles, workflows de CI, `.env.example` documentados.
- **Testes:** `docker compose config` válido; healthchecks verdes; nenhuma porta de postgres/redis/ollama/ai-engine publicada fora de `127.0.0.1`.
- **Aceite:** NFR-006 e NFR-009 verificáveis por comando.
- **Restrições:** não alterar código dos serviços; nenhum segredo real.

### 8.2 Database
- **Objetivo:** schema Prisma inicial.
- **Diretórios:** `database/**`.
- **Dependências:** ADR-02; entidades canônicas; decisão de retenção da Places (para `companies`).
- **Contratos:** enums `LeadStatus`, `ConversationState`, `AgentAction` iguais aos schemas.
- **Entregáveis:** `schema.prisma`, seeds fictícios, README entidade → FR.
- **Testes:** `prisma validate`; migration aplicada só em banco descartável de teste; unicidade `(organization_id, place_id)` e `external_message_id`.
- **Aceite:** toda entidade de negócio com `organization_id`; campos do Google com `expires_at`.
- **Restrições:** nenhuma migration em banco real; nada de `reset` fora de banco descartável.

### 8.3 Backend
- **Objetivo:** núcleo NestJS, incluindo o módulo `prospecting` (ADR-04).
- **Diretórios:** `backend/**`.
- **Dependências:** Database; Docker (Postgres/Redis de teste).
- **Contratos:** `openapi.backend.v1.yaml`, todos os schemas; cliente para `openapi.ai-engine.v1.yaml`.
- **Entregáveis:** módulos da seção 3.2, FSM, motor de decisão, filas, cliente Places com field mask por etapa e teto de custo.
- **Testes:** T-ACCESS-002, T-LEAD-004, T-MSG-003, T-MSG-004, T-PROS-001/002/005, T-COMP-002.
- **Aceite:** `/v1/health` responde; testes críticos verdes; OpenAPI gerado bate com o contrato.
- **Restrições:** nenhuma chamada real ao Google; nenhum envio real de mensagem; não tocar em `database/`.

### 8.4 AI Engine
- **Objetivo:** serviço FastAPI sem estado de negócio.
- **Diretórios:** `ai_engine/**`.
- **Dependências:** spike de embeddings; Ollama do host para avaliação manual (fora da CI).
- **Contratos:** `openapi.ai-engine.v1.yaml`, `AIClassification`, `SuggestedReply`, `AgentAction`.
- **Entregáveis:** rotas do contrato, adaptadores Ollama e txtai, playbooks versionados.
- **Testes:** T-AI-001 a T-AI-005; saída inválida do LLM tratada; índice persistido e recarregado.
- **Aceite:** teste de contrato verde; nenhum endpoint de envio.
- **Restrições:** não acessar banco; não aceitar URL de provedor do cliente.

### 8.5 Frontend
- **Objetivo:** app Next.js com Design System da marca e mapa de prospecção.
- **Diretórios:** `frontend/**` (exceto `public/`, onde os logos existentes não são alterados).
- **Dependências:** contrato OpenAPI (dados mockados até o backend existir).
- **Contratos:** `openapi.backend.v1.yaml`; `LeadCandidate` para o mapa.
- **Entregáveis:** tokens, shell, telas SCR-010, SCR-011, SCR-012, SCR-020, SCR-022, SCR-030, SCR-031 com mocks.
- **Testes:** Vitest de componentes, axe, viewports 320/768/1280, `prefers-reduced-motion`.
- **Aceite:** NFR-001; nenhum hex fora de `tokens.css`; dados da Places só em mapa Google com atribuição.
- **Restrições:** não recriar logotipos; React Bits/Transitions.dev só com justificativa registrada.

### 8.6 Ordem de execução

1. Revisão humana desta Fase 1.1 e das decisões pendentes da seção 7.
2. Em paralelo: Docker/DevOps, Database e Frontend (tokens e shell, sem API).
3. Em paralelo: Backend (inclui prospecção) e AI Engine (inclui spike).
4. Integração ponta a ponta e revisão independente (Sonnet, somente leitura).
