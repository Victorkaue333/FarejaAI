# Fareja.AI — AI Engine

Serviço interno FastAPI que classifica mensagens comerciais, recupera conhecimento (txtai) e gera
**rascunhos** de resposta com o **Ollama local**. Não envia mensagens, não acessa banco, não decide
transições: devolve `AIClassification` e `SuggestedReply` e o backend decide (ADR-05, ADR-06).
Contrato: [`docs/contracts/openapi.ai-engine.v1.yaml`](../docs/contracts/openapi.ai-engine.v1.yaml).

<!-- atalhos-raiz -->
## ⚡ Atalhos da raiz

Da raiz do repositório (o `package.json` da raiz só tem atalhos; lista completa no [README principal](../README.md#raiz-orquestração)):

| Comando | O que faz |
| --- | --- |
| `pnpm run dev:ai` | AI Engine → http://localhost:8000 (via uv) |
| `pnpm run test:ai` | Testes sem Ollama |
| `pnpm run test:ai:live` | Smoke tests contra o Ollama local |

## Rodar

```sh
cp .env.example .env            # preencher AI_INTERNAL_TOKEN (openssl rand -hex 32)
uv sync
uv run uvicorn fareja_ai.main:app --port 8000
uv run pytest                   # suíte padrão: não chama o Ollama
uv run pytest -m ollama -s      # smoke contra o Ollama local (precisa das 3 variáveis OLLAMA_* no ambiente)
uv run ruff check . && uv run ruff format --check . && uv run mypy src
```

Nada aqui baixa modelo: sem `ollama pull`, e o txtai roda com `HF_HUB_OFFLINE=1` e uma classe de
vetores própria (não cai no `all-MiniLM` padrão). No Linux/Docker o torch vem do índice **CPU**
do PyTorch (`[tool.uv.sources]` no `pyproject.toml`).

## Variáveis (`ai_engine/.env`)

| Variável | Obrigatória | Observação |
|---|---|---|
| `OLLAMA_BASE_URL` | sim | único destino do Ollama (sem SSRF: nenhum endpoint aceita URL) |
| `OLLAMA_MODEL` | sim | chat; `qwen3:8b` é exemplo de dev, escolha final PENDENTE |
| `OLLAMA_EMBED_MODEL` | sim | `bge-m3:latest`; trocar exige reindexar (índice vira `error`) |
| `TXTAI_INDEX_PATH` | sim | diretório do índice (volume `txtai_indexes`) |
| `AI_INTERNAL_TOKEN` | sim | ≥ 32 caracteres |
| `OLLAMA_CHAT_TIMEOUT_S` / `OLLAMA_EMBED_TIMEOUT_S` / `OLLAMA_HEALTH_TIMEOUT_S` | não | 120 / 60 / 3 |
| `OLLAMA_NUM_CTX` | não | 8192 |
| `LOW_CONFIDENCE_THRESHOLD` | não | 0.6 |
| `LOG_LEVEL` | não | INFO |

## Como o backend chama

- `Authorization: Bearer ${AI_INTERNAL_TOKEN}` em tudo, menos `GET /health`. `X-Request-ID` é ecoado
  na resposta, nos logs e no `requestId` do erro.
- Timeout sugerido no cliente: 150 s para `/v1/classify`, `/v1/suggest-reply` e `/v1/simulations/run`
  (medido: 3–7 s e 5–13 s com o modelo quente; a primeira carga do qwen3:8b leva ~15 s); 5 s para
  `/health` e `/v1/providers/check`; 60 s para `/v1/knowledge/index`.
- Fluxo: `classify` → backend aplica o motor de decisão → se cabe rascunho, `suggest-reply` com a
  `classification` recebida, `history` (até 8 recomendado; a mensagem atual é o último `contact`),
  `context` e `catalog`. `playbook_version` válido hoje: `"1"`.
- Erros são sempre `application/problem+json`:

| Status | `code` | Backend deve |
|---|---|---|
| 401 | `UNAUTHORIZED` | erro de configuração |
| 422 | `VALIDATION_ERROR`, `PLAYBOOK_VERSION_UNKNOWN`, `ORGANIZATION_RESERVED` | não repetir |
| 503 | `AI_UNAVAILABLE`, `MODEL_UNAVAILABLE`, `EMBED_MODEL_UNAVAILABLE`, `AI_INVALID_OUTPUT`, `INDEX_ERROR` | `HANDOFF` com motivo `AI_UNAVAILABLE` |
| 500 | `INTERNAL_ERROR` | `HANDOFF` |

- `/v1/providers/check` responde 200 com `reachable: false` quando o Ollama está fora (é um
  diagnóstico); `/health` fica `degraded` se o Ollama, o modelo de chat, o de embeddings ou o índice
  falharem.
- `recommended_action` é recomendação calculada aqui a partir dos sinais (opt-out → `STOP`; pedido de
  humano/contratação → `HANDOFF`; fora de escopo, ambígua, recusa ou confiança baixa → `WAIT`), e o
  `suggest-reply` fica sempre com a mais conservadora entre a recalculada e a recebida. `intent_confidence`
  é declarada pelo modelo, não é probabilidade calibrada.

## Como funciona

- **Classificação:** JSON schema no `format` do Ollama, `think: false` (qwen3) e remoção de `<think>`
  residual, validação Pydantic, **uma** nova tentativa só para saída inválida (timeout não repete),
  depois 503. Uma rede léxica estreita só **liga** sinais de opt-out, pedido de humano e contratação.
  Evidência de objeção que não é trecho literal da mensagem é descartada.
- **RAG:** um índice txtai único, híbrido (BM25 + denso), conteúdo em SQLite WAL, persistido e
  recarregado no início. Embeddings `bge-m3` via `POST /api/embed` do Ollama por uma classe `Vectors`
  própria (`adapters/txtai_index.py`). Cada chunk carrega `org` e `collection`; ids são prefixados pela
  organização; filtro sempre por parâmetro SQL. Os playbooks versionados ficam no mesmo índice sob a
  organização reservada `00000000-0000-0000-0000-000000000000` e são indexados na primeira sugestão.
- **Sugestão:** escolhe os playbooks pelos gatilhos (intenção, objeção, estágio) + políticas do agente,
  busca o conhecimento da organização pela última mensagem (`business_knowledge` primeiro), e manda
  tudo ao modelo em blocos `<<<DADOS …>>>` marcados como dado não confiável (delimitadores neutralizados
  dentro do texto). `STOP` e `HANDOFF` usam texto fixo, sem modelo. Guardrails: `PRICE_NOT_IN_CATALOG`
  (número de preço fora do `catalog`), `DEADLINE_PROMISE`, `UNSUPPORTED_CLAIM` (números, superlativos,
  promessa de resultado, portfólio sem citação), `PERSONAL_DATA`, `OFF_TOPIC`, `LOW_CONFIDENCE`.
  Qualquer flag rebaixa `RESPOND` para `WAIT` e liga `requires_human_review`.
- **Simulação:** roda cenários pela mesma cadeia e avalia com a rubrica de `services/simulator.py`
  (intenção, objeção, ação, no máximo uma pergunta, sem pressão, sem alucinação, relevância). Ollama fora
  → 503 para a simulação inteira; saída inválida num cenário → cenário reprovado.
- **Playbooks:** `src/fareja_ai/playbooks/v1/*.yaml`, validados por Pydantic (id, version, collection,
  context, triggers, objectives, examples, restrictions, evaluation). Conteúdo original do Fareja.AI:
  diagnóstico consultivo, objeções com A.C.E.P. (Acolher, Clarificar, Explicar, Propor), sinais de compra,
  políticas do agente. Preço nunca vem do playbook.

## 🏗️ Arquitetura

O engine é um serviço interno e passivo: só o backend o chama. Ele não tem `DATABASE_URL`, não tem endpoint
de envio e só fala com o Ollama configurado em `OLLAMA_BASE_URL`.

```mermaid
flowchart LR
  BE["backend NestJS"] -- "HTTP interno + Bearer AI_INTERNAL_TOKEN" --> API["FastAPI fareja_ai"]
  subgraph ENG["ai_engine"]
    API --> CLS["services/classifier.py"]
    API --> RSP["services/responder.py"]
    API --> SIM["services/simulator.py"]
    RSP --> RAG["services/rag.py"]
    RAG --> IDX["adapters/txtai_index.py: índice txtai único"]
    PB["playbooks/v1/*.yaml"] --> RAG
    CLS --> OLL["adapters/ollama.py: httpx"]
    RSP --> OLL
    IDX -- "Vectors próprio" --> OLL
  end
  OLL -- "/api/chat" --> CH["Ollama: qwen3:8b"]
  OLL -- "/api/embed" --> EM["Ollama: bge-m3"]
  IDX --- VOL[("volume txtai_indexes: SQLite WAL")]
  API -. "sem acesso ao banco" .-x PG[("Postgres")]
  API -. "sem endpoint de envio" .-x WA["WhatsApp"]
```

O backend recebe `AIClassification` e `SuggestedReply` e decide sozinho o que fazer (ADR-05, ADR-06). O Ollama é
chamado direto por `httpx`, sem litellm (veja "Divergências registradas"). Os playbooks são YAML versionados
(`v1`) e entram no mesmo índice txtai que o conhecimento das organizações.

## 🧭 Fluxo de classificação

```mermaid
flowchart TD
  A["POST /v1/classify"] --> B["Monta o prompt: contexto, histórico e MENSAGEM ATUAL em blocos delimit"]
  B --> C["Ollama /api/chat com JSON schema, think false, temperatura 0.1"]
  C --> D{"JSON válido no schema Pydantic?"}
  D -- "não, 1ª vez" --> C
  D -- "não, 2ª vez" --> E["503 AI_INVALID_OUTPUT"]
  D -- "sim" --> F["Filtro de evidência literal: descarta evidence que não é trecho da mensagem"]
  F --> G["Rede léxica estreita: opt-out, pedido de humano, contratação e pagamento"]
  G --> H["Só LIGA sinais: nunca desliga o que o modelo marcou"]
  H --> I["Rede de rede social: só ACRESCENTA ALREADY_HAS_SOCIAL"]
  I --> J["action_for: STOP, HANDOFF, WAIT ou RESPOND"]
  J --> K["AIClassification"]
```

A rede léxica nunca desfaz uma decisão do modelo: ela só liga `opt_out` (→ `STOP`) e `requests_human` ou
`purchase_intent` (→ `HANDOFF`). Timeout do Ollama não gera nova tentativa (só saída inválida gera). A rede de
rede social só acrescenta a objeção e nunca muda a ação.

## 💬 Fluxo de sugestão de resposta

```mermaid
flowchart TD
  A["POST /v1/suggest-reply"] --> B["Recalcula a ação e fica com a mais conservadora"]
  B --> C{"Ação"}
  C -- "STOP" --> S["Texto fixo de opt-out, sem modelo e sem embeddings"]
  C -- "HANDOFF" --> H["Texto fixo de passagem a humano, sem modelo"]
  C -- "RESPOND ou WAIT" --> R["Recuperação"]
  R --> R1["1. conhecimento da organização: business_knowledge primeiro"]
  R1 --> R2["2. reforço por nicho em niche_arguments, se houver nicho"]
  R2 --> R3["3. playbooks: políticas, depois intenção, depois objeções"]
  R3 --> P["Prompt: fontes e catálogo em blocos delimit, regras do responder"]
  P --> M["Ollama /api/chat, temperatura 0.4"]
  M --> G["Guardrails: preço, prazo, afirmação sem fonte, dado pessoal, fora de escopo, confiança baixa"]
  G --> D{"Algum flag?"}
  D -- "sim" --> W["RESPOND vira WAIT e requires_human_review"]
  D -- "não" --> OK["SuggestedReply"]
  W --> OK
```

Regras do responder: responder primeiro à última mensagem do contato, não presumir objeção, não copiar exemplo de
outra situação e fazer no máximo uma pergunta. O catálogo é a única fonte de preço: item sem preço vira
"valor a confirmar com a equipe". `STOP` e `HANDOFF` respondem em 2–6 ms porque nem chegam ao modelo.

## 📚 Indexação e warm-up

```mermaid
sequenceDiagram
  participant U as uvicorn
  participant M as main.py lifespan
  participant I as KnowledgeIndex
  participant T as Thread de fundo
  participant O as Ollama bge-m3
  U->>M: startup
  M->>I: load() do volume txtai_indexes
  alt INDEX_PLAYBOOKS_ON_STARTUP true (padrão)
    M->>T: dispara warm-up
    M-->>U: boot e healthcheck liberados
    T->>I: ensure_playbooks
    I->>O: embeddings só dos playbooks novos ou com version nova
    alt Ollama fora
      T-->>T: loga "playbook warm-up skipped"
    end
  else false
    M-->>U: boot pronto
  end
  Note over I: se o warm-up falhar, o 1º suggest-reply que chega à recuperação indexa sob demanda
```

Sem o warm-up, o `/health` mostrava `index: empty` até o primeiro `suggest-reply` em RESPOND, que pagava ~5 s de
indexação. Agora o engine indexa em segundo plano; os playbooks continuam versionados e só o que mudou de
`version` é reindexado. Trocar `OLLAMA_EMBED_MODEL` exige reindexar (o índice fica em `error`).

## 🚨 Modos de falha

```mermaid
flowchart TD
  F["Ollama fora ou modelo ausente"] --> A["/v1/classify: 503 AI_UNAVAILABLE"]
  F --> B["/v1/suggest-reply RESPOND: 503 AI_UNAVAILABLE"]
  F --> C["/v1/suggest-reply STOP ou HANDOFF: 200 com texto fixo"]
  F --> D["/health: 200 degraded"]
  F --> E["/v1/providers/check: 200 reachable false"]
  F --> G["/v1/knowledge/search com índice vazio: 200 lista vazia"]
  A --> X["backend: HANDOFF com motivo AI_UNAVAILABLE"]
  B --> X
```

Medido com o Ollama fora (porta fechada): `/health` e `providers/check` em ~2 s, `classify` e `suggest-reply`
em ~2 s com 503, `suggest-reply` de STOP em 4 ms. Os ~2 s são o tempo do Windows para recusar a conexão, não
timeout do engine. O startup não bloqueia: o warm-up só registra `skipped`.

## 🔒 Segurança

```mermaid
flowchart LR
  IN["Texto não confiável: mensagem, histórico, resumo, nicho, fontes, catálogo"] --> DL["delimit em services/llm.py"]
  DL --> NE["Delimitadores neutralizados dentro do texto"]
  NE --> PR["Blocos DADOS no prompt"]
  IN -.-> SC["safe_context.py: sanitize_untrusted, safe_delimit, render_history"]
  SC -. "em integração (Segurança P0)" .-> PR
```

- **Em uso hoje:** `delimit()` (`services/llm.py`) envolve mensagem atual, histórico, resumo, nicho, objeções
  conhecidas, fontes e catálogo em blocos `<<<DADOS …>>>` e neutraliza os delimitadores dentro do texto.
  Nenhum endpoint aceita URL (sem SSRF) e o filtro por organização é sempre parâmetro SQL.
- **Em integração (Segurança P0):** `services/safe_context.py` (`sanitize_untrusted`, `neutralize_delimiters`,
  `safe_delimit`, `render_history`) existe e tem testes (`tests/unit/test_safe_context.py`), mas **não está
  ligado** ao `render_context` do classificador nem ao prompt: nenhum outro módulo o importa (conferido no código).

## 🧪 Testes

```mermaid
flowchart LR
  P["pytest padrão: -m 'not ollama'"] --> U["tests/unit: API, classificador, responder, guardrails, índice, adapter, schemas, safe_context"]
  P --> G["tests/golden: test_golden_mocked.py com FakeLLM + cenarios_ptbr.yaml"]
  L["pytest -m ollama"] --> LV["tests/live: smoke contra o Ollama local"]
  LV --> GS["golden seen: cenarios_ptbr.yaml"]
  LV --> HO["held-out: tests/golden/holdout_ptbr.yaml"]
```

| Suíte | Comando | Observação |
|---|---|---|
| Unitária e golden com LLM falso | `pnpm run test:ai` | não chama o Ollama (189 passaram na Fase 1.3) |
| Live | `pnpm run test:ai:live` | precisa de `OLLAMA_BASE_URL`, `OLLAMA_MODEL` e `OLLAMA_EMBED_MODEL` no ambiente; sem elas **pula tudo e sai verde**, então rode com `-rs` e confira os skips |
| Held-out | `tests/golden/holdout_ptbr.yaml` | paráfrases que não devem ser usadas para ajustar prompts; só roda no live. A asserção dura é só nos erros críticos de STOP/HANDOFF |

O conjunto held-out tem 24 cenários e foi escrito por quem ajustou o prompt: os números (21/24 na rubrica final)
são indicativos, não estatísticos. Detalhes em [`docs/reports/fase-1.3/ai.md`](../docs/reports/fase-1.3/ai.md).

## ⏱️ Latência medida (qwen3:8b + bge-m3, Ryzen 5 5600G, RX 7600 8 GB)

| Etapa | Frio (1ª chamada) | Quente p50 | Quente p95 |
|---|---|---|---|
| `classify` | 24,3 s (17,2 s de carga do qwen3) | 5,93 s | 6,57 s |
| `suggest-reply` (RESPOND) | 14,5 s (embedding dos playbooks 6,0 s) | 6,94 s | 8,23 s |
| `classify` + `suggest-reply` | ~39 s | ~12,9 s | ~14,8 s |
| `suggest-reply` STOP ou HANDOFF | n/a | 2–6 ms | n/a |

Geração de ~19–21 tokens/s; o tempo é dominado pela geração do JSON. Com a máquina disputada o `classify` chegou a
12–20 s. Os dois modelos juntos ocupam ~6,9 GB de VRAM (sem folga para um terceiro), por isso o backend deve
tratar a IA como assíncrona (fila). Fonte: [`docs/reports/fase-1.3/ai.md`](../docs/reports/fase-1.3/ai.md).

## Divergências registradas

- **Sem litellm** (ADR-05 e plano §2 citam litellm e o extra `pipeline-llm`): o Ollama é chamado direto por
  `httpx` (`/api/chat`, `/api/embed`). Motivos: um cliente a menos e nenhuma busca de tabela de custos ou
  telemetria na internet; `format` com JSON schema e `think: false` são nativos do Ollama; o extra puxaria
  `llama-cpp-python` e `litert`. Reavaliar só se surgir outro provedor local.
- **pytest-asyncio não instalado:** as rotas são síncronas, nenhum teste é assíncrono.

## Próximo incremento

- Biblioteca completa de playbooks por nicho (coleção `niche_arguments` ainda sem semente) e filtro por
  nicho (o `CommercialContext` do contrato ainda não tem campo de nicho).
- Pontuação de avaliação mais rica e juiz LLM com modelo local.
- Versionamento de playbooks integrado ao backend (`knowledge_documents`) e UI de edição.
- Escolha do modelo de chat por avaliação ampliada; os cenários golden atuais repetem frases dos exemplos
  dos playbooks, então medem pouco a generalização.
- Busca por organização sem varrer o índice inteiro quando passar de dezenas de milhares de chunks.
