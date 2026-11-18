# DEPLOY — Fareja.AI

> Runbook **proposto** para Docker Compose local e futura homologação. O diretório `docker/` está vazio: não existem `compose.yml`, Dockerfiles nem workflows de CI, e nada foi validado em container (o daemon Docker estava desligado na verificação de 2026-11-18). O provedor de produção está **PENDENTE**.


> Versão anterior arquivada em [archive/pre-fase-1.1/docs/DEPLOY.md](archive/pre-fase-1.1/docs/DEPLOY.md).

---

## Visão geral

Cada runtime roda em container próprio (ADR-03, ver [DECISIONS](DECISIONS.md)), orquestrado por `docker/compose.yml` com três perfis:

| Perfil | Serviços | Uso |
|---|---|---|
| `core` | `postgres`, `redis`, `backend`, `worker`, `frontend` | aplicação sem IA |
| `ai` | `ai-engine` | IA local; exige Ollama no host ou o perfil `ollama` |
| `ollama` | `ollama` | alternativa opcional ao Ollama instalado no Windows |

Há três redes. `edge` liga `frontend` e `backend` e dá saída para a Places API. `internal`, declarada com `internal: true` (sem saída), liga `backend`, `worker`, `postgres`, `redis`, `ai-engine` e `ollama`. `ai_egress` é uma bridge comum só do `ai-engine`, sem porta publicada, para alcançar o Ollama do host; o `worker` entra em `edge` se executar jobs da Places. Só frontend (3100) e backend (3101) publicam porta, e sempre em `127.0.0.1`. Para rodar os apps no host, `docker/compose.dev.yml` publica Postgres (5432) e Redis (6379), também só em `127.0.0.1`.

Comandos planejados, válidos apenas depois que os arquivos existirem:

```bash
docker compose -f docker/compose.yml --profile core --profile ai up -d
docker compose -f docker/compose.yml -f docker/compose.dev.yml up -d postgres redis
docker compose -f docker/compose.yml ps
```

## Ambientes

| Ambiente | Finalidade | Dados | Integrações externas |
|---|---|---|---|
| local | desenvolvimento com Docker Compose; Ollama no host ou no perfil `ollama` | seeds fictícios | chaves Google próprias e restritas, opcionais |
| CI | validação automática a cada push e pull request | descartáveis, criados no job | Places e AI Engine mockados; Ollama nunca chamado |
| homologação | reproduzir produção antes de liberar versão | sem leads reais | sem envio real de mensagem |
| produção | operação com clientes | reais, com backup | só após política de backup, segredos, domínio e ADR-07 aprovados |

Homologação e produção ainda não têm infraestrutura definida; a tabela registra o objetivo de cada uma.

## Pipeline

A CI planejada usa GitHub Actions com jobs disparados pelo caminho alterado:

| Job | Etapas |
|---|---|
| `frontend` | lint, typecheck, test, build |
| `backend` | lint, typecheck, test, `test:int` com Postgres e Redis como containers de serviço |
| `ai_engine` | `ruff check`, `mypy`, `pytest` |
| `contracts` | validação dos JSON Schemas e das duas especificações OpenAPI; diff entre o OpenAPI gerado pelo Nest e o contrato |
| `docker` | `docker compose config` e build das imagens |
| `secrets` | gitleaks |

Nenhuma etapa chama a Places API, o Ollama ou um gateway de mensagens real. Deploy automático para homologação ou produção não faz parte do plano atual e depende da escolha do provedor (NFR-008, NFR-009).

## Configuração no Deploy em containers (provedor a definir)

| Serviço | Imagem base | Perfil | Redes | Porta | Volume | Healthcheck |
|---|---|---|---|---|---|---|
| `postgres` | `postgres:17.12-alpine` | `core` | `internal` | 5432 só via `compose.dev.yml` | `pg_data` | `pg_isready` |
| `redis` | `redis:8.8-alpine`, AOF ligado | `core` | `internal` | 6379 só via `compose.dev.yml` | `redis_data` | `redis-cli ping` |
| `backend` | `node:26-alpine`, multi-stage | `core` | `edge`, `internal` | `127.0.0.1:3101` | — | `GET /v1/health` |
| `worker` | mesma imagem do backend, entrypoint de filas BullMQ | `core` | `internal`, `edge` (jobs da Places) | — | — | a definir junto com o entrypoint |
| `frontend` | `node:26-alpine`, multi-stage | `core` | `edge` | `127.0.0.1:3100` | — | `GET /` |
| `ai-engine` | `python:3.13-slim` | `ai` | `internal`, `ai_egress` | nenhuma | `txtai_indexes` | `GET /health` |
| `ollama` | `ollama/ollama` (tag a fixar) | `ollama` | `internal` | nenhuma | `ollama_models` | a definir |

Os Dockerfiles ficam em `docker/<serviço>/Dockerfile`, com contexto na raiz do repositório, e rodam com usuário não root. Imagens recebem tag versionada; `latest` não é usada em deploy. As migrations rodam como etapa explícita (`pnpm --dir database migrate:deploy`) antes de o backend novo receber tráfego. Limites de CPU e memória por serviço serão definidos após medir o consumo real.

### Serviço `ai-engine` (Python/FastAPI, interno)

O AI Engine roda FastAPI com uvicorn na porta 8000, sem porta publicada; só o backend e o worker o alcançam, por `http://ai-engine:8000`, com `AI_INTERNAL_TOKEN`. Ele não acessa Postgres nem Redis e não tem endpoint de envio de mensagem. O índice txtai persiste no volume `txtai_indexes`, de modo que reiniciar o container não exige reindexar (FR-AI-004). Com Ollama no host, o container usa `http://host.docker.internal:11434`; esse caminho passa pela rede `ai_egress` e precisa ser validado na fundação. Se o perfil `ai` estiver desligado ou o Ollama cair, o backend continua no ar e trata conversas com `HANDOFF` por `AI_UNAVAILABLE`, e a proposta é que o `GET /v1/health` reporte essa situação como `degraded` (a confirmar na implementação do healthcheck).

## App e PWA — pós-MVP

**PENDENTE:** o MVP é uma aplicação web responsiva (NFR-001); empacotamento como PWA instalável ou app de loja não tem requisito nem decisão, e só será avaliado depois que o fluxo principal estiver em uso.

## Notificações push — evolução

**PENDENTE:** push e e-mail pertencem a FR-NOTIF-002, que é Pós-MVP e ainda não tem canal nem provedor escolhido; até lá, o deploy não inclui serviço de push, e as notificações são apenas in-app (FR-NOTIF-001).

## Rollback

1. Identificar a última tag de imagem estável de `backend`, `worker`, `frontend` e `ai-engine`.
2. Voltar as tags no compose (ou no provedor, quando houver) e subir de novo; backend e worker sempre voltam juntos, porque compartilham a imagem.
3. Não reverter migration no rollback comum: como as migrations seguem expand/contract, a versão anterior continua compatível com o schema novo. A etapa de contract só é aplicada depois que a versão nova estiver estável.
4. Se for preciso restaurar dados, usar o backup mais recente de `pg_data`, já testado em restauração. A política de backup (frequência, retenção e local) está **PENDENTE** junto com o provedor.
5. Volumes `txtai_indexes` e `ollama_models` não precisam de rollback; se o índice for incompatível, reindexar a partir de `ai.knowledge_documents`.
6. Registrar o incidente e o `requestId` dos erros que motivaram a volta.

## Checklist antes de publicar

- [ ] `docker compose ps` mostra todos os serviços do perfil saudáveis (NFR-006).
- [ ] Postgres, Redis, AI Engine e Ollama não publicam porta fora de `127.0.0.1`.
- [ ] Nenhum segredo está no Git; gitleaks verde e só arquivos `.example` versionados.
- [ ] Chaves Google com restrição: servidor por IP e Places API; navegador por referenciador e Maps JavaScript API.
- [ ] Volumes `pg_data`, `redis_data` e `txtai_indexes` persistem após reinício.
- [ ] Testes de handoff, opt-out e isolamento por organização verdes.
- [ ] Migrations aplicadas em homologação antes de produção, sem `reset`.
- [ ] `MESSAGING_PROVIDER` vazio em todo ambiente enquanto ADR-07 não for decidido.
- [ ] Backup de produção restaurado com sucesso ao menos uma vez.
- [ ] Imagens com tag versionada e reproduzíveis a partir do commit (NFR-009).
