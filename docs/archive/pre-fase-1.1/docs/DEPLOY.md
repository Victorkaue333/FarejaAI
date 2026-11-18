# DEPLOY — Fareja.AI

> Runbook proposto para Docker Compose local e posterior homologação. Não há confirmação de pipeline de produção configurado.


> Origem estrutural: `DEPLOY(6).md`. Hierarquia de **10 títulos preservada**. Detalhes legados estão arquivados integralmente em `templates_originais/DEPLOY(6).md`.

---

## Visão geral

Primeiro alvo: Docker Compose local, com profiles `core`, `ai`, `messaging`, `studio`. Homologação e produção a decidir após auditoria. Imagens versionadas e não-root.


## Ambientes

| Ambiente | Finalidade |
|---|---|
| local | Docker Compose com bind mounts e Ollama host ou container |
| test | Integrações simuladas e dados descartáveis |
| staging | Reproduzir produção sem leads reais |
| production | Somente com política de backups, segredos, domínios e deploy aprovada |


## Pipeline

CI: format/lint → typecheck → testes unitários → testes de contratos → build Docker → verificação de segurança → deploy autorizado. Nenhuma automação de produção confirmada.


## Configuração no Deploy em containers (provedor a definir)

A ser configurado após auditoria de Dockerfiles e ambiente existente; definir serviços, portas internas, volumes e limites de recursos.


### Serviço `ai-engine` (M26 — Python/FastAPI, interno)

A ser configurado após auditoria de Dockerfiles e ambiente existente; definir serviços, portas internas, volumes e limites de recursos.


## App e PWA — pós-MVP

A ser configurado após auditoria de Dockerfiles e ambiente existente; definir serviços, portas internas, volumes e limites de recursos.


## Notificações push — evolução

A ser configurado após auditoria de Dockerfiles e ambiente existente; definir serviços, portas internas, volumes e limites de recursos.


## Rollback

Restaurar versão de imagem anterior; migrations devem ser backward compatible; backups testados e plano de restauração documentado.


## Checklist antes de publicar

- [ ] Healthchecks OK
- [ ] Segredos fora do Git
- [ ] Postgres e índices persistentes
- [ ] Handoff, opt-out e autorização testados
- [ ] Observabilidade e backups verificados
- [ ] Não expor Ollama/Redis/Postgres na internet
