# CLAUDE.md — Fareja.AI

> Instruções para agentes de programação. **Ordem de autoridade:** SDD aprovado → ADRs ratificados → especificações da feature → código existente e testes. Não tratar propostas como implementação.


> Origem estrutural: `CLAUDE(6).md`. Hierarquia de **16 títulos preservada**. Detalhes legados estão arquivados integralmente em `templates_originais/CLAUDE(6).md`.

---

## Mapa do código (graphify) — consulte ANTES de ler o repositório

Pastas observadas: `ai_engine/`, `backend/`, `database/`, `docker/`, `frontend/`. Não assumir `apps/` nem `packages/` existentes. Consultar árvore real antes de criar arquivos ou reorganizar.


## Identidade do projeto

**Fareja.AI** é uma plataforma B2B para encontrar oportunidades de serviços digitais, qualificar empresas, apoiar conversas comerciais com IA local e conduzir oportunidades até atendimento humano, proposta e produção de sites. Inclui prospecção, CRM, campanhas, inbox, Ollama + txtai e Website Studio. A prioridade do primeiro MVP é o fluxo **lead → qualificação → conversa consentida → oportunidade → handoff humano**.

**Verificado:** repositório e pastas-base; branding definido. **Não verificado:** implementações, versões, endpoints, CI e testes.


## Estado atual

**Fareja.AI** é uma plataforma B2B para encontrar oportunidades de serviços digitais, qualificar empresas, apoiar conversas comerciais com IA local e conduzir oportunidades até atendimento humano, proposta e produção de sites. Inclui prospecção, CRM, campanhas, inbox, Ollama + txtai e Website Studio. A prioridade do primeiro MVP é o fluxo **lead → qualificação → conversa consentida → oportunidade → handoff humano**.

**Verificado:** repositório e pastas-base; branding definido. **Não verificado:** implementações, versões, endpoints, CI e testes.


## Stack

**Modelo-alvo:** frontend Next.js/TypeScript; backend NestJS modular; `ai_engine` Python/FastAPI com Ollama e txtai; prospector existente integrado por contrato; PostgreSQL/Prisma para transações; Redis/BullMQ para jobs; gateway de mensageria isolado; Docker Compose para desenvolvimento. O código real prevalece sobre hipóteses de stack.


## Comandos essenciais

Leia os scripts realmente existentes. Antes de propor comando, cheque `package.json`, `pyproject.toml`, `docker/` e README atual. Não invente aliases.


## Estrutura

Pastas observadas: `ai_engine/`, `backend/`, `database/`, `docker/`, `frontend/`. Não assumir `apps/` nem `packages/` existentes. Consultar árvore real antes de criar arquivos ou reorganizar.


## Decisões fixas (não rediscutir sem aval Victor + Jhonata)

Use somente ADRs ratificados em `docs/DECISIONS.md`; opções de arquitetura ainda são propostas. Alterações de contrato exigem atualizar PRD, SDD, API e testes.


## Convenções

Leia SDD e contratos do domínio; trabalhe por pequenos incrementos, com testes e rastreabilidade. Conflitos entre documentação e código existente devem ser registrados, não presumidos resolvidos.


## Feature nova — comece SEMPRE por aqui

Leia SDD e contratos do domínio; trabalhe por pequenos incrementos, com testes e rastreabilidade. Conflitos entre documentação e código existente devem ser registrados, não presumidos resolvidos.


## Documentação de referência

Leia SDD e contratos do domínio; trabalhe por pequenos incrementos, com testes e rastreabilidade. Conflitos entre documentação e código existente devem ser registrados, não presumidos resolvidos.


## Orquestração de agentes (IA)

Delegue inspeções independentes sem sobrescrever arquivos concorrentes. Cada subagente deve citar evidência do repositório. Integração e merge exigem revisão humana.


### Distribuição de modelos

- **Nunca delegar para Fable**, em hipótese alguma, salvo pedido explícito do Victor naquela tarefa. Haiku também banido.
- Toda delegação (subagentes, workflows, Explore, Plan) usa só **Opus** ou **Sonnet**: código (escrever/alterar) → `model: "opus"`; read-only (buscar, rastrear, revisar) → `model: "sonnet"`. Passar `model` explicitamente em toda chamada.
- Não usar `subagent_type: "fork"` — herda o modelo principal e ignora `model`.


### Delegação

Delegue inspeções independentes sem sobrescrever arquivos concorrentes. Cada subagente deve citar evidência do repositório. Integração e merge exigem revisão humana.


## Nunca faça (guardrails)

**Invariantes:** contato comercial apenas quando a base legal/autorização e as regras do canal permitirem; opt-out persistente; nunca inventar preço/portfólio/prazo; não enviar sem política de aprovação; `HUMAN_PENDING` e `HUMAN_ACTIVE` bloqueiam envio pelo agente; segredos somente no servidor; logs sem credenciais/dados desnecessários; limite de taxa, idempotência e auditoria. Baileys é experimental e não oficial.
- Nunca copiar requisitos sociais, KYC ou SOS do Glipy Travel para Fareja.AI.
- Nunca executar migration destrutiva, remover código ou criar commit sem solicitação.


## Ao terminar trabalho relevante

Entregar resumo das mudanças, arquivos tocados, contratos alterados, resultados dos testes e riscos/pendências; atualizar docs canônicos coerentemente.
