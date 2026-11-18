#  Fareja.AI - O app de viagens que conecta pessoas pelo mesmo destino e datas, com segurança ativa e roteiros por IA

> Plataforma modular de prospecção B2B, inteligência comercial local, CRM, conversas e Website Studio.

> **Estado:** repositório criado e estrutura-base observada, integrações ainda sujeitas a auditoria. Este README descreve arquitetura e comandos-alvo, não comprova que todos já funcionem.


> Origem estrutural: `README(10).md`. Hierarquia de **26 títulos preservada**. Detalhes legados estão arquivados integralmente em `templates_originais/README(10).md`.

---

## 🧭 Visão geral:

**Fareja.AI** é uma plataforma B2B para encontrar oportunidades de serviços digitais, qualificar empresas, apoiar conversas comerciais com IA local e conduzir oportunidades até atendimento humano, proposta e produção de sites. Inclui prospecção, CRM, campanhas, inbox, Ollama + txtai e Website Studio. A prioridade do primeiro MVP é o fluxo **lead → qualificação → conversa consentida → oportunidade → handoff humano**.


## ✅ Pré-requisitos:

| Requisito | Finalidade |
|---|---|
| Node.js LTS e pnpm | Front e backend JS |
| Python e uv | AI engine |
| Docker Desktop | Containers locais |
| Git | Versionamento |
| Ollama | Inferência local opcional |

Versões exatas dependem do lockfile do repositório.


## 🏗️ Arquitetura:

**Modelo-alvo:** frontend Next.js/TypeScript; backend NestJS modular; `ai_engine` Python/FastAPI com Ollama e txtai; prospector existente integrado por contrato; PostgreSQL/Prisma para transações; Redis/BullMQ para jobs; gateway de mensageria isolado; Docker Compose para desenvolvimento. O código real prevalece sobre hipóteses de stack.


### Diagramas:

```mermaid
flowchart LR
 Frontend --> Backend
 Backend --> AI[ai_engine]
 Backend --> DB[(database)]
 Backend --> Prospector
 Backend --> Gateway
 AI --> Ollama
 AI --> txtai
```


## Stack do Projeto:

| Camada | Escolha alvo |
|---|---|
| Front | Next.js, React, TS, Tailwind, shadcn/ui |
| Back | NestJS |
| Dados | PostgreSQL, Prisma, Redis/BullMQ |
| IA | FastAPI, Ollama, txtai |
| Infra | Docker Compose |


## 📂 Estrutura de pastas:

```text
FarejaAI/
├── ai_engine/
├── backend/
├── database/
├── docker/
├── frontend/
└── README.md
```

Estrutura **observada**. Pastas adicionais (`docs/`, `packages/`, gateway) são propostas, não alterações já realizadas.


## ⚙️ Setup local detalhado:

**Procedimento condicionado à auditoria:** verificar `package.json`, `pnpm-lock.yaml`, `pyproject.toml`, `Dockerfile` e Compose; executar somente os scripts efetivamente definidos. Não presumir `pnpm dev`, `pnpm db:up` ou migrations existentes.


### 0️⃣ Pré-requisitos

| Requisito | Finalidade |
|---|---|
| Node.js LTS e pnpm | Front e backend JS |
| Python e uv | AI engine |
| Docker Desktop | Containers locais |
| Git | Versionamento |
| Ollama | Inferência local opcional |

Versões exatas dependem do lockfile do repositório.


### 1️⃣ Clone

**Procedimento condicionado à auditoria:** verificar `package.json`, `pnpm-lock.yaml`, `pyproject.toml`, `Dockerfile` e Compose; executar somente os scripts efetivamente definidos. Não presumir `pnpm dev`, `pnpm db:up` ou migrations existentes.


### 2️⃣ Instalação

**Procedimento condicionado à auditoria:** verificar `package.json`, `pnpm-lock.yaml`, `pyproject.toml`, `Dockerfile` e Compose; executar somente os scripts efetivamente definidos. Não presumir `pnpm dev`, `pnpm db:up` ou migrations existentes.


### 3️⃣ Variáveis de ambiente (são 3 arquivos)

Executar somente após inventário dos scripts presentes na base. Marcar como validado com evidência de comando e resultado.


### 4️⃣ Containers (Postgres + Redis + Mailhog)

**Procedimento condicionado à auditoria:** verificar `package.json`, `pnpm-lock.yaml`, `pyproject.toml`, `Dockerfile` e Compose; executar somente os scripts efetivamente definidos. Não presumir `pnpm dev`, `pnpm db:up` ou migrations existentes.


### 5️⃣ Banco de dados (Prisma)

**Procedimento condicionado à auditoria:** verificar `package.json`, `pnpm-lock.yaml`, `pyproject.toml`, `Dockerfile` e Compose; executar somente os scripts efetivamente definidos. Não presumir `pnpm dev`, `pnpm db:up` ou migrations existentes.


### 6️⃣ Build dos packages compartilhados

Executar somente após inventário dos scripts presentes na base. Marcar como validado com evidência de comando e resultado.


### 7️⃣ Rodar

**Procedimento condicionado à auditoria:** verificar `package.json`, `pnpm-lock.yaml`, `pyproject.toml`, `Dockerfile` e Compose; executar somente os scripts efetivamente definidos. Não presumir `pnpm dev`, `pnpm db:up` ou migrations existentes.


### 8️⃣ Verificação

**Procedimento condicionado à auditoria:** verificar `package.json`, `pnpm-lock.yaml`, `pyproject.toml`, `Dockerfile` e Compose; executar somente os scripts efetivamente definidos. Não presumir `pnpm dev`, `pnpm db:up` ou migrations existentes.


## 📋 Comandos úteis:

**Procedimento condicionado à auditoria:** verificar `package.json`, `pnpm-lock.yaml`, `pyproject.toml`, `Dockerfile` e Compose; executar somente os scripts efetivamente definidos. Não presumir `pnpm dev`, `pnpm db:up` ou migrations existentes.


### Raiz (orquestração Turborepo)

Executar somente após inventário dos scripts presentes na base. Marcar como validado com evidência de comando e resultado.


### API (`apps/backend`) — `pnpm --filter backend <script>`

Executar somente após inventário dos scripts presentes na base. Marcar como validado com evidência de comando e resultado.


### IA (`apps/ai_engine`) — Python, comandos via `uv`

**Procedimento condicionado à auditoria:** verificar `package.json`, `pnpm-lock.yaml`, `pyproject.toml`, `Dockerfile` e Compose; executar somente os scripts efetivamente definidos. Não presumir `pnpm dev`, `pnpm db:up` ou migrations existentes.


### Web (`apps/frontend`) — `pnpm --filter frontend <script>`

Executar somente após inventário dos scripts presentes na base. Marcar como validado com evidência de comando e resultado.


### Database (`database`) — `pnpm --filter @Fareja.AI/database <script>`

Executar somente após inventário dos scripts presentes na base. Marcar como validado com evidência de comando e resultado.


### Docker

Executar somente após inventário dos scripts presentes na base. Marcar como validado com evidência de comando e resultado.


## 📖 Documentação:

1. `PROJECT_CONTEXT.md` → 2. `docs/PRD.md` → 3. `docs/spec/spec-driven-development.md` → 4. `CLAUDE.md` / `docs/AGENTS.md` → 5. documentos de domínio (`API`, `DATABASE`, `DESIGN`, `DEPLOY`, `ENVIRONMENT`, `DECISIONS`, `CHANGELOG`).


### Ordem de leitura (aprofundamento)

1. `PROJECT_CONTEXT.md` → 2. `docs/PRD.md` → 3. `docs/spec/spec-driven-development.md` → 4. `CLAUDE.md` / `docs/AGENTS.md` → 5. documentos de domínio (`API`, `DATABASE`, `DESIGN`, `DEPLOY`, `ENVIRONMENT`, `DECISIONS`, `CHANGELOG`).
