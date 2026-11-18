# AGENTS.md — Fareja.AI

> Entrada operacional para Codex, Claude Code, Cursor e outros agentes. Consulte `../CLAUDE.md` e o SDD antes de alterar código.


> Origem estrutural: `AGENTS(6).md`. Hierarquia de **10 títulos preservada**. Detalhes legados estão arquivados integralmente em `templates_originais/AGENTS(6).md`.

---

## 1. Antes de agir

Leia SDD e contratos do domínio; trabalhe por pequenos incrementos, com testes e rastreabilidade. Conflitos entre documentação e código existente devem ser registrados, não presumidos resolvidos.


## 2. Mapa do repositório

Pastas observadas: `ai_engine/`, `backend/`, `database/`, `docker/`, `frontend/`. Não assumir `apps/` nem `packages/` existentes. Consultar árvore real antes de criar arquivos ou reorganizar.


## 3. Comandos

Leia os scripts realmente existentes. Antes de propor comando, cheque `package.json`, `pyproject.toml`, `docker/` e README atual. Não invente aliases.


## 4. Regras inegociáveis

**Invariantes:** contato comercial apenas quando a base legal/autorização e as regras do canal permitirem; opt-out persistente; nunca inventar preço/portfólio/prazo; não enviar sem política de aprovação; `HUMAN_PENDING` e `HUMAN_ACTIVE` bloqueiam envio pelo agente; segredos somente no servidor; logs sem credenciais/dados desnecessários; limite de taxa, idempotência e auditoria. Baileys é experimental e não oficial.
- Nunca copiar requisitos sociais, KYC ou SOS do Glipy Travel para Fareja.AI.
- Nunca executar migration destrutiva, remover código ou criar commit sem solicitação.


## 5. Orquestração (subagentes)

Delegue inspeções independentes sem sobrescrever arquivos concorrentes. Cada subagente deve citar evidência do repositório. Integração e merge exigem revisão humana.


## 6. Git

Leia SDD e contratos do domínio; trabalhe por pequenos incrementos, com testes e rastreabilidade. Conflitos entre documentação e código existente devem ser registrados, não presumidos resolvidos.


## 7. Armadilhas do ambiente

Leia SDD e contratos do domínio; trabalhe por pequenos incrementos, com testes e rastreabilidade. Conflitos entre documentação e código existente devem ser registrados, não presumidos resolvidos.


## 8. Skills e hooks versionados

Leia SDD e contratos do domínio; trabalhe por pequenos incrementos, com testes e rastreabilidade. Conflitos entre documentação e código existente devem ser registrados, não presumidos resolvidos.


## 9. Ao terminar

Entregar resumo das mudanças, arquivos tocados, contratos alterados, resultados dos testes e riscos/pendências; atualizar docs canônicos coerentemente.
