# CLAUDE.md — Fareja.AI

> Instruções para agentes de programação. **Ordem de autoridade:** SDD aprovado → ADRs aceitos → especificações da feature → código existente e testes. Hoje o SDD é rascunho e só ADR-01 a ADR-06 e ADR-10 estão aceitos para planejamento; o resto é proposta. Não tratar proposta como implementação.

> Versão anterior arquivada em [docs/archive/pre-fase-1.1/CLAUDE.orig.md](docs/archive/pre-fase-1.1/CLAUDE.orig.md).

---

## Mapa do código (graphify) — consulte ANTES de ler o repositório

**Regra obrigatória (Victor, 2026-11-18): antes de qualquer tarefa — ler, planejar, editar, delegar ou responder sobre o projeto — consultar primeiro o grafo do Graphify.**

- O grafo fica versionado no repositório em `graphify-out/` (`graph.json`, `GRAPH_REPORT.md`).
- Consulta: `graphify query "<pergunta>"` (ou `/graphify query`), `graphify path "A" "B"`, `graphify explain "X"`. Só depois abrir os arquivos que o grafo apontar.
- Depois de mudanças relevantes, atualizar com `/graphify . --update` (reprocessa só o que mudou).
- Subagentes recebem essa mesma regra no briefing.
- Se o grafo não cobrir o que se procura ou estiver desatualizado, dizer isso e conferir a árvore real (`git status`, listagem de pastas) antes de criar ou mover qualquer coisa.


## Identidade do projeto

**Fareja.AI** é uma plataforma B2B para encontrar empresas locais com potencial para serviços digitais, qualificá-las, apoiar a conversa comercial com IA local (Ollama + txtai) e transferir oportunidades ao vendedor humano. Prioridade do MVP: **lead → qualificação → conversa consentida → oportunidade → handoff humano**. Website Studio é Pós-MVP.


## Estado atual

Fase 1.2 (2026-11-18): fundação executável criada e testada localmente — `frontend/` (Next.js, 6 telas), `backend/` (NestJS modular + módulo `prospecting`), `backend/gateways/whatsapp/` (gateway Baileys, só modo simulado), `database/` (pacote `@fareja/database`, Prisma 7.10.1, migration `20261118045338_init`), `ai_engine/` (FastAPI + Ollama local + txtai), `docker/` (compose com perfis `core`, `ai`, `whatsapp`, `ollama`) e CI em `.github/`. Relatório: `docs/reports/fase-1.2-fundacao.md`. Nada foi commitado: só `README.md` está no Git (commit `2c9a06d`). Places API real, WhatsApp real e campanhas não estão ativos.


## Stack

Aceita para planejamento: frontend Next.js 16 (App Router) + TypeScript 6 + Tailwind 4 + shadcn/ui; backend NestJS 12 como monólito modular, com a prospecção (Google Places API New) como módulo interno; PostgreSQL 17 + Prisma 7.10.1; Redis 8 + BullMQ; AI Engine Python 3.13 + FastAPI + Ollama + txtai 9.14.0; Docker Compose. Versões e motivos em [docs/spec/plano-fundacao.md](docs/spec/plano-fundacao.md).


## Comandos essenciais

Nenhum script existe ainda. Os comandos planejados estão em [docs/spec/plano-fundacao.md](docs/spec/plano-fundacao.md) (seção 5) e só valem depois de criados `package.json`, `pyproject.toml` e `docker/compose.yml`. Não inventar aliases nem rodar comandos que não existam no repositório.


## Estrutura

Pastas na raiz: `frontend/`, `backend/`, `ai_engine/`, `database/`, `docker/`, `docs/`. Não criar `apps/` nem `packages/`. Contratos em `docs/contracts/`, rastreabilidade e plano em `docs/spec/`, versões anteriores dos documentos em `docs/archive/pre-fase-1.1/` (somente consulta).


## Decisões fixas (não rediscutir sem aval Victor + Jhonata)

Status de cada ADR no Índice de [docs/DECISIONS.md](docs/DECISIONS.md). Aceitas para planejamento: ADR-01, 02, 03, 04, 05, 06 e 10. Mudança de contrato exige atualizar, no mesmo trabalho, PRD, SDD, `docs/API.md`, `docs/contracts/` e os testes afetados.


## Convenções

- Requisitos por domínio (`FR-PROS-001`, `NFR-001`, telas `SCR-010`), definidos só em [docs/spec/rastreabilidade.md](docs/spec/rastreabilidade.md).
- Tipos compartilhados só em `docs/contracts/schemas/`; OpenAPI referencia esses schemas.
- Documentação em português do Brasil, arquivos UTF-8. Seção sem conteúdo verificável recebe `**PENDENTE:** motivo`.
- Conflito entre documentação e código é registrado, nunca resolvido por suposição.


## Feature nova — comece SEMPRE por aqui

1. Localizar o requisito na matriz de rastreabilidade (ou propor um ID novo).
2. Conferir contrato, tela, entidade e teste planejado ligados a ele.
3. Escrever o teste primeiro, no módulo dono do requisito.
4. Implementar o menor incremento que faz o teste passar.
5. Atualizar matriz, contratos e CHANGELOG no mesmo trabalho.


## Documentação de referência

Ordem de leitura: `PROJECT_CONTEXT.md` → `docs/PRD.md` → `docs/spec/rastreabilidade.md` → `docs/spec/spec-driven-development.md` → `docs/contracts/README.md` → `docs/spec/plano-fundacao.md` → `docs/DECISIONS.md` → documentos de domínio (`API`, `DATABASE`, `DESIGN`, `ENVIRONMENT`, `DEPLOY`, `CHANGELOG`) → `AGENTS.md`.


## Orquestração de agentes (IA)

Delegue inspeções independentes sem sobrescrever arquivos concorrentes: cada agente recebe diretórios exclusivos (plano-fundacao, seção 8). Cada subagente deve citar evidência do repositório. Integração e merge exigem revisão humana.


### Distribuição de modelos

- **Nunca delegar para Fable**, em hipótese alguma, salvo pedido explícito do Victor naquela tarefa. Haiku também banido.
- Toda delegação (subagentes, workflows, Explore, Plan) usa só **Opus** ou **Sonnet**: código (escrever/alterar) → `model: "opus"`; read-only (buscar, rastrear, revisar) → `model: "sonnet"`. Passar `model` explicitamente em toda chamada.
- Não usar `subagent_type: "fork"` — herda o modelo principal e ignora `model`.


### Delegação

Briefing de subagente precisa ser autocontido: objetivo, arquivos permitidos, documentos de base (rastreabilidade, contratos, plano), regras de preservação e critério de verificação. `docs/contracts/` e a matriz de rastreabilidade só são alterados pelo Tech Lead; agentes pedem mudança, não editam.


## Nunca faça (guardrails)

**Invariantes:** contato comercial apenas quando a base legal/autorização e as regras do canal permitirem; opt-out persistente; nunca inventar preço/portfólio/prazo; não enviar sem política de aprovação; `HUMAN_PENDING` e `HUMAN_ACTIVE` bloqueiam envio pelo agente; segredos somente no servidor; logs sem credenciais/dados desnecessários; limite de taxa, idempotência e auditoria. Baileys é experimental e não oficial.
- Nunca copiar requisitos sociais, KYC ou SOS do Glipy Travel para Fareja.AI.
- Nunca executar migration destrutiva, remover código ou criar commit sem solicitação.
- Nunca chamar a Places API de verdade em teste, nem colocar chave do Google em código, log ou commit.
- Nunca dar ao AI Engine acesso ao banco ou endpoint de envio de mensagens.
- Nunca usar OpenAI, Gemini ou qualquer LLM em nuvem: a IA do produto é só Ollama local + txtai (ADR-05; decisão do Victor em 2026-11-18). Código de OpenAI do repositório de referência não é portado.


## Ao terminar trabalho relevante

Entregar resumo das mudanças, arquivos tocados, contratos alterados, resultados dos testes e riscos/pendências; atualizar docs canônicos coerentemente.
