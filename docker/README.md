# docker/ — orquestração local do Fareja.AI

Base: [plano-fundacao §3.5](../docs/spec/plano-fundacao.md), [DEPLOY](../docs/DEPLOY.md), [ENVIRONMENT](../docs/ENVIRONMENT.md).

| Arquivo | Conteúdo |
|---|---|
| `compose.yml` | serviços, perfis, redes, volumes, healthchecks, logging |
| `compose.dev.yml` | override de dev: publica Postgres e Redis em `127.0.0.1` |
| `backend/Dockerfile` | NestJS; a mesma imagem roda o `worker` (copia `backend/` e `database/`) |
| `frontend/Dockerfile` | Next.js standalone |
| `ai-engine/Dockerfile` | FastAPI + uv, torch CPU, sem download de modelo |
| `whatsapp-gateway/Dockerfile` | gateway WhatsApp (modo simulado), imagem separada do backend |

Os Dockerfiles começaram como rascunho; em 2026-11-18 as imagens `fareja/*:dev` já existem localmente e a stack `core` + `ai` estava de pé (conferido com `docker ps`), mas a CI ainda não buildou nada. O código dos serviços continua em evolução. O contexto de build é a raiz do repositório (o backend precisa de `database/`), filtrado pelo `.dockerignore` da raiz.

<!-- atalhos-raiz -->
## ⚡ Atalhos da raiz

Da raiz do repositório (o `package.json` da raiz só tem atalhos; lista completa no [README principal](../README.md#raiz-orquestração)):

| Comando | O que faz |
| --- | --- |
| `pnpm run docker:up` | Stack completo (perfis core + ai) com build |
| `pnpm run docker:stop` · `pnpm run docker:ps` · `pnpm run docker:logs` | Parar · estado · logs |
| `pnpm run db:up` · `pnpm run db:stop` | Só Postgres e Redis (apps no host) |

## Antes de tudo: o `.env` da raiz

```powershell
Copy-Item .env.example .env   # depois troque POSTGRES_PASSWORD (e a senha em DATABASE_URL), gere AI_INTERNAL_TOKEN e SESSION_SECRET
```

O Compose só lê sozinho o `.env` da pasta do compose (`docker/`). Para usar o `.env` da raiz, **todo comando leva `--env-file .env`** e roda a partir da raiz. Sem ele, o compose para com `required variable POSTGRES_PASSWORD is missing`. (Os comandos do plano §5 não trazem `--env-file`; esta é a forma que funciona.)

`DATABASE_URL`, `REDIS_URL` e `AI_ENGINE_URL` do `.env` apontam para `localhost` (apps no host). Dentro dos containers o compose monta as URLs com os nomes da rede (`postgres`, `redis`, `ai-engine`). A senha do Postgres precisa ser URL-safe.

## Comandos

```powershell
# Só Postgres + Redis, publicados em 127.0.0.1 (apps rodando no host, test:int, prisma)
docker compose --env-file .env -f docker/compose.yml -f docker/compose.dev.yml up -d --wait postgres redis

# Aplicação sem IA
docker compose --env-file .env -f docker/compose.yml --profile core up -d --build

# Aplicação com IA (Ollama do Windows)
docker compose --env-file .env -f docker/compose.yml --profile core --profile ai up -d --build

# Com Ollama em container (defina OLLAMA_BASE_URL=http://ollama:11434 no .env)
docker compose --env-file .env -f docker/compose.yml --profile core --profile ai --profile ollama up -d

# Estado, logs, parar
docker compose --env-file .env -f docker/compose.yml ps
docker compose --env-file .env -f docker/compose.yml logs -f backend worker
docker compose --env-file .env -f docker/compose.yml --profile core --profile ai --profile ollama down   # mantém volumes

# Validar sem subir nada
docker compose --env-file .env.example -f docker/compose.yml -f docker/compose.dev.yml --profile core --profile ai --profile ollama config -q
```

Serviços chamados pelo nome (`up postgres redis`) sobem mesmo sem `--profile`. No `down`, passe os mesmos perfis que estavam ativos, senão os containers desses perfis ficam de pé.

Migrations não rodam no `up`: são etapa explícita (`pnpm --dir backend db:migrate`) com o override de dev ativo, antes de o backend novo receber tráfego.

### Resetar só os volumes de dev (intencional, destrutivo)

Apaga o banco, as filas e o índice txtai **locais** deste projeto. Nunca use `docker volume prune` nem `docker system prune`: esta máquina guarda volumes de outros projetos.

```powershell
docker compose --env-file .env -f docker/compose.yml --profile core --profile ai --profile ollama down
docker volume ls --filter name=fareja_            # confira a lista antes
docker volume rm fareja_pg_data fareja_redis_data # escolha só os que quer zerar; fareja_ollama_models guarda modelos baixados
```

## Topologia

| Serviço | Perfil | Imagem | Redes | Porta no host | Volume | Healthcheck |
|---|---|---|---|---|---|---|
| postgres | core | `postgres:17.12-alpine` | internal (+ `dev_ports` no override) | só dev: `127.0.0.1:5432` | `pg_data` | `pg_isready` |
| redis | core | `redis:8.8-alpine` (AOF, `noeviction`) | internal (+ `dev_ports` no override) | só dev: `127.0.0.1:6379` | `redis_data` | `redis-cli ping` |
| backend | core | `fareja/backend:dev` | edge, internal | `127.0.0.1:3101` | — | `GET /v1/health` |
| worker | core | `fareja/backend:dev` (`node dist/worker.js`) | edge, internal | — | — | a definir com o entrypoint |
| frontend | core | `fareja/frontend:dev` | edge | `127.0.0.1:3100` | — | `GET /` |
| ai-engine | ai | `fareja/ai-engine:dev` | internal, ai_egress | — | `txtai_indexes` → `/data/txtai` | `GET /health` |
| whatsapp-gateway | whatsapp | `fareja/whatsapp-gateway:dev` (`read_only`, `tmpfs /tmp`) | internal | — | `whatsapp_sessions` → `/data` | `GET :3100/health` |
| ollama | ollama | `ollama/ollama:0.40.16` | internal | — | `ollama_models` | `ollama list` |

- Projeto fixo `name: fareja`: containers `fareja-<serviço>-1`, volumes e redes `fareja_*`.
- `internal` tem `internal: true`: sem saída para a internet nem para o host.
- `edge` é bridge comum (saída para a Places API); `ai_egress` é bridge comum só do ai-engine, para chegar ao Ollama do host via `host.docker.internal` (com `extra_hosts: host-gateway`).
- `depends_on` com `service_healthy`: backend e worker esperam Postgres e Redis; frontend espera o backend. O backend **não** depende do ai-engine (outro perfil; IA fora = `degraded`). Por isso `GET /v1/health` precisa responder 2xx em `degraded`, senão o frontend não sobe só com `core`.
- Apps rodam sem root, com `no-new-privileges` e `cap_drop: ALL`.

### Diagrama de topologia

Quem está em qual rede, o que é publicado no host e quais volumes existem. Linha tracejada = só com o override de dev ou só com o perfil indicado.

```mermaid
flowchart LR
  user["Navegador<br/>no Windows"]
  winollama["Ollama do Windows<br/>127.0.0.1:11434"]
  places["Internet<br/>Google Places API"]

  subgraph edge["rede edge - bridge comum"]
    frontend["frontend<br/>:3100"]
    backend["backend<br/>:3101"]
    worker["worker<br/>BullMQ"]
  end

  subgraph internal["rede internal - internal true, sem saida"]
    postgres[("postgres<br/>:5432")]
    redis[("redis<br/>:6379")]
    gateway["whatsapp-gateway<br/>:3102 - perfil whatsapp"]
    ollama["ollama<br/>:11434 - perfil ollama"]
    aieng["ai-engine<br/>:8000 - perfil ai"]
  end

  subgraph aiegress["rede ai_egress - bridge comum, so ai-engine"]
    aieng_eg["ai-engine<br/>mesmo container"]
  end

  subgraph devports["rede dev_ports - so no override de dev"]
    dp["ponte de publicacao<br/>postgres e redis"]
  end

  user -->|"127.0.0.1:3100"| frontend
  user -->|"127.0.0.1:3101"| backend
  backend --> postgres
  backend --> redis
  worker --> postgres
  worker --> redis
  backend -->|"http://ai-engine:8000"| aieng
  aieng -.-> aieng_eg
  aieng_eg -->|"host.docker.internal"| winollama
  aieng -.->|"OLLAMA_BASE_URL=http://ollama:11434"| ollama
  gateway --> redis
  gateway -->|"BACKEND_INTERNAL_URL"| backend
  worker -->|"jobs de prospeccao"| places
  postgres -.-> dp
  redis -.-> dp
  dp -.->|"dev: 127.0.0.1:5432 e 6379"| user

  postgres --- v1[/"fareja_pg_data"/]
  redis --- v2[/"fareja_redis_data"/]
  aieng --- v3[/"fareja_txtai_indexes - /data/txtai"/]
  ollama --- v4[/"fareja_ollama_models"/]
  gateway --- v5[/"fareja_whatsapp_sessions - /data"/]
```

Leituras importantes (confirmadas em `compose.yml`):

- backend e worker pertencem a **duas** redes (`edge` + `internal`): `edge` dá saída à internet (Places), `internal` dá acesso a Postgres, Redis e ai-engine.
- frontend fica só em `edge`: não enxerga Postgres, Redis nem ai-engine.
- ai-engine é o único em `ai_egress`; é o único caminho até o Ollama do host (ver matriz abaixo).
- Portas publicadas no host: **somente** `127.0.0.1:3100` (frontend) e `127.0.0.1:3101` (backend). Com `compose.dev.yml` somam-se `127.0.0.1:5432` e `127.0.0.1:6379`. Nada em `0.0.0.0`; a CI checa isso.
- Incerteza: o desenho mostra `gateway -> backend` pela variável `BACKEND_INTERNAL_URL`. O sentido inverso (backend chamando o gateway) não tem URL no `compose.yml`; depende do código do backend com `MESSAGING_PROVIDER=whatsapp_gateway` e não foi verificado aqui.

### Perfis: o que subir e quando

```mermaid
flowchart TD
  core["core<br/>postgres, redis, backend, worker, frontend"]
  ai["ai<br/>ai-engine"]
  wa["whatsapp<br/>whatsapp-gateway"]
  ol["ollama<br/>ollama em container"]
  core --> ai
  core --> wa
  ai -.->|"alternativa ao Ollama do Windows"| ol
```

| Objetivo | Perfis | Observação |
|---|---|---|
| Apps no host (`pnpm dev`, `test:int`, prisma) | nenhum; `up postgres redis` pelo nome + `compose.dev.yml` | publica 5432/6379 em 127.0.0.1 |
| Aplicação sem IA | `core` | backend responde `degraded` no health; frontend sobe normalmente |
| Aplicação completa (padrão de trabalho) | `core` + `ai` | ai-engine usa o Ollama do Windows |
| IA com Ollama em container | `core` + `ai` + `ollama` | defina `OLLAMA_BASE_URL=http://ollama:11434`; o volume começa sem modelos (ver seção abaixo) |
| Testar o gateway simulado | `core` + `whatsapp` | só `internal`, sem porta, sem saída; não está nos comandos de exemplo e a CI ainda não o valida em `config` |

Efeitos do override `compose.dev.yml` (nunca fora da máquina local):

| Serviço | Muda |
|---|---|
| backend e worker | `NODE_ENV=development` (era `production`); exigem `DEV_OWNER_EMAIL` e `DEV_OWNER_PASSWORD` (login do dono fictício, rota `simulated-inbound`, `/v1/docs-json`) |
| postgres | entra também em `dev_ports`; publica `127.0.0.1:${POSTGRES_HOST_PORT:-5432}:5432` |
| redis | entra também em `dev_ports`; publica `127.0.0.1:${REDIS_HOST_PORT:-6379}:6379` |

### Dependências de inicialização e healthchecks

```mermaid
flowchart TD
  pg["postgres<br/>pg_isready<br/>5s, 10 retries, start 10s"]
  rd["redis<br/>redis-cli ping<br/>5s, 10 retries"]
  be["backend<br/>GET 127.0.0.1:3101/v1/health<br/>10s, 6 retries, start 30s"]
  wk["worker<br/>sem healthcheck"]
  fe["frontend<br/>GET 127.0.0.1:3100/<br/>10s, 6 retries, start 20s"]
  ai["ai-engine<br/>GET 127.0.0.1:8000/health via python<br/>10s, 6 retries, start 30s"]
  gw["whatsapp-gateway<br/>GET 127.0.0.1:3102/health<br/>10s, 6 retries, start 15s"]
  ol["ollama<br/>ollama list<br/>15s, 5 retries, start 20s"]

  pg -->|"service_healthy"| be
  rd -->|"service_healthy"| be
  pg -->|"service_healthy"| wk
  rd -->|"service_healthy"| wk
  be -->|"service_healthy"| fe
  rd -->|"service_healthy"| gw
  be -.->|"sem depends_on: IA fora = degraded"| ai
  ai -.->|"sem depends_on"| ol
```

O que significa "healthy" em cada um:

| Serviço | Considerado saudável quando |
|---|---|
| postgres | `pg_isready` aceita conexão no banco configurado |
| redis | responde `PONG` |
| backend | `GET /v1/health` retorna 2xx. **Também em `degraded`** (ai-engine fora): senão o frontend nunca sobe só com `core` |
| worker | não há healthcheck; o `ps` mostra apenas `Up` (critério ainda a definir com o entrypoint) |
| frontend | `GET /` responde |
| ai-engine | `GET /health` responde (não prova que o Ollama está acessível) |
| whatsapp-gateway | `GET /health` na porta 3102 |
| ollama | `ollama list` executa |

Nota: o worker, sem healthcheck, conta como pronto assim que o container inicia (comportamento esperado do `up --wait`, não testado aqui).

### Fluxo de uma requisição

```mermaid
sequenceDiagram
  autonumber
  participant B as Navegador
  participant F as frontend 3100
  participant K as backend 3101
  participant P as postgres
  participant R as redis
  participant W as worker
  participant A as ai-engine 8000
  participant O as Ollama do Windows
  participant G as whatsapp-gateway

  B->>F: GET pagina (HTML e JS)
  F-->>B: bundle Next.js com NEXT_PUBLIC_API_URL
  B->>K: chamada de API em localhost:3101 com X-Request-ID
  K->>P: consulta e escrita (DATABASE_URL)
  K->>R: enfileira job BullMQ (REDIS_URL)
  R-->>W: worker consome a fila
  W->>P: grava resultado
  K->>A: HTTP com AI_INTERNAL_TOKEN e X-Request-ID
  A->>O: host.docker.internal via rede ai_egress
  O-->>A: resposta do modelo
  A-->>K: resultado ou erro
  K-->>B: resposta JSON ou ProblemDetails
  Note over K,G: gateway simulado, somente rede internal
  K->>G: pedido de envio assinado (simulado)
  G->>R: usa o Redis
  G->>K: callback com BACKEND_CALLBACK_TOKEN
```

Pontos a ter em mente:

- O navegador fala **direto** com o backend em `localhost:3101`: `NEXT_PUBLIC_API_URL` é embutido no bundle e `localhost` de dentro do container do frontend não alcançaria o backend. Chamadas feitas no servidor do Next (SSR) precisariam de outra URL; não verificado.
- Se o ai-engine ou o Ollama cair, o backend continua respondendo (`degraded`); só as funções de IA falham.
- Os passos 13 a 15 (gateway) são o desenho esperado a partir das variáveis do compose; não foram executados. O backend não tem URL do gateway no compose.
- O ai-engine não recebe URL de Postgres nem de Redis no compose; guarda só índices txtai em disco.

### Ollama do host: matriz verificada (2026-11-18)

Ollama do Windows escutando só em `127.0.0.1:11434` (`OLLAMA_HOST` não definido). Teste com `curlimages/curl` em `http://host.docker.internal:11434/api/tags`:

| Rede do container | `--add-host host.docker.internal:host-gateway` | Resultado |
|---|---|---|
| bridge comum (formato `ai_egress`) | sim | **200** |
| bridge comum | não | **200** (Docker Desktop já resolve o nome) |
| `internal: true` | sim | falha: conexão recusada (curl 7) |
| `internal: true` | não | falha: DNS não resolve (curl 28) |
| `fareja_internal` + bridge comum (mesmo formato do ai-engine; `fareja_ai_egress` em si não foi criado) | sim | **200** |

O Docker Desktop encaminha `host.docker.internal` para o loopback do Windows, então **não é preciso** mudar `OLLAMA_HOST` nem expor o Ollama em `0.0.0.0`.

## Pipeline de build das imagens

Contexto de build = raiz do repositório (`context: ..`), filtrado pelo `.dockerignore`. Todas as imagens têm estágio de build separado do runtime e rodam sem root. Tamanhos locais (`docker images`, 2026-11-18): backend 825 MB, frontend 311 MB, ai-engine 1.86 GB, whatsapp-gateway 346 MB.

```mermaid
flowchart TD
  ctx["Contexto: raiz do repo<br/>menos o que o .dockerignore exclui"]

  subgraph be["backend e worker: mesma imagem"]
    b1["base: node 26 alpine<br/>npm install -g pnpm 11.3.0<br/>sem corepack no Node 25+"]
    b2["build: install, db:generate e build do database<br/>depois install, db:generate, build e prune prod do backend"]
    b3["runtime: node 26 alpine<br/>copia dist e node_modules<br/>USER node, EXPOSE 3101<br/>CMD node dist/main.js"]
    b1 --> b2 --> b3
  end

  subgraph fe["frontend"]
    f1["base: node 26 alpine + pnpm 11.3.0"]
    f2["build: pnpm install --frozen-lockfile<br/>ARG NEXT_PUBLIC_API_URL, DATA_SOURCE,<br/>GOOGLE_MAPS_API_KEY, GOOGLE_MAPS_MAP_ID<br/>pnpm build"]
    f3["runtime: .next/standalone + static + public<br/>USER node, EXPOSE 3100<br/>CMD node server.js"]
    f1 --> f2 --> f3
  end

  subgraph ai["ai-engine"]
    a1["build: python 3.13 slim + uv 0.11.21<br/>uv sync --frozen --no-dev<br/>torch CPU do indice pytorch-cpu"]
    a2["runtime: python 3.13 slim<br/>usuario app uid 10001<br/>HF_HUB_OFFLINE=1, sem modelo na imagem<br/>uvicorn na porta 8000"]
    a1 --> a2
  end

  subgraph gw["whatsapp-gateway"]
    g1["build: node 26 alpine + pnpm 11.3.0<br/>install, build, prune --prod"]
    g2["runtime: node 26 alpine<br/>USER node, EXPOSE 3100<br/>CMD node dist/src/main.js"]
    g1 --> g2
  end

  ctx --> be
  ctx --> fe
  ctx --> ai
  ctx --> gw
```

- Copiar só `package.json` e o lockfile antes do código mantém a camada de `install` em cache.
- Backend: o `database/` (Prisma) é buildado primeiro e levado para o runtime junto com `backend/`; no runtime ficam só `dist` e dependências de produção. O worker usa a mesma imagem com `command: node dist/worker.js`.
- Frontend: `NEXT_PUBLIC_*` viram parte do bundle no build; **mudar valor exige rebuild** (`--build`). São públicos por definição, nunca segredo. `NEXT_PUBLIC_DATA_SOURCE=api` usa o backend real, `mock` usa dados fictícios rotulados.
- ai-engine: sem download de modelo no build nem em runtime; LLM e embeddings vêm do Ollama.
- Gateway: com `MESSAGING_MODE=simulated` o módulo baileys nem é carregado.

## WhatsApp real (override `compose.whatsapp-real.yml`)

O compose base mantém o gateway simulado e sem saída para a internet. O override liga o modo `baileys` com
`WA_REAL_SESSION_ENABLED`, põe o gateway na rede `wa_egress` (sem porta publicada) e passa `MESSAGING_PROVIDER=whatsapp_gateway`,
`GATEWAY_URL=http://whatsapp-gateway:3102` e os segredos compartilhados ao backend **e ao worker** (o worker envia as campanhas):

```powershell
pnpm run docker:up:whatsapp-real
```

Passo a passo (segredos, pareamento, backup do volume `whatsapp_sessions`, quedas): [`docs/runbooks/whatsapp-real.md`](../docs/runbooks/whatsapp-real.md).

## Fluxo das variáveis de ambiente

```mermaid
flowchart LR
  envfile[".env da raiz<br/>copiado de .env.example<br/>fora do git e do build"]
  flag["--env-file .env<br/>interpolacao do compose"]
  compose["docker/compose.yml<br/>environment e build args"]
  cont["env dos containers<br/>em runtime"]
  img["imagens<br/>sem segredos"]
  bundle["bundle do frontend<br/>so NEXT_PUBLIC_* publicos"]

  envfile --> flag --> compose
  compose -->|"DATABASE_URL, REDIS_URL, AI_ENGINE_URL com nomes de servico"| cont
  compose -->|"build args publicos"| bundle
  bundle --> img
  envfile -.->|"nunca copiado: .dockerignore exclui .env"| img
```

- O `.env` da raiz serve a dois usos: apps no host (URLs com `localhost`) e interpolação do compose. Dentro dos containers o compose **sobrescreve** `DATABASE_URL`, `REDIS_URL` e `AI_ENGINE_URL` com `postgres`, `redis` e `ai-engine`.
- Segredos (`POSTGRES_PASSWORD`, `AI_INTERNAL_TOKEN`, `SESSION_SECRET`, tokens do gateway) entram só como variável de ambiente em runtime. Não existem em `ARG` nem em camadas de imagem; os únicos `ARG` do usuário são os quatro `NEXT_PUBLIC_*`. `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` vai para o navegador, então precisa ser chave restrita por referrer. O `DATABASE_URL` fictício do estágio de build do backend é só para o `prisma generate`.
- Obrigatórias: `POSTGRES_PASSWORD` (`:?` no compose); `DEV_OWNER_EMAIL` e `DEV_OWNER_PASSWORD` só com o override de dev.
- Logs: veja a seção seguinte. O `X-Request-ID` atravessa navegador, backend e ai-engine (requisito para os apps, ainda não implementado).

## Logs

- Driver `json-file` com rotação em todos os serviços: `max-size: 10m`, `max-file: 5` (no máximo ~50 MB por container).
- Apps escrevem JSON estruturado em stdout, um evento por linha, com `level`, `msg`, `requestId` e contexto mínimo. O backend deve ler ou gerar `X-Request-ID`, devolvê-lo no response e repassá-lo ao ai-engine; o mesmo id deve aparecer em `ProblemDetails` (requisito para os apps, ainda não implementado).
- Nunca logar segredo (`AI_INTERNAL_TOKEN`, chave Google, `SESSION_SECRET`, `DATABASE_URL` com senha) nem PII desnecessária (telefone, conteúdo de mensagem). Identificar por id.
- `LOG_LEVEL=info` por padrão; `debug` só localmente.

## Ollama em container (perfil `ollama`)

**PENDENTE:** perfil não executado (container, healthcheck `ollama list` e receita abaixo não validados). O container fica só na rede `internal` e não baixa modelos. Para popular o volume, use um container temporário com saída e o mesmo volume, e remova depois:

```powershell
docker run -d --name fareja-ollama-pull -v fareja_ollama_models:/root/.ollama ollama/ollama:0.40.16
docker exec fareja-ollama-pull ollama pull <modelo>   # modelo PENDENTE de avaliação
docker rm -f fareja-ollama-pull
```

## Postura de segurança

```mermaid
flowchart TD
  host["Host Windows<br/>so 127.0.0.1:3100 e 3101"]
  edge["edge: frontend, backend, worker<br/>saida p/ Places API"]
  internal["internal: internal true<br/>postgres, redis, ai-engine, gateway, ollama<br/>sem internet, sem host"]
  egress["ai_egress: so ai-engine<br/>unico caminho ao Ollama do host"]
  host --> edge
  edge --> internal
  internal --> egress
```

| Controle | Onde |
|---|---|
| Rede `internal: true` para dados, IA e gateway | postgres, redis, ai-engine, gateway, ollama |
| Saída à internet só onde é preciso | `edge` (backend e worker, Places) e `ai_egress` (somente ai-engine, para o host) |
| Sem porta publicada além de 3100/3101, sempre em 127.0.0.1 | `compose.yml`; override de dev acrescenta 5432/6379 também em 127.0.0.1 |
| `no-new-privileges` e `cap_drop: ALL` | backend, worker, frontend, ai-engine, gateway (não aplicado a postgres, redis e ollama) |
| Processos sem root | `USER node` (Node) e `app` uid 10001 (ai-engine) |
| Sistema de arquivos somente leitura | só o gateway (`read_only` + `tmpfs /tmp`; sessões em `/data`) |
| Segredos fora das imagens | `.dockerignore` e env em runtime; `gitleaks` na CI |
| Gateway simulado | sem saída, sem porta; envio real exige aprovação e `WA_REAL_SESSION_ENABLED=true` (comentário do compose) |

Lacunas conscientes: postgres, redis e ollama usam as imagens oficiais sem `cap_drop`/`no-new-privileges` (não avaliado se funcionam com isso); `read_only` não vale para os apps Node/Python.

## CI (`.github/workflows/ci.yml`)

**Status: a CI ainda não foi executada.** Nenhuma etapa chama Places, Ollama ou mensageria real, e nenhum segredo de produção é usado. Etapas marcadas `[script planejado]` dependem de scripts que podem não existir ainda.

```mermaid
flowchart TD
  trig["push em main<br/>ou pull_request"]
  ch["changes<br/>dorny/paths-filter"]
  fe["frontend<br/>lint, typecheck, test, build"]
  db["database<br/>prisma validate, test"]
  be["backend<br/>postgres 17 e redis 8 como services<br/>lint, typecheck, test, migrate, test:int"]
  aie["ai_engine<br/>ruff, mypy, pytest"]
  ct["contracts<br/>JSON Schema e OpenAPI 3.1"]
  dk["docker<br/>compose config, portas so em 127.0.0.1,<br/>build das imagens se houver lockfiles"]
  sec["secrets<br/>gitleaks no historico completo"]
  trig --> ch
  trig --> sec
  ch --> fe
  ch --> db
  ch --> be
  ch --> aie
  ch --> ct
  ch --> dk
```

- Os jobs só rodam quando o caminho relacionado muda (`docker/**`, `.dockerignore`, `.env.example` e o código dos apps disparam o job `docker`). `secrets` roda sempre.
- O job `docker` valida `config -q` com e sem override de dev (perfis `core`, `ai`, `ollama`; o perfil `whatsapp` não está nessa lista) e exige, via `jq`, que toda porta publicada esteja em `127.0.0.1`. O build das imagens (`core` + `ai`, sem `whatsapp`) só roda se existirem os lockfiles de backend e frontend.
- Execuções antigas da mesma ref são canceladas (`concurrency`).

## Troubleshooting (Windows)

- **`required variable POSTGRES_PASSWORD is missing`**: faltou `--env-file .env` ou o comando não rodou da raiz.
- **Porta 5432/6379/3100/3101 ocupada** (outro projeto, Supabase local): `netstat -ano | findstr :5432`. Pare o outro container ou troque `POSTGRES_HOST_PORT`/`REDIS_HOST_PORT` no `.env` (e a porta em `DATABASE_URL`/`REDIS_URL`). Em 2026-11-18 as quatro estavam livres.
- **Porta publicada mas fechada**: container ligado só a uma rede `internal: true` não publica porta (o binding aparece em `docker inspect`, mas nada escuta). Por isso o override de dev acrescenta a rede `dev_ports`.
- **ai-engine sem Ollama**: confira `ollama serve` no Windows e `curl http://127.0.0.1:11434/api/tags` no host; dentro da rede: `docker run --rm --network fareja_ai_egress curlimages/curl:8.11.1 -sS http://host.docker.internal:11434/api/tags`.
- **Git Bash reescrevendo caminhos** (`/data` vira `C:/Program Files/Git/data`): use PowerShell ou `MSYS_NO_PATHCONV=1`.
- **Scripts/Dockerfiles com CRLF** (`/bin/sh^M`): o `.gitattributes` força LF; para arquivos já baixados, `git add --renormalize .`.
- **Build lento ou contexto enorme**: o `.dockerignore` exclui `node_modules`, `.venv`, `.next` e `docs/` (exceto `docs/contracts`). Confira se nada novo pesado entrou na raiz.
