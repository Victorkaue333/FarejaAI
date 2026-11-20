# Fareja.AI — Prospecção B2B, CRM e IA comercial local

<p align="center">
  <img src="frontend/public/fareja-logo-horizontal-dark.webp" alt="Fareja.AI" width="360">
</p>

![Next.js](https://img.shields.io/badge/Next.js-16.4-black?style=flat&logo=next.js)
![React](https://img.shields.io/badge/React-19.3-61DAFB?style=flat&logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-6.0%20strict-3178C6?style=flat&logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-4.3-06B6D4?style=flat&logo=tailwind-css&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-12%20modular-E0234E?style=flat&logo=nestjs)
![Python](https://img.shields.io/badge/Python-3.13%20%C2%B7%20FastAPI-3776AB?style=flat&logo=python&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17%20%2B%20Prisma%207.10-4169E1?style=flat&logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-8%20%C2%B7%20BullMQ-DC382D?style=flat&logo=redis&logoColor=white)
![Ollama](https://img.shields.io/badge/IA-Ollama%20local%20%2B%20txtai-000000?style=flat&logo=ollama&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?style=flat&logo=docker&logoColor=white)
![Status](https://img.shields.io/badge/status-em%20desenvolvimento-orange?style=flat)
![License](https://img.shields.io/badge/license-a%20definir-lightgrey?style=flat)

> Plataforma B2B para encontrar empresas locais, qualificar leads, conduzir o funil comercial e conversar com apoio de **IA 100% local** — sempre com **handoff para um humano**.

> **Estado em 2026-11-18 (Fase 1.2):** fundação executável e MVP navegável rodando localmente em Docker, com dados fictícios. Busca real na Google, WhatsApp real e campanhas ainda não estão ativos. Relatório completo: [`docs/reports/fase-1.2-fundacao.md`](docs/reports/fase-1.2-fundacao.md).

> Versão anterior arquivada em [docs/archive/pre-fase-1.1/README.md](docs/archive/pre-fase-1.1/README.md).

---

## 🧭 Visão geral:

O "porquê" do produto está em [`PROJECT_CONTEXT.md`](PROJECT_CONTEXT.md) e os requisitos em [`docs/PRD.md`](docs/PRD.md) (46 requisitos, IDs em [`docs/spec/rastreabilidade.md`](docs/spec/rastreabilidade.md)). O que **de fato** entrou em cada fase está no [`CHANGELOG`](docs/CHANGELOG.md).

| Módulo | O que faz | Status |
| --- | --- | --- |
| **Prospecção** | Busca por segmento, cidade e raio (Google Places API New), estimativa de custo antes de buscar, mapa, score explicável e **deduplicação global** | ✅ Funcional com Places **simulada** |
| **CRM** | Leads, funil kanban/tabela, oportunidades, atividades e propostas com valores humanos | ✅ Funcional |
| **Conversas** | Inbox, chat, sugestão da IA, assumir atendimento, pausar automação | ✅ Funcional em canal **simulado** |
| **Agente IA** | Classificação de intenção/objeções, RAG com playbooks, simulações | ✅ Funcional com Ollama local |
| **Studio** | Biblioteca de templates e associação do negócio ganho ao projeto do cliente | 🟡 Associação pronta; editor Pós-MVP |
| **Campanhas** | Rascunhos por IA com aprovação humana e agenda | 🔜 Próximo incremento |
| **WhatsApp** | Gateway Baileys independente | 🟡 Pronto, **só modo simulado** |

**Jornada do MVP:** prospecção → empresas novas (as já trabalhadas são filtradas) → lead no CRM → conversa → sugestão da IA → pedido de humano/compra → vendedor assume → proposta → ganho → projeto no Studio.
**Inegociáveis:** 🧑‍💼 a IA **sugere**, o backend **decide** e nunca envia sozinha · 🚫 opt-out permanente (bloqueio no banco por trigger) · 🔒 IA só local (sem OpenAI, Gemini ou outro LLM em nuvem).

---

## ✅ Pré-requisitos:

Instale antes de qualquer coisa (versões verificadas na máquina de desenvolvimento em 2026-11-18):

| Ferramenta | Versão | Para quê | Verificar |
| --- | --- | --- | --- |
| 🟢 **Node.js** | **26** (LTS; `engines` do frontend exige ≥ 26) | Frontend, backend, banco e gateway | `node -v` |
| 📦 **pnpm** | **11.3.0** (`packageManager` do frontend) | Gerenciador dos pacotes JS (não use npm/yarn) | `pnpm -v` |
| 🐍 **Python** | **3.13** (aceita 3.12–3.13) | AI Engine | `python --version` |
| ⚡ **uv** | **0.11** | Ambiente e dependências do AI Engine | `uv --version` |
| 🐳 **Docker Desktop** | atual, Compose v2+ | Postgres, Redis e os serviços em container | `docker compose version` |
| 🦙 **Ollama** | **0.40** no host (Windows) | IA local: `qwen3:8b` + `bge-m3` | `ollama list` |
| 🔧 **Git** | atual | Versionamento | `git --version` |

```bash
# pnpm 11.3.0 — o Node 26 não traz corepack, então instale pelo npm
npm install -g pnpm@11.3.0

# modelos usados pela IA (só se ainda não estiverem no `ollama list`; ~6 GB no total)
ollama pull qwen3:8b
ollama pull bge-m3
```

---

## 🏗️ Arquitetura:

Detalhes em [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) e decisões em [`docs/DECISIONS.md`](docs/DECISIONS.md) (ADR-01 a ADR-07 e ADR-10 aceitos para planejamento). O resumo:

```text
Navegador ── http://localhost:3100 ──▶ Frontend · Next.js 16 (App Router)
                │ REST /v1/* + cookie de sessão (fareja_session)
                ▼
          Backend · NestJS 12 (monólito modular, :3101)  ◀── único com autoridade sobre funil e envio
           ├─ módulo prospecting ──▶ Google Places API (New)  [simulada sem chave]
           ├─ Prisma ──▶ PostgreSQL 17 (schemas core · prospecting · crm · messaging · ai · studio)
           ├─ BullMQ ──▶ Redis 8 ◀── Worker (mesma imagem, dist/worker.js)
           ├─ HTTP interno + token ──▶ AI Engine · FastAPI (:8000, sem porta publicada)
           │                               └─ Ollama no host (qwen3:8b + bge-m3) · índice txtai
           └─ HTTP interno + autorização assinada ──▶ Gateway WhatsApp · Baileys (modo simulado)
```

### Diagramas:

**Quem fala com quem:**

```mermaid
flowchart TD
    U(["Usuário"]) -->|"HTTP :3100"| Web["Frontend · Next.js 16"]
    Web -->|"REST /v1/* + cookie de sessão"| API["Backend · NestJS 12<br/>monólito modular"]
    API -->|"Prisma"| DB[("PostgreSQL 17<br/>6 schemas")]
    API <-->|"filas · idempotência · rate limit"| Redis[("Redis 8 · BullMQ")]
    Worker["Worker · BullMQ"] <--> Redis
    Worker --> DB
    API -->|"Bearer AI_INTERNAL_TOKEN<br/>rede interna"| AI["AI Engine · FastAPI"]
    AI -->|"host.docker.internal:11434"| Ollama["Ollama no host<br/>qwen3:8b · bge-m3"]
    AI --> Txtai[("Índice txtai<br/>volume")]
    Worker -->|"field mask por etapa"| Places["Google Places API (New)<br/>simulada sem chave"]
    API -->|"envio assinado + verificação"| GW["Gateway WhatsApp<br/>Baileys · simulado"]
    GW -->|"eventos whatsapp-events"| Redis
```

**Mensagem recebida → sugestão da IA → handoff:**

```mermaid
sequenceDiagram
    participant C as Cliente (canal simulado)
    participant B as Backend
    participant A as AI Engine
    participant O as Ollama local
    participant V as Vendedor
    C->>B: mensagem ("quero contratar")
    B->>B: política: opt-out? estado da conversa?
    B->>A: POST /v1/classify (contexto mínimo)
    A->>O: modelo local (JSON validado)
    A-->>B: AIClassification (sugestão)
    B->>B: motor de decisão (regras 1–7)
    B->>B: HANDOFF atômico → HUMAN_PENDING
    B-->>V: notificação
    V->>B: assumir conversa (HUMAN_ACTIVE)
    Note over B,A: a partir daqui a IA não libera envio automático
```

---

## Stack do Projeto:

Versões **efetivamente instaladas** na Fase 1.2 (listas completas nos READMEs de cada pacote e em [`docs/spec/plano-fundacao.md`](docs/spec/plano-fundacao.md)):

- 🎨 **Front (`frontend/`):** Next.js 16.4 (App Router) · React 19.3 · TypeScript 6.0 estrito · Tailwind 4.3 + tokens da marca · shadcn/ui (Radix) · TanStack Query 5 e Table 9 · React Hook Form + Zod 4 · Motion · lucide-react · `@vis.gl/react-google-maps` · gráficos em SVG próprio
- ⚙️ **Back (`backend/`):** NestJS 12.5 (monólito modular) · Zod (validação e env) · argon2id (`@node-rs/argon2`) · BullMQ 6.7 · Vitest 5 + `unplugin-swc`
- 🗄️ **Dados (`database/`):** PostgreSQL 17.12 · Prisma 7.10.1 (multiSchema, `@prisma/adapter-pg`) · Redis 8.8
- 🤖 **IA (`ai_engine/`):** Python 3.13 · FastAPI 0.163 · Pydantic 2.14 · httpx direto no Ollama (sem litellm) · txtai 9.14 (BM25 + vetores `bge-m3`, SQLite WAL) · torch só CPU
- 💬 **Mensageria (`backend/gateways/whatsapp/`):** Baileys 6.7.24 (estável) · AES-256-GCM para credenciais · BullMQ · **somente modo simulado**
- 🐳 **Infra (`docker/`):** Docker Compose com perfis `core`, `ai`, `whatsapp` e `ollama` · redes `edge`, `internal` e `ai_egress` · logs JSON com rotação
- 🧰 **Tooling:** pnpm 11.3 · uv · ESLint 10 + typescript-eslint · Prettier · ruff + mypy + pytest · GitHub Actions (escrito, ainda não executado) · Graphify (mapa do código em `graphify-out/`)

---

## 📂 Estrutura de pastas:

```text
FarejaAI/
├── frontend/                   # Next.js · @fareja/frontend
│   ├── public/                 # logotipos e favicons aprovados (não recriar)
│   └── src/
│       ├── app/                # rotas finas: (auth)/login e (app)/{dashboard,prospeccao,conversas,crm,agente,studio}
│       ├── ui/pages/<Tela>/    # uma página por tela (DashboardPage, ProspeccaoPage, ...)
│       ├── features/<feature>/ # api · hooks · mocks · schemas por domínio
│       ├── components/         # ui (shadcn) e app (shell, badges, estados)
│       ├── lib/api/            # cliente tipado, adaptadores e fixtures reais
│       └── styles/tokens.css   # único arquivo com cores
├── backend/                    # NestJS · @fareja/backend
│   ├── src/modules/            # auth, organizations, leads, prospecting, crm, conversations, ai-gateway, ...
│   ├── src/infra/              # prisma, redis, filas, google-places
│   ├── test/                   # testes de integração (*.int.ts)
│   └── gateways/whatsapp/      # gateway Baileys · @fareja/whatsapp-gateway (pacote próprio)
├── database/                   # Prisma · @fareja/database (schema, migrations, seeds fictícios, testes)
├── ai_engine/                  # FastAPI + uv · src/fareja_ai/, playbooks/v1/, tests/
├── docker/                     # compose.yml, compose.dev.yml e Dockerfiles por serviço
├── docs/                       # documentação canônica, contracts/, spec/, reports/, archive/
├── graphify-out/               # grafo do projeto (consultar antes de ler arquivos)
├── .github/workflows/ci.yml    # CI por caminho
├── AGENTS.md · CLAUDE.md       # regras para agentes de IA
└── PROJECT_CONTEXT.md · README.md
```

---

## ⚙️ Setup local detalhado:

### 0️⃣ Pré-requisitos

| Ferramenta | Versão | Verificar |
| --- | --- | --- |
| **Node.js** | **26** | `node -v` |
| **pnpm** | **11.3.0** | `pnpm -v` |
| **Python + uv** | 3.13 · 0.11 | `uv --version` |
| **Docker Desktop** | daemon **ligado** | `docker info` |
| **Ollama** | servidor rodando, com `qwen3:8b` e `bge-m3` | `ollama list` |

Chaves do Google são **opcionais**: sem elas a busca usa a Places **simulada** (empresas "(fictícia)") e o mapa mostra "Mapa indisponível". Testes nunca precisam delas.

### 1️⃣ Clone

```bash
git clone https://github.com/Victorkaue333/FarejaAI.git
cd FarejaAI
```

### 2️⃣ Instalação

Não há workspace na raiz: cada pacote tem o próprio lockfile. Instale **nesta ordem**, porque o backend consome o `dist/` do pacote de banco:

```bash
pnpm --dir database install && pnpm --dir database build   # gera o Prisma Client e compila @fareja/database
pnpm --dir backend install
pnpm --dir frontend install
pnpm --dir backend/gateways/whatsapp install                # opcional (gateway WhatsApp)
uv --directory ai_engine sync                               # cria o .venv do AI Engine (torch só CPU)
```

> **Nunca rode `pnpm install` com servidor de dev ligado.** No Windows o processo em execução segura arquivos do `node_modules` e a instalação termina corrompida. Os scripts de build de dependências bloqueados pelo pnpm 11 já estão decididos no `pnpm-workspace.yaml` de cada pacote.

### 3️⃣ Variáveis de ambiente (são 3 arquivos)

```bash
# 3a. Raiz — compose, backend e worker (o backend lê ../.env)
cp .env.example .env

# 3b. Frontend — o Next.js só lê env dentro de frontend/
cp frontend/.env.example frontend/.env.local

# 3c. AI Engine — só quando ele roda no host (em container ele usa o .env da raiz)
cp ai_engine/.env.example ai_engine/.env
```

O que ajustar (o restante pode ficar como está):

| Arquivo | Variável | O que fazer |
| --- | --- | --- |
| `.env` | `POSTGRES_PASSWORD` + `DATABASE_URL` | Troque a senha nos dois lugares (só caracteres URL-safe) |
| `.env` | `AI_INTERNAL_TOKEN` · `SESSION_SECRET` | Gere com 32+ caracteres. **O backend não sobe sem eles** |
| `.env` | `DEV_OWNER_EMAIL` · `DEV_OWNER_PASSWORD` | Conta fictícia de login local (senha com 8+ caracteres). Só vale em modo desenvolvimento |
| `.env` | `GOOGLE_PLACES_API_KEY` | Opcional. Vazia = Places simulada, sem custo |
| `.env` | `MESSAGING_PROVIDER` | Deixe `simulated` |
| `.env` | `GATEWAY_*` · `BACKEND_CALLBACK_TOKEN` · `WA_ORGANIZATION_ID` | Só para o perfil `whatsapp` (32+ caracteres) |
| `frontend/.env.local` | `NEXT_PUBLIC_DATA_SOURCE` | `api` para usar o backend; `mock` para navegar com dados fictícios rotulados |
| `frontend/.env.local` | `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` · `..._MAP_ID` | Opcional (chave de navegador restrita por referrer) |
| `ai_engine/.env` | `AI_INTERNAL_TOKEN` | **Mesmo valor** do `.env` da raiz |

```powershell
# gerar um segredo de 64 caracteres no PowerShell
-join ((1..64) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) })
```

Catálogo completo em [`docs/ENVIRONMENT.md`](docs/ENVIRONMENT.md).

### 4️⃣ Containers (Postgres + Redis + Mailhog)

```bash
docker compose --env-file .env -f docker/compose.yml -f docker/compose.dev.yml up -d --wait postgres redis
```

| Serviço | Imagem | Porta | Para quê |
| --- | --- | --- | --- |
| `postgres` | `postgres:17.12-alpine` | `127.0.0.1:5432` (só no override de dev) | Banco local |
| `redis` | `redis:8.8-alpine` (AOF, `noeviction`) | `127.0.0.1:6379` (só no override de dev) | Filas BullMQ, idempotência, rate limit |
| `mailhog` | — | — | **Fora do MVP**: e-mail (FR-NOTIF-002) é Pós-MVP |

> Sempre passe `--env-file .env`: o compose fica em `docker/` e não lê o `.env` da raiz sozinho.

### 5️⃣ Banco de dados (Prisma)

```bash
# aplica as migrations no Postgres local (DATABASE_URL do .env, apontando para localhost)
pnpm --dir database migrate:deploy

# opcional: dados fictícios
pnpm --dir database seed
```

> `migrate:dev` e os testes do pacote só aceitam banco em `localhost`/`127.0.0.1`. Nunca rode reset fora de banco descartável.

### 6️⃣ Build dos packages compartilhados

O único pacote compartilhado é o `@fareja/database`. O backend importa o `dist/` dele, então refaça o build **sempre que mudar o `schema.prisma`**:

```bash
pnpm --dir database build
```

O gateway WhatsApp roda a partir do próprio build (`pnpm --dir backend/gateways/whatsapp build`).

### 7️⃣ Rodar

**Opção A — tudo em containers (recomendado para testar):**

```bash
docker compose --env-file .env -f docker/compose.yml -f docker/compose.dev.yml --profile core --profile ai up -d --build --wait
```

Abra **http://localhost:3100** e entre com `DEV_OWNER_EMAIL` / `DEV_OWNER_PASSWORD`. O override de dev liga o modo desenvolvimento (login fictício, mensagem simulada do cliente, `/v1/docs-json`).

**Opção B — apps no host (desenvolvimento com hot reload), um terminal para cada:**

```bash
pnpm run db:up          # Postgres + Redis (uma vez)
pnpm run dev:backend    # Terminal 1 — API em watch → http://localhost:3101
pnpm run dev:worker     # Terminal 2 — worker (buscas, outbox, eventos)
pnpm run dev:ai         # Terminal 3 — AI Engine → http://localhost:8000
pnpm run dev            # Terminal 4 — Frontend → http://localhost:3100
pnpm run dev:gateway    # opcional — gateway WhatsApp (modo simulado)
```

> Se o stack Docker estiver no ar, pare antes os containers dos apps (`pnpm run docker:stop` e depois `pnpm run db:up`) para liberar as portas 3100/3101.

### 8️⃣ Verificação

```bash
curl http://localhost:3101/v1/health        # {"status":"ok","checks":{"db":"up","redis":"up","ai_engine":"up"}}
docker compose --env-file .env -f docker/compose.yml ps   # serviços "healthy"
```

Gates de qualidade (resultados da Fase 1.2 entre parênteses):

```bash
pnpm --dir frontend typecheck && pnpm --dir frontend lint && pnpm --dir frontend test && pnpm --dir frontend build   # (149 testes)
pnpm --dir backend typecheck && pnpm --dir backend lint && pnpm --dir backend test     # (309 unitários)
pnpm --dir backend test:int        # (62 — sobe Postgres/Redis próprios em containers descartáveis)
pnpm --dir database test           # (36 — banco descartável)
pnpm --dir backend/gateways/whatsapp test   # (64)
uv --directory ai_engine run ruff check . && uv --directory ai_engine run mypy src && uv --directory ai_engine run pytest   # (113, sem Ollama)
```

---

## 📋 Comandos úteis:

Todos os scripts abaixo foram conferidos nos `package.json` e no `pyproject.toml` em 2026-11-18. Rode da raiz do repositório.

### Raiz (orquestração)

O `package.json` da raiz tem **só atalhos** (`pnpm run <script>`); não é workspace nem Turborepo — cada pacote mantém o próprio lockfile ([`plano-fundacao §7`](docs/spec/plano-fundacao.md)).

| Script | O que faz |
| --- | --- |
| `pnpm run dev` | Frontend em watch (`:3100`) |
| `pnpm run dev:backend` | API NestJS em watch (`:3101`), lendo o `.env` da raiz |
| `pnpm run dev:worker` | Build do backend + worker (filas BullMQ) |
| `pnpm run dev:ai` | AI Engine FastAPI (`:8000`, via uv) |
| `pnpm run dev:gateway` | Gateway WhatsApp em modo simulado (lê o `.env` da raiz) |
| `pnpm run install:all` | Instala todos os pacotes na ordem certa + `uv sync` |
| `pnpm run db:up` · `db:stop` | Sobe/para Postgres e Redis (portas só em 127.0.0.1) |
| `pnpm run db:build` · `db:migrate` · `db:seed` | Prisma: build do `@fareja/database`, migrations, dados fictícios |
| `pnpm run seed:comercial` | Só desenvolvimento: grava `docs/comercial/catalogo-fareja.json` no catálogo da organização do `DEV_OWNER_EMAIL` e envia `pacotes.md`/`abordagem.md` à base de conhecimento da IA. Idempotente; com o AI Engine fora o documento fica `FAILED` e é reindexado na próxima execução |
| — | Propostas e contratos em PDF: `/documentos`, gaveta do lead no CRM e Configurações → Marca e documentos. O contrato gerado é **MODELO — revisar com advogado antes de usar** |
| `pnpm run docker:up` · `docker:stop` · `docker:ps` · `docker:logs` | Stack completo em containers |
| `pnpm run build` | Build de banco, backend, frontend e gateway |
| `pnpm run test` | Testes unitários de backend, frontend, gateway e AI Engine |
| `pnpm run test:frontend` · `test:backend` · `test:backend:int` · `test:db` · `test:ai` · `test:ai:live` · `test:gateway` | Testes por parte |
| `pnpm run lint` · `typecheck` | Qualidade em todas as partes |
| `pnpm run graph:update` · `graph:query "<pergunta>"` | Grafo do Graphify |

Comandos equivalentes por extenso:

| Comando | O que faz |
| --- | --- |
| `docker compose --env-file .env -f docker/compose.yml -f docker/compose.dev.yml --profile core --profile ai up -d --build --wait` | Sobe o stack completo em modo desenvolvimento |
| `docker compose --env-file .env -f docker/compose.yml -f docker/compose.dev.yml up -d --wait postgres redis` | Só Postgres e Redis para rodar os apps no host |
| `graphify query "<pergunta>"` | Consulta o grafo do projeto — **primeiro passo de qualquer tarefa** (CLAUDE.md) |
| `graphify update .` | Atualiza o grafo do código (sem LLM, sem custo) |

### API (`backend/`) — `pnpm --dir backend <script>`

| Script | O que faz |
| --- | --- |
| `dev` | API em watch (`:3101`), lendo o `.env` da raiz |
| `build` | Compila para `dist/main.js` (API) e `dist/worker.js` (worker) |
| `start` / `start:worker` | Sobe a API / o worker a partir do build |
| `db:generate` | Atalho para `pnpm --dir database generate` |
| `test` | Testes unitários (Vitest) |
| `test:int` | Integração com Postgres e Redis reais em containers descartáveis |
| `lint` · `typecheck` · `format` · `format:check` | ESLint · `tsc --noEmit` · Prettier |

**Gateway WhatsApp (`backend/gateways/whatsapp/`)** — `pnpm --dir backend/gateways/whatsapp <script>`: `build`, `start`, `dev`, `test`, `test:int`, `lint`, `typecheck`, `contracts:export`. Sobe em modo **simulado**; sessão real exige aprovação explícita.

### IA (`ai_engine/`) — Python, comandos via `uv --directory ai_engine`

| Comando | O que faz |
| --- | --- |
| `uv --directory ai_engine sync` | Cria o `.venv` e resolve o lock |
| `uv --directory ai_engine run uvicorn fareja_ai.main:app --reload --port 8000` | Sobe o serviço |
| `uv --directory ai_engine run pytest` | Testes sem Ollama (mockado) |
| `uv --directory ai_engine run pytest -m ollama` | Smoke tests contra o Ollama local real (nunca baixa modelo) |
| `uv --directory ai_engine run ruff check .` · `ruff format --check .` · `mypy src` | Lint, formatação e tipos (strict) |

**Rotas internas** (todas exigem `Authorization: Bearer AI_INTERNAL_TOKEN`; sem porta publicada): `POST /v1/classify` · `POST /v1/suggest-reply` · `POST /v1/knowledge/index` · `POST /v1/knowledge/search` · `POST /v1/simulations/run` · `POST /v1/providers/check`. Aberta: `GET /health`.

### Web (`frontend/`) — `pnpm --dir frontend <script>`

| Script | O que faz |
| --- | --- |
| `dev` | Next.js em watch (`:3100`) |
| `build` / `start` | Build de produção (`output: standalone`) / servir o build |
| `test` | Vitest (componentes, adaptadores com fixtures reais, contraste AA) |
| `lint` · `typecheck` · `format` · `format:check` | ESLint · `tsc --noEmit` · Prettier |

### Database (`database/`) — Prisma via `pnpm --dir database <script>`

| Script | O que faz |
| --- | --- |
| `validate` · `generate` | `prisma validate` · gera o Prisma Client |
| `build` | `generate` + compila para `dist/` (o backend consome o dist) |
| `migrate:dev` | Cria/aplica migration em banco **local descartável** (recusa outro host) |
| `migrate:deploy` | Aplica migrations pendentes; nunca reseta |
| `seed` | Dados **fictícios** (idempotente) |
| `test` | Testes de constraints, triggers e contratos em banco descartável |
| `typecheck` | `tsc` do pacote |

### Docker

| Comando | O que faz |
| --- | --- |
| `... --profile core up -d --wait` | postgres, redis, backend, worker e frontend |
| `... --profile ai up -d --wait` | ai-engine (usa o Ollama do host) |
| `... --profile whatsapp up -d` | gateway WhatsApp em modo simulado |
| `... --profile ollama up -d` | Ollama em container (alternativa ao host) |
| `docker compose --env-file .env -f docker/compose.yml --profile core --profile ai down` | Derruba os containers; os dados ficam nos volumes `fareja_*` |
| `docker compose --env-file .env -f docker/compose.yml --profile core --profile ai down -v` | ⚠️ Derruba **e apaga os volumes** (banco, filas, índice) |

Detalhes, redes e troubleshooting em [`docker/README.md`](docker/README.md).

---

## 📖 Documentação:

| Documento | Conteúdo |
| --- | --- |
| [`PROJECT_CONTEXT.md`](PROJECT_CONTEXT.md) | Problema, personas, hipóteses e riscos de negócio |
| [`CLAUDE.md`](CLAUDE.md) · [`AGENTS.md`](AGENTS.md) | Regras para agentes de IA (consultar o Graphify primeiro; só Opus/Sonnet) |
| [`docs/PRD.md`](docs/PRD.md) | Requisitos do produto e prioridades |
| [`docs/spec/rastreabilidade.md`](docs/spec/rastreabilidade.md) | Fonte única de IDs: FR, NFR, telas, entidades e testes |
| [`docs/spec/spec-driven-development.md`](docs/spec/spec-driven-development.md) | SDD — especificação detalhada |
| [`docs/contracts/`](docs/contracts/README.md) | JSON Schemas, máquinas de estado e OpenAPI v1 (backend e AI Engine) |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · [`docs/DECISIONS.md`](docs/DECISIONS.md) | Arquitetura e ADRs |
| [`docs/DESIGN.md`](docs/DESIGN.md) | Design System, tokens e contraste |
| [`docs/API.md`](docs/API.md) · [`docs/DATABASE.md`](docs/DATABASE.md) | Endpoints e modelo de dados |
| [`docs/ENVIRONMENT.md`](docs/ENVIRONMENT.md) · [`docs/DEPLOY.md`](docs/DEPLOY.md) | Variáveis de ambiente e publicação |
| [`docs/spec/plano-fundacao.md`](docs/spec/plano-fundacao.md) | Versões, estrutura, comandos e decisões pendentes |
| [`docs/reports/`](docs/reports/fase-1.2-fundacao.md) | Relatórios das fases (1.1 e 1.2) |
| [`docs/CHANGELOG.md`](docs/CHANGELOG.md) | Histórico de mudanças |

### Ordem de leitura (aprofundamento)

1. [`CLAUDE.md`](CLAUDE.md) — regras e decisões fixas (ler primeiro em toda sessão), depois `graphify query` para localizar o que precisa.
2. [`PROJECT_CONTEXT.md`](PROJECT_CONTEXT.md) e [`docs/PRD.md`](docs/PRD.md) — o porquê e o quê.
3. [`docs/spec/rastreabilidade.md`](docs/spec/rastreabilidade.md) — IDs e critérios de aceite.
4. [`docs/contracts/README.md`](docs/contracts/README.md) — tipos, transições e o motor de decisão.
5. [`docs/reports/fase-1.2-fundacao.md`](docs/reports/fase-1.2-fundacao.md) — o que existe de verdade hoje, testes e pendências.
6. [`docs/DECISIONS.md`](docs/DECISIONS.md) e [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — desenho e razões.
7. [`docs/spec/spec-driven-development.md`](docs/spec/spec-driven-development.md) — SDD completo.
8. Documentos de domínio (`DESIGN`, `API`, `DATABASE`, `ENVIRONMENT`, `DEPLOY`, `CHANGELOG`) conforme a tarefa.

---

<p align="center">

Fareja.AI © 2026 — licença **a definir** (`LICENSE.md` ainda vazio).

</p>

<small>Última atualização: 18/11/2026.</small>
