# ENVIRONMENT — Fareja.AI

> Catálogo de variáveis **propostas**; nenhum segredo real. Verificar `docker/`, `.env.example` e os Dockerfiles existentes.


> Origem estrutural: `ENVIRONMENT(5).md`. Hierarquia de **19 títulos preservada**. Detalhes legados estão arquivados integralmente em `templates_originais/ENVIRONMENT(5).md`.

---

## Visão geral

Armazenar somente exemplos em `.env.example`; todos os valores reais em `.env` ignorado, secrets de CI ou vault. Front recebe apenas variáveis públicas explicitamente autorizadas.


## Variáveis

| Variável (proposta) | Serviço | Função |
|---|---|---|
| `DATABASE_URL` | Backend | PostgreSQL |
| `REDIS_URL` | Backend/Worker | Filas |
| `OLLAMA_BASE_URL` | AI engine | Endpoint interno, default `http://host.docker.internal:11434` no Docker Desktop |
| `OLLAMA_MODEL` | AI engine | Modelo selecionado |
| `TXTAI_INDEX_PATH` | AI engine | Volume persistente de índices |
| `AI_INTERNAL_TOKEN` | Backend/IA | Autorização serviço-serviço |
| `PROSPECTING_BASE_URL` | Backend | Serviço de prospecção |
| `MESSAGING_PROVIDER` | Gateway | Adapter configurado |
| `WEB_ORIGIN` | API | CORS |
| `NEXT_PUBLIC_API_URL` | Front | Endpoint público de API |


### Toolchain AIOX (raiz `.env` — framework de dev, não é o app)

Configuração a confirmar no código; documentar origem, obrigatoriedade, ambiente e valor seguro de desenvolvimento, nunca segredos.


### App — `apps/frontend` (Coolify · público)

Configuração a confirmar no código; documentar origem, obrigatoriedade, ambiente e valor seguro de desenvolvimento, nunca segredos.


### App — `apps/backend` (Coolify)

Configuração a confirmar no código; documentar origem, obrigatoriedade, ambiente e valor seguro de desenvolvimento, nunca segredos.


### App — `apps/ai_engine` (Coolify · serviço Python interno)

Configuração a confirmar no código; documentar origem, obrigatoriedade, ambiente e valor seguro de desenvolvimento, nunca segredos.


### Runbook — permissões internas da IA

Configuração a confirmar no código; documentar origem, obrigatoriedade, ambiente e valor seguro de desenvolvimento, nunca segredos.


### CI / E2E (GitHub Actions)

Configuração a confirmar no código; documentar origem, obrigatoriedade, ambiente e valor seguro de desenvolvimento, nunca segredos.


### Testes de integração (`pnpm --filter backend test:itest` · só local)

Configuração a confirmar no código; documentar origem, obrigatoriedade, ambiente e valor seguro de desenvolvimento, nunca segredos.


### Seed de administrador (restrito ao desenvolvimento)

Configuração a confirmar no código; documentar origem, obrigatoriedade, ambiente e valor seguro de desenvolvimento, nunca segredos.


### Seeds de leads fictícios e conversas simuladas

Configuração a confirmar no código; documentar origem, obrigatoriedade, ambiente e valor seguro de desenvolvimento, nunca segredos.


### Seeds de contas e papéis de demonstração

Configuração a confirmar no código; documentar origem, obrigatoriedade, ambiente e valor seguro de desenvolvimento, nunca segredos.


## Por ambiente

Configuração a confirmar no código; documentar origem, obrigatoriedade, ambiente e valor seguro de desenvolvimento, nunca segredos.


## Rate limit na borda (Cloudflare) — configuração fora do código

Configuração a confirmar no código; documentar origem, obrigatoriedade, ambiente e valor seguro de desenvolvimento, nunca segredos.


## Rate limit e lockout do Autenticação (configuração fora do código)

Configuração a confirmar no código; documentar origem, obrigatoriedade, ambiente e valor seguro de desenvolvimento, nunca segredos.


## Conexão Ollama e txtai

Configuração a confirmar no código; documentar origem, obrigatoriedade, ambiente e valor seguro de desenvolvimento, nunca segredos.


## Consentimento e preferências de contato

Configuração a confirmar no código; documentar origem, obrigatoriedade, ambiente e valor seguro de desenvolvimento, nunca segredos.


## Checklist ao mexer em variáveis

| Variável (proposta) | Serviço | Função |
|---|---|---|
| `DATABASE_URL` | Backend | PostgreSQL |
| `REDIS_URL` | Backend/Worker | Filas |
| `OLLAMA_BASE_URL` | AI engine | Endpoint interno, default `http://host.docker.internal:11434` no Docker Desktop |
| `OLLAMA_MODEL` | AI engine | Modelo selecionado |
| `TXTAI_INDEX_PATH` | AI engine | Volume persistente de índices |
| `AI_INTERNAL_TOKEN` | Backend/IA | Autorização serviço-serviço |
| `PROSPECTING_BASE_URL` | Backend | Serviço de prospecção |
| `MESSAGING_PROVIDER` | Gateway | Adapter configurado |
| `WEB_ORIGIN` | API | CORS |
| `NEXT_PUBLIC_API_URL` | Front | Endpoint público de API |
