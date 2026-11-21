# ENVIRONMENT — Fareja.AI

> Catálogo de variáveis **propostas**; nenhum segredo real aparece aqui. Ainda não existem `.env.example`, `docker/compose.yml` nem Dockerfiles no repositório: a lista abaixo vem da seção 4 do [plano da fundação](spec/plano-fundacao.md) e deve ser conferida quando esses arquivos forem criados.


> Versão anterior arquivada em [archive/pre-fase-1.1/docs/ENVIRONMENT.md](archive/pre-fase-1.1/docs/ENVIRONMENT.md).

---

## Visão geral

A configuração fica em três arquivos, um por consumidor: `.env` na raiz (lido pelo Docker Compose, pelo backend e pelo worker), `frontend/.env.local` (lido pelo Next.js) e `ai_engine/.env` (lido pelo AI Engine). Só os arquivos `.example` de cada um entram no Git; os arquivos reais ficam no `.gitignore`, e na CI os valores vêm de variáveis do workflow. O navegador recebe apenas variáveis com prefixo `NEXT_PUBLIC_`, que por definição são públicas e nunca devem conter segredo.

Variáveis de autenticação de usuário (segredo de sessão, credenciais de provedor) não estão listadas porque o provedor de identidade ainda não foi escolhido.

## Variáveis

| Variável | Arquivo | Serviço | Obrigatória | Valor seguro de desenvolvimento | Observação |
|---|---|---|---|---|---|
| `POSTGRES_USER` | `.env` | postgres (container) | sim | `fareja` | cria o usuário na primeira inicialização do volume `pg_data` |
| `POSTGRES_PASSWORD` | `.env` | postgres (container) | sim | `<senha-local>` | segredo local; nunca reutilizar fora do desenvolvimento |
| `POSTGRES_DB` | `.env` | postgres (container) | sim | `fareja` | deve coincidir com o banco de `DATABASE_URL` |
| `DATABASE_URL` | `.env` | backend, worker | sim | `postgresql://fareja:<senha-local>@postgres:5432/fareja` | nomes ilustrativos; com apps no host, trocar `postgres` por `localhost` |
| `REDIS_URL` | `.env` | backend, worker | sim | `redis://redis:6379/0` | filas BullMQ e cache |
| `AI_ENGINE_URL` | `.env` | backend, worker | sim | `http://ai-engine:8000` | só na rede interna Docker |
| `AI_INTERNAL_TOKEN` | `.env` e `ai_engine/.env` | backend, worker, ai-engine | sim | `<gerado localmente>` | mesmo valor nos dois arquivos; ver runbook abaixo |
| `PLACES_PROVIDER` | `.env` | backend, worker | não | vazio | `osm` = OpenStreetMap (Nominatim + Overpass), gratuito e sem chave, ignora a chave do Google; `google` = Places com a mesma trava; `simulated` = fictícia; `maps_scraper` = coleta automatizada do Google Maps pelo serviço local (não oficial, FR-PROS-008); vazio = regra antiga (FR-PROS-007) |
| `OVERPASS_URL` | `.env` | backend, worker | não | `https://overpass-api.de/api/interpreter` | endpoint Overpass; trocar por instância própria se o volume crescer |
| `MAPS_SCRAPER_URL` | `.env` | backend, worker | com `PLACES_PROVIDER=maps_scraper` | vazio (`http://127.0.0.1:8791` no host; compose: `http://maps-scraper:8791`) | serviço local `backend/gateways/maps-scraper` (FR-PROS-008); coleta **não oficial** do Google Maps |
| `MAPS_SCRAPER_TOKEN` | `.env` | backend, worker, maps-scraper (`SCRAPER_API_KEY`) | com `PLACES_PROVIDER=maps_scraper` | `<gerado localmente>` | ≥ 32 caracteres; o serviço não sobe sem ele e exige `X-API-Key` em toda rota |
| `MAPS_SCRAPER_DAILY_SEARCHES` | `.env` | backend, worker | não | `6` | buscas por dia por organização (fuso de São Paulo) |
| `MAPS_SCRAPER_MAX_RESULTS` | `.env` | backend, worker | não | `40` | empresas por busca |
| `MAPS_SCRAPER_MIN_INTERVAL_MINUTES` | `.env` | backend, worker | não | `5` | intervalo mínimo entre buscas, no servidor inteiro (1 busca por vez sempre) |
| `MAPS_SCRAPER_BLOCK_COOLDOWN_HOURS` | `.env` | backend, worker | não | `6` | pausa de novas buscas depois de captcha/bloqueio do Google |
| `MAPS_SCRAPER_NEIGHBORHOOD_MODE` | `.env` | backend, worker | não | `false` | `true` libera o modo "bairro a bairro" (bairros do OpenStreetMap) |
| `MAPS_SCRAPER_MAX_NEIGHBORHOODS` · `MAPS_SCRAPER_JOB_TIMEOUT_S` · `MAPS_SCRAPER_POLL_MS` | `.env` | backend, worker | não | `8` · `600` · `3000` | bairros por busca, tempo máximo do job no motor (s), intervalo do polling (ms) |
| `SCRAPER_ALLOWED_HOSTS` | compose | maps-scraper | não | `maps-scraper` | nomes aceitos no cabeçalho Host além de localhost |
| `GOOGLE_PLACES_API_KEY` | `.env` | backend, worker | só para busca real | vazio | chave de servidor; testes usam Places mockada |
| `PLACES_REAL_CALLS_ENABLED` | `.env` | backend, worker | não | `false` | trava da Places real: só com chave **e** `true` (Fase 1.3, `places.md` §0) |
| `PLACES_CONTENT_TTL_HOURS` | `.env` | backend, worker | não | `24` | prazo do conteúdo da Places (máx. 720); job de retenção apaga o vencido. Não vale para o OpenStreetMap (ODbL): conteúdo `osm:` fica, revalidado em 30 dias. Vale também para o conteúdo do Google Maps coletado por `maps_scraper` |
| `PROSPECTING_MAX_CALLS_PER_SEARCH` | `.env` | backend | sim | `8` | teto por busca (8 = geocode + 1ª página dos 7 pontos); o contrato aceita no máximo 21 |
| `PROSPECTING_MAX_RESULTS_PER_SEARCH` | `.env` | backend, worker | não | `80` | teto de resultados (1–420), aplicado antes de gastar mais páginas |
| `PROSPECTING_DAILY_CALL_LIMIT` | `.env` | backend, worker | sim | `50` | teto diário por organização (FR-PROS-002) |
| `PROSPECTING_STALE_RUN_MINUTES` | `.env` | worker | não | `15` | encerra execução presa sem progresso |
| `WEB_ORIGIN` | `.env` | backend | sim | `http://localhost:3100` | origem permitida no CORS |
| `LOG_LEVEL` | `.env` | backend, worker | não | `info` | `debug` apenas localmente |
| `MESSAGING_PROVIDER` | `.env` | backend, worker | não | vazio | **PENDENTE** (ADR-07); vazio significa nenhum envio real |
| `NEXT_PUBLIC_API_URL` | `frontend/.env.local` | frontend | sim | `http://localhost:3101` | o cliente acrescenta `/v1` |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | `frontend/.env.local` | frontend | para o mapa | vazio | chave de navegador, pública e restrita |
| `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID` | `frontend/.env.local` | frontend | para o mapa | vazio | Map ID configurado no Google Cloud |
| `OLLAMA_BASE_URL` | `ai_engine/.env` | ai-engine | sim | `http://host.docker.internal:11434` | ver seção Ollama e txtai |
| `OLLAMA_MODEL` | `ai_engine/.env` | ai-engine | sim | **PENDENTE** | modelo ainda não avaliado em pt-BR |
| `OLLAMA_EMBED_MODEL` | `ai_engine/.env` | ai-engine | depende do spike | **PENDENTE** | só existe se o spike escolher embeddings via Ollama |
| `TXTAI_INDEX_PATH` | `ai_engine/.env` | ai-engine | sim | `/data/txtai` (ilustrativo) | caminho montado no volume `txtai_indexes` |
| `PROMPT_TEMPLATE` | `ai_engine/.env` (host) · `.env` (compose) | ai-engine | não | `legacy` | `legacy` = prompt fixo; `universal` = template `universal@N` com o perfil da empresa (agent-config **ativo**, Configurações → Empresa → Ativação do agente). Só com `universal` o perfil entra no prompt. Fica `legacy` até a medição ao vivo; o modo em uso aparece em Agente IA (`GET /v1/ai/status` → `prompt_template`). Valor vazio derruba o engine (o compose sempre manda literal) |
| `LOW_CONFIDENCE_THRESHOLD` | idem | ai-engine | não | `0.6` | confiança abaixo disso marca `LOW_CONFIDENCE` no engine (o backend decide com `AI_CONFIDENCE_THRESHOLD_DEFAULT`) |
| `OLLAMA_CHAT_TIMEOUT_S` · `OLLAMA_EMBED_TIMEOUT_S` · `OLLAMA_HEALTH_TIMEOUT_S` | idem | ai-engine | não | `120` · `60` · `3` | segundos; o chat precisa ficar abaixo de `AI_ENGINE_TIMEOUT_MS` do backend |
| `OLLAMA_NUM_CTX` | idem | ai-engine | não | `8192` | contexto fixo do modelo de chat |
| `INDEX_PLAYBOOKS_ON_STARTUP` | idem | ai-engine | não | `true` | indexa os playbooks em segundo plano ao subir; falha não impede o boot |
| `AI_ENGINE_TIMEOUT_MS` | `.env` | backend, worker | não | `150000` | timeout por chamada ao AI Engine (ms); acima de `OLLAMA_CHAT_TIMEOUT_S` |
| `AI_CONFIDENCE_THRESHOLD_DEFAULT` | `.env` | backend, worker | não | `0.7` | limiar do motor de decisão quando `app_settings.ai_confidence_threshold` é nulo |
| `SESSION_TTL_HOURS` | `.env` | backend | não | `168` | validade da sessão (1–720 h) |
| `NEXT_PUBLIC_DATA_SOURCE` | `frontend/.env.local` | frontend | não | `api` | `api` = backend real; `mock` = demonstração com dados fictícios. **Sem a variável o app sobe em mock**, com a faixa "Modo demonstração" no topo de toda tela |

Não há variável de endereço para prospecção: ela é um módulo do backend (ADR-04, ver [DECISIONS](DECISIONS.md)), não um serviço separado, e usa apenas a chave e os tetos acima.

### Raiz — `.env` (compose, backend e worker)

O `.env` da raiz é copiado de `.env.example` e alimenta tanto a interpolação do `docker/compose.yml` quanto o processo do backend e o do worker, que usam a mesma imagem. Exemplo de `.env.example` planejado, sem valor real (a fonte de verdade atual é o próprio [`.env.example`](../.env.example), organizado por programa):

```dotenv
POSTGRES_USER=fareja
POSTGRES_PASSWORD=<senha-local>
POSTGRES_DB=fareja
DATABASE_URL=postgresql://fareja:<senha-local>@postgres:5432/fareja
REDIS_URL=redis://redis:6379/0
AI_ENGINE_URL=http://ai-engine:8000
AI_INTERNAL_TOKEN=
PLACES_PROVIDER=
OVERPASS_URL=https://overpass-api.de/api/interpreter
GOOGLE_PLACES_API_KEY=
PLACES_REAL_CALLS_ENABLED=false
PLACES_CONTENT_TTL_HOURS=24
PROSPECTING_MAX_CALLS_PER_SEARCH=8
PROSPECTING_MAX_RESULTS_PER_SEARCH=80
PROSPECTING_DAILY_CALL_LIMIT=50
PROSPECTING_STALE_RUN_MINUTES=15
MAPS_SCRAPER_URL=
MAPS_SCRAPER_TOKEN=
MAPS_SCRAPER_DAILY_SEARCHES=6
MAPS_SCRAPER_MAX_RESULTS=40
MAPS_SCRAPER_MIN_INTERVAL_MINUTES=5
MAPS_SCRAPER_BLOCK_COOLDOWN_HOURS=6
MAPS_SCRAPER_NEIGHBORHOOD_MODE=false
WEB_ORIGIN=http://localhost:3100
LOG_LEVEL=info
MESSAGING_PROVIDER=
```

A lista do plano não inclui as variáveis que a imagem oficial do Postgres exige para criar usuário e senha; esse ponto precisa ser resolvido junto com o `compose.yml`.

### Frontend — `frontend/.env.local` (público no navegador)

As três variáveis do frontend são embutidas no bundle no momento do build, portanto qualquer pessoa pode lê-las. Por isso a chave do Maps usada aqui é uma **chave de navegador** separada, restrita por referenciador HTTP (`http://localhost:3100/*` em desenvolvimento e o domínio real em produção) e limitada à Maps JavaScript API. Ela nunca é a mesma chave do servidor (FR-INT-002). O mapa só é carregado na rota de prospecção.

### Backend — `backend/` (lê o `.env` da raiz)

O backend valida as variáveis na inicialização com `@nestjs/config` e um schema, e deve recusar a subida quando uma obrigatória faltar, em vez de assumir valor padrão silencioso. A `GOOGLE_PLACES_API_KEY` é uma **chave de servidor**, restrita por endereço IP de saída do backend e limitada à Places API (New); ela nunca aparece em resposta, log ou mensagem de erro. Os dois tetos de prospecção são lidos aqui e aplicados antes de enfileirar qualquer busca; a tabela de preços usada na estimativa fica em `core.app_settings`, não em variável.

### AI Engine — `ai_engine/.env` (serviço Python interno)

O AI Engine lê suas variáveis com `pydantic-settings` e não tem acesso ao banco nem ao Redis, portanto não recebe `DATABASE_URL` nem `REDIS_URL`. Exemplo de `ai_engine/.env.example` planejado:

```dotenv
OLLAMA_BASE_URL=http://host.docker.internal:11434
OLLAMA_MODEL=
OLLAMA_EMBED_MODEL=
TXTAI_INDEX_PATH=/data/txtai
AI_INTERNAL_TOKEN=
```

O serviço não publica porta no host; o backend o alcança por `http://ai-engine:8000`.

### Runbook — permissões internas da IA

1. Gerar o token localmente com um gerador de números aleatórios seguro, por exemplo `openssl rand -hex 32`, e gravar o mesmo valor em `AI_INTERNAL_TOKEN` no `.env` da raiz e em `ai_engine/.env`.
2. Confirmar que o AI Engine rejeita qualquer rota protegida sem `Authorization: Bearer <token>`; só `GET /health` é pública.
3. Para trocar o token, atualizar os dois arquivos e reiniciar backend, worker e ai-engine juntos; não há período de convivência entre token antigo e novo no MVP.
4. O token nunca chega ao frontend, a log ou a issue. Se vazar, gerar outro imediatamente.
5. O endpoint de teste do provedor não aceita URL do cliente: o único destino é `OLLAMA_BASE_URL`, o que fecha o vetor de SSRF de FR-AI-001.

### CI / E2E (GitHub Actions)

A CI planejada não usa nenhum segredo de produção. Postgres e Redis rodam como containers de serviço do job do backend, com `DATABASE_URL` e `REDIS_URL` apontando para eles; a Places API e o AI Engine são mockados, e o Ollama nunca é chamado. `GOOGLE_PLACES_API_KEY`, `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` e `MESSAGING_PROVIDER` ficam vazias. O job `secrets` roda gitleaks para barrar chave commitada. Os testes E2E com Playwright entram em fase posterior e usarão o mesmo princípio de dados fictícios.

### Testes de integração (`pnpm --dir backend test:int`)

Os testes de integração do backend precisam de um Postgres e um Redis descartáveis. Localmente, sobem com `docker compose -f docker/compose.yml -f docker/compose.dev.yml up -d postgres redis`, que publica 5432 e 6379 apenas em `127.0.0.1`; nesse caso `DATABASE_URL` aponta para `localhost`. O banco de teste deve ter nome próprio e pode ser recriado a cada execução, nunca o banco de desenvolvimento com dados que se queira manter. Na CI o mesmo comando roda contra os containers de serviço.

### Seed de administrador (restrito ao desenvolvimento)

**PENDENTE:** o plano não prevê variável de bootstrap de administrador, e o primeiro `owner` nasce pelo onboarding (FR-AUTH-002); se um seed de administrador for necessário, ele só será desenhado depois da escolha do provedor de identidade, que define como a credencial é criada.

### Seeds de leads fictícios e conversas simuladas

`pnpm --dir database seed` carrega somente dados inventados: empresas com `place_id` fictício, leads em vários valores de `LeadStatus` e conversas em cada `ConversationState`, incluindo uma em `HUMAN_PENDING` e uma com opt-out. O seed usa apenas `DATABASE_URL` e não precisa de chave do Google nem de Ollama. Nenhum dado real de empresa, telefone ou pessoa entra no repositório.

### Seeds de contas e papéis de demonstração

**PENDENTE:** contas de demonstração para `owner`, `admin`, `sales` e `viewer` dependem de como o login funcionará; os vínculos em `core.memberships` podem ser semeados, mas sem provedor de identidade não há como entrar com essas contas.

## Por ambiente

| Ambiente | Origem dos valores | Google | Ollama | Mensageria |
|---|---|---|---|---|
| Local | arquivos `.env` copiados dos `.example` | chaves de desenvolvimento próprias, restritas, ou vazias | host Windows ou perfil `ollama` | desligada |
| CI | variáveis do workflow, sem segredo | mockado | nunca chamado | desligada |
| Homologação | gerenciador de segredos do provedor (**PENDENTE**) | chaves separadas das de produção | a definir | só interface, sem envio real |
| Produção | gerenciador de segredos do provedor (**PENDENTE**) | chaves de produção com restrições | a definir | depende de ADR-07 |

Cada ambiente usa chaves e tokens próprios; nenhum valor é compartilhado entre ambientes.

## Rate limit na borda — configuração fora do código

**PENDENTE:** nenhum provedor de borda (CDN, proxy reverso ou WAF) foi escolhido, porque o provedor de produção ainda não está definido; até lá, os únicos limites existentes são os tetos de chamadas à Places aplicados pelo próprio backend.

## Rate limit e lockout do Autenticação (configuração fora do código)

**PENDENTE:** limites de tentativa de login, bloqueio temporário e recuperação de conta dependem do provedor de identidade; se for um provedor externo, a configuração ficará no painel dele, e se for sessão própria, virará variáveis novas no `.env` da raiz.

## Conexão Ollama e txtai

- **Ollama no host (padrão).** O servidor roda no Windows com `ollama serve` e o container do AI Engine o alcança por `http://host.docker.internal:11434`. Nenhuma configuração global do Windows é alterada pelo projeto. Quando o AI Engine roda direto no host, o valor passa a ser `http://localhost:11434`.
- **Ollama em container (opcional).** Com o perfil `ollama` do compose, o endereço passa a ser `http://ollama:11434` e os modelos ficam no volume `ollama_models`.
- **Rede.** O ai-engine fica na rede `internal` (`internal: true`, sem saída) e também na rede `ai_egress`, uma bridge comum sem porta publicada, que permite chegar a `host.docker.internal`. Validar quando o daemon do Docker estiver ligado.
- **Modelo.** `OLLAMA_MODEL` está **PENDENTE** de avaliação com cenários em português; não fixar sem essa avaliação. O comando `ollama pull <modelo>` só entra no runbook quando o modelo for escolhido.
- **Embeddings.** `OLLAMA_EMBED_MODEL` depende do spike que compara (a) txtai com embeddings do Ollama via litellm e (b) instalação CPU com modelo Hugging Face pré-baixado.
- **Índice txtai.** `TXTAI_INDEX_PATH` aponta para um diretório montado no volume nomeado `txtai_indexes`, para que o índice sobreviva a reinícios do container (FR-AI-004).
- **Indisponibilidade.** Se o Ollama não responder, o backend trata como `HANDOFF` com motivo `AI_UNAVAILABLE` e gera notificação in-app; nenhuma variável desliga esse comportamento.

## Consentimento e preferências de contato

Consentimento não é configuração: permissões e supressões vivem em `core.contact_permissions` e `core.contact_suppressions` e são alteradas pela API de compliance, nunca por variável de ambiente. Não existe, e não deve existir, variável que desative a verificação de opt-out antes do envio. A única variável relacionada ao contato é `MESSAGING_PROVIDER`; enquanto estiver vazia, o backend não envia mensagem real, o que mantém desenvolvimento e CI seguros.

## Checklist ao mexer em variáveis

- [ ] A variável nova ou alterada foi registrada no `.example` do arquivo certo (raiz, `frontend/` ou `ai_engine/`) e na tabela de variáveis deste documento.
- [ ] O valor de exemplo é seguro: vazio, placeholder entre `< >` ou endereço local; nenhuma chave, token ou senha real.
- [ ] Variáveis com prefixo `NEXT_PUBLIC_` foram revisadas, porque ficam visíveis no navegador.
- [ ] Chave do Google nova tem restrição de aplicação (IP para servidor, referenciador para navegador) e de API (Places API ou Maps JavaScript API).
- [ ] A validação de inicialização do serviço (`@nestjs/config` ou `pydantic-settings`) foi atualizada.
- [ ] O `docker/compose.yml` repassa a variável só aos serviços que precisam dela.
- [ ] A CI continua passando sem a variável real.
- [ ] Nenhum log, erro ou resposta de API imprime o valor.
- [ ] Se a variável substitui outra, a antiga foi removida de todos os `.example`, do compose e deste documento no mesmo commit.
