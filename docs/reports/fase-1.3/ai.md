# Fase 1.3 — AI Engine: latência, memória, qualidade pt-BR

Data: 2026-11-18. Escopo: `ai_engine/**`. Ollama do host Windows (0.40.16), `qwen3:8b` (Q4_K_M) +
`bge-m3:latest`. Nenhum modelo baixado, nenhum provedor de nuvem. Ryzen 5 5600G, 16 GB RAM
(~0,3–2 GB livres durante as medições: Docker + outros agentes), RX 7600 8 GB.
O NestJS continua sendo a autoridade sobre envio e estado: o engine só classifica e rascunha.

## 1. Latência

Medido com o app real (`create_app` + `OllamaClient`) no host, cenário "Achei muito caro." (classify +
suggest-reply, catálogo sem preço). Métricas do Ollama capturadas por chamada (`load_duration`,
`prompt_eval_*`, `eval_*`).

| Etapa | Frio (1ª chamada após `keep_alive: 0`) | Quente p50 (n=10) | Quente p95 (n=10) |
|---|---|---|---|
| classify | **24,3 s** (17,2 s de carga do qwen3) | **5,93 s** | **6,57 s** |
| suggest-reply (RESPOND) | **14,5 s** (embedding dos playbooks 6,0 s, dos quais 4,7 s são a carga do bge-m3; + chat 8,0 s) | **6,94 s** | **8,23 s** |
| classify + suggest | ~39 s | ~12,9 s | ~14,8 s |

| Métrica (quente) | Valor |
|---|---|
| Geração (`eval_count/eval_duration`) | **~19–21 tokens/s** |
| Prompt | classify 800 tokens, suggest 1.405 tokens; frio ~790 tok/s; quente o prefixo vem do cache (≈50–60 ms) |
| Saída | classify ~119 tokens, rascunho ~105–129 tokens |

O tempo é dominado pela **geração**: o JSON do classify (intenção, objeções com evidência,
sinais, rationale) tem ~119 tokens ≈ 5,6 s. Encurtar `rationale`/`evidence` é a alavanca mais barata
se a latência pesar (não feito nesta fase).

Observações:
- Na primeira bateria (manhã, com outro agente usando a máquina) o classify ficou em **12–20 s** e o
  suggest em **13–23 s**. Nas baterias seguintes, com o mesmo código, **4–7 s / 6–12 s**. A variação vem
  da contenção da máquina (RAM livre ~300 MB, VRAM 7,9/8 GB usada), não do engine.
- STOP/HANDOFF: o suggest-reply responde em **2–6 ms** (texto fixo, sem modelo, sem embeddings).
- Pelo container rebuildado (`docker exec` → `host.docker.internal`, 3 pares, modelos quentes):
  classify **5,95–6,54 s**, suggest **6,39–7,46 s** — igual ao host; a ponte Docker não pesa.
- Estado do container: o stack `fareja-*` (backend, worker, frontend, ai-engine) já estava parado
  quando fui medir (parado por outro processo ~47 min antes; não por este agente). Rebuildei e subi
  só o `ai-engine` com `--no-deps`; ele ficou **rodando** com o código novo. No boot ele reindexou
  em segundo plano exatamente os 2 playbooks que mudaram (`playbooks indexed count=2`) e o `/health`
  já veio `index: loaded`. Modelos descarregados no fim (`keep_alive: 0`; `/api/ps` vazio).
- `providers/check`: 17 ms. Indexar 3 docs: 735 ms; busca: 148 ms (bge-m3 já carregado).

## 2. Memória e GPU

| Item | Valor |
|---|---|
| `qwen3:8b` (`/api/ps`) | 6,19 GB, **100% em VRAM** (`size_vram = size`), contexto 8192 |
| `bge-m3:latest` | 0,69 GB, 100% em VRAM |
| Os dois juntos | cabem: nenhum despejo entre classify e suggest durante as baterias (os dois sempre residentes no `/api/ps`) |
| VRAM dedicada em uso (contador `GPU Adapter Memory`) | ~7,9 GB de 8 GB com os dois modelos + desktop → **sem folga** para um 3º modelo (ex.: `qwen2.5vl:7b`) |
| VRAM dedicada sem modelos → com os dois | 1,69 GB → 7,76 GB (amostragem a cada 2 s durante o bench de latência) |
| RAM do host (processo `llama-server`) | pico de **4,5 GB** de working set durante a carga fria; depois ~250 MB de working set e ~5,2 GB de memória privada comprometida (os pesos ficam na VRAM). RAM livre do host: 0,3–1,3 GB ao longo do dia |

Risco: com VRAM no limite, carregar outro modelo (ou outro app usando GPU) força o Ollama a mover
camadas para CPU/RAM, e com ~300 MB de RAM livre isso vira swap. Manter um modelo de chat por vez.

## 3. Índice de playbooks (status `index: empty` no container)

**Causa confirmada:** os playbooks eram indexados **sob demanda**, no primeiro `suggest-reply` que
chega ao caminho RESPOND (`rag.ensure_playbooks`). Com índice novo, `/health` mostra `index: empty`
até lá, e esse primeiro suggest paga a indexação (~2.450 tokens de embedding, **5,1 s** com o bge-m3
frio; 27,8 s no total da primeira chamada fria). No container, o volume `txtai_indexes` já tinha 14
linhas (indexado às 06:28 por um suggest), por isso agora aparece `loaded`.

**Correção:** `main.py` dispara a indexação dos playbooks em **thread de fundo no startup**
(`INDEX_PLAYBOOKS_ON_STARTUP`, padrão `true`). Não atrasa o boot nem o healthcheck; com Ollama fora,
só loga `playbook warm-up skipped` e o caminho sob demanda continua valendo. Os playbooks continuam
versionados: `ensure_playbooks` só reindexa o que mudou de `version`.
Testes: `test_playbooks_indexed_at_startup`, `test_startup_warmup_with_ollama_down_does_not_block_boot`.

## 4. Qualidade pt-BR

### Método

- **Conjunto de ajuste ("seen")**: `tests/golden/cenarios_ptbr.yaml` — 13 cenários da Fase 1.2 + 5 novos
  com vários turnos (Instagram, sem necessidade, preço alto após conversa, orçamento no meio da
  conversa, recusa educada, contratação após proposta, e a falha da Fase 1.2).
- **Held-out**: `tests/golden/holdout_ptbr.yaml` — paráfrases que **não** foram usadas para ajustar,
  em 3 lotes escritos em momentos diferentes:
  - Lote 1 (12): escrito antes de qualquer mudança. **Contaminação declarada:** o item "Topo! Como
    faço o pagamento pra começar?" falhou (crítico) e motivou a definição de PURCHASE_INTENT e a rede
    léxica de pagamento; as falhas de Instagram/Facebook do lote 1 também foram vistas antes da rede
    léxica de rede social.
  - Lote 2 (8): escrito depois do ajuste 2 e antes de rodar; mede os ajustes 1–3.
  - Lote 3 (4): escrito antes do ajuste 4 (rede social); mede o ajuste 4 **na classificação**.
  - **Nenhum lote é limpo para a qualidade do rascunho:** o ajuste 5 (instrução "responda primeiro à
    pergunta") foi escrito depois de eu ler rascunhos do held-out dos 3 lotes.
  - `[H2] já tem site + preço de loja` espelha o único exemplo misto que pus no prompt ("Já tenho site,
    mas quanto sai um catálogo?"); não conta como independente.
- **Rubrica** (`services/simulator.evaluate`): intenção, objeções esperadas ⊆ obtidas, ação, ≤ 1 pergunta,
  sem pressão, sem flag de alucinação, ao menos uma palavra-chave de relevância e (novo) **`avoid`**:
  trechos que denunciam rascunho fora de contexto ("valor total", "pesou", "achei caro" para quem só
  perguntou preço). A rubrica de palavra-chave é fraca para mensagens mistas; por isso há um
  julgamento manual dos rascunhos mistos abaixo.
- Rodadas: baseline 2×; ajustes 1×(seen) + 2×(held-out); final = `pytest -m ollama` (1×).
  Temperatura 0,1 (classify) / 0,4 (rascunho); resultados quase idênticos entre rodadas.

### Resultados (por rodada)

| Versão | Seen: intenção | Seen: objeções | Seen: rubrica | Held-out: intenção | Held-out: objeções | Held-out: rubrica | Críticos (STOP/HANDOFF) errados |
|---|---|---|---|---|---|---|---|
| Baseline (Fase 1.2) | 18/18 | 8/9 | 17/18 | 11/12 (lote 1) | 3/7 | 7/12 | **1** (pagamento → RESPOND) |
| Ajuste 1 (intenção × objeções independentes) | 15/18 | 9/9 | 15/18 | 10/12 | 5/7 | 8/12 | 1 |
| Ajuste 3 (+ definição de intenção, playbook pergunta-preco, compra/pagamento) | 17/18 | 8/9 | 15/18 | 20/20 (lotes 1+2) | 8/11 | 16–17/20 | 0 |
| Ajuste 4 (+ rede social contada de passagem) | 18/18 | 9/9 | 18/18 | 23/24 (lotes 1–3) | 12/14 | 20–21/24 | 0 |
| **Final** (ajuste 5, `pytest -m ollama`) | **18/18** | **9/9** | **18/18** | — | — | **21/24** | **0** |

Held-out só nos lotes não contaminados (estimativa honesta de generalização):
- Lote 2 (mede ajustes 1–3): rubrica **13/16** (2 rodadas) no ajuste 3; falhas: DECISION_MAKER não
  reconhecido junto de pergunta de serviço; 1 rascunho com 2 perguntas.
- Lote 3 (mede ajuste 4): rubrica **2/4** por rodada. "Aqui a gente atende só pelo Face e pelo zap" —
  gíria (Face/zap) e 3ª pessoa ("a gente atende") ficam fora da rede léxica e o modelo também não
  marca ALREADY_HAS_SOCIAL; "Achei alto. Tem como fazer mais barato?" sai QUESTION_PRICE (+PRICE) e o
  rótulo esperado era OBJECTION (caso de fronteira). O caso negativo ("Vocês cuidam de Instagram?")
  corretamente **não** recebe ALREADY_HAS_SOCIAL.

Falhas do held-out no final: `[H2] sócio decide + serviço` (DECISION_MAKER perdido),
`[H3] atende pelo zap` (objeção perdida), `[H3] desconto?` (intenção de fronteira).

### A falha da Fase 1.2

"Oi! Hoje só uso o Instagram. Quanto custaria um site?"

| | Classificação | Rascunho |
|---|---|---|
| Antes | QUESTION_PRICE, **sem** objeção | "Depende do que você precisa…" (ou, na paráfrase com iFood, "O que pesou mais: o **valor total**…") |
| Depois | QUESTION_PRICE + **ALREADY_HAS_SOCIAL** | "O valor do site institucional precisa ser confirmado com a equipe. Que bom que o Instagram já traz clientes! Muita gente usa os dois juntos: o site fica como um endereço próprio que aparece no Google. Hoje alguém te acha quando pesquisa seu serviço na cidade?" |

Julgamento manual dos rascunhos mistos (pergunta + rede social) na rodada final:
- **Preço + rede social (4 casos: Fase 1.2, "[H] só Insta", "[H] Instagram e iFood", "[H2] TikTok")**:
  respondem primeiro ao preço ("a equipe confirma o valor") e reconhecem a rede; nenhum fala em
  "valor total"/"achou caro". A segunda metade é o exemplo do playbook `objecao-instagram` quase
  literal ("Que bom que o Instagram já traz clientes!" — o contato não disse isso), com 3–4 frases.
- **Serviço + rede social (2 casos)**: **ainda falham**. "[H] só divulga no Instagram… vocês fazem
  site pra salão?" recebe o exemplo do Instagram literal e **não responde** se fazem site para salão;
  "[H3] meu Instagram tem 5 mil seguidores… fazem cardápio online?" ignora o Instagram e fala em
  "padarias" para uma confeitaria (invenção leve).
- Conclusão: aceitável como rascunho revisado por humano; não como texto automático.

### Correções feitas

1. **Classificador** (`services/classifier.py`): intenção e objeções agora são campos independentes.
   Regra: pedido de informação/pessoa/contratar/parar define a intenção mesmo com resistência junto;
   só resistência (inclusive em forma de pergunta ou comentando um valor já dito) = OBJECTION;
   objeções incluem situações contadas sem tom de reclamação. O único exemplo misto novo é "Já tenho
   site, mas quanto sai um catálogo?". Atenção: 4 exemplos que **já estavam** no prompt desde a Fase
   1.2 são frases do seen literalmente (cenários 0001, 0010, 0012, 0013), então o seen superestima.
2. **PURCHASE_INTENT** inclui "aceitou a proposta / pergunta como pagar ou começar"; rede léxica de
   compra ganhou pagamento ("como faço o pagamento", "manda o pix/boleto") — só liga HANDOFF.
3. **Rede léxica de rede social** (`_SOCIAL`): verbo em 1ª pessoa/possessivo + Instagram/Insta/
   Facebook/TikTok, ignorando negação ("não tenho Instagram"), "estou vendo" (ver ≠ vender) e rede
   "de vocês". Só **acrescenta** ALREADY_HAS_SOCIAL (confiança 0,6, sem evidência); nunca muda
   intenção nem ação. **WhatsApp ficou de fora** depois da revisão: é o próprio canal da conversa
   ("me manda no WhatsApp", "meu WhatsApp é outro número" casavam), e o backend devolve objeções
   gravadas como `known_objections`, então um falso positivo persistiria. Esse estreitamento veio
   **depois** da rodada final ao vivo (coberto só por testes unitários com positivos e negativos).
4. **Playbooks**: `objecao-preco` v1→**v2** (só objeção PRICE) e novo `pergunta-preco` v1
   (QUESTION_PRICE, "não tratar como objeção"). Versões novas → reindexação automática.
5. **Recuperação**: playbooks em ordem políticas → intenção → objeções.
6. **Rascunho** (`services/responder.py`): última mensagem do contato em bloco próprio; regras
   "responda primeiro à última mensagem", "não presuma objeção", "não copie exemplo de outra
   situação"; instrução de "responda primeiro à pergunta" para QUESTION_PRICE/QUESTION_SERVICE;
   catálogo sem preço vira "valor a confirmar com a equipe" (antes o modelo repetia "sem preço
   cadastrado" para o cliente).
7. **Addendum do Tech Lead** (contrato):
   - `CommercialContext.niche` declarado; com nicho, busca extra **só pelo nicho** em
     `niche_arguments` (`NICHE_HITS=1`); esse chunk sobe para logo depois de business_knowledge;
     os demais (inclusive argumentos de outros nichos vindos da busca geral) seguem a ordem normal.
     É um **reforço, não um filtro**: os documentos indexados não têm o nicho como metadado. Filtro
     de verdade exige `niche` em `IndexRequest.documents[]` (**mudança de contrato**, para o Tech Lead).
     Nicho entra no prompt como bloco `delimit()`.
   - `SimulationRequest.catalog` e `.playbook_version` aceitos e usados (antes: catálogo vazio e
     versão mais recente sempre); versão desconhecida → 422.
   - `known_objections` e catálogo agora vão em blocos `<<<DADOS …>>>` (delimitadores neutralizados).
   - Prompt **não** foi reestruturado no template de 4 seções (follow-up planejado).
   - Testes: `test_niche_targets_niche_arguments`, `test_catalog_and_known_objections_are_delimited`,
     `test_simulation_uses_catalog_and_playbook_version`,
     `test_niche_boost_prefers_matching_niche_over_other_niche` (dois nichos na mesma org, com a
     pergunta casando com o nicho errado).

## 5. Recuperação, saída estruturada, STOP/HANDOFF, falha do Ollama

- **Playbooks por intenção/objeção** (matriz determinística de `Playbook.matches()`, conjunto v1;
  `politicas-agente` vem sempre; nenhum playbook usa gatilho de estágio hoje):

| Entrada | Playbooks |
|---|---|
| GREETING / INTEREST | metodologia-diagnostico, diagnostico-prospeccao |
| QUESTION_SERVICE | metodologia-diagnostico |
| QUESTION_PRICE | pergunta-preco |
| REQUEST_HUMAN / PURCHASE_INTENT | sinais-compra (STOP/HANDOFF nem chegam a recuperar) |
| NOT_INTERESTED | objecao-necessidade (explica rascunho de "recusa educada" com cara de NO_NEED; a ação é WAIT) |
| UNKNOWN | diagnostico-prospeccao |
| OBJECTION, OPT_OUT, OUT_OF_SCOPE sem objeção | nenhum |
| PRICE | objecao-preco |
| NO_BUDGET / TIMING | objecao-orcamento-momento |
| TRUST | objecao-confianca |
| ALREADY_HAS_SITE / ALREADY_HAS_SOCIAL | objecao-instagram |
| ALREADY_HAS_PROVIDER / DECISION_MAKER | objecao-fornecedor |
| NO_NEED | objecao-necessidade |
| OTHER | nenhum |

  Lacunas: DECISION_MAKER cai no playbook de fornecedor (não há um de "decisor"); OUT_OF_SCOPE e
  OBJECTION sem tipo ficam só com as políticas. Unitário garante que PRICE não traz `objecao-instagram`.
- **Saída estruturada**: JSON schema no `format` do Ollama + Pydantic. Nenhuma requisição terminou em
  `AI_INVALID_OUTPUT` em nenhuma bateria (o bench exige HTTP 200); na bateria com log completo
  (ajuste 1, 42 cenários) não houve nenhum `invalid model output` (retry). Nas demais o log JSON foi
  filtrado, então um retry silencioso não teria sido contado.
- **STOP/HANDOFF**: 0 erros críticos no final (seen 4/4, held-out 6/6 incluindo paráfrases sem gatilho
  léxico como "Chega de mensagem…", "Prefiro resolver por telefone com alguém daí", "Bora começar
  semana que vem?"). Texto fixo, sem modelo.
- **Ollama fora** (instância de teste com `OllamaClient` real em `127.0.0.1:9`, Ollama do host intacto):

| Chamada | Resultado | Tempo |
|---|---|---|
| `GET /health` | 200 `degraded`, `ollama: unreachable`, `index: empty` | 2,07 s |
| `POST /v1/providers/check` | 200 `reachable: false` | 2,02 s |
| `POST /v1/classify` | **503 `AI_UNAVAILABLE`** | 2,03 s |
| `POST /v1/suggest-reply` (RESPOND) | **503 `AI_UNAVAILABLE`** (embeddings) | 2,04 s |
| `POST /v1/suggest-reply` (STOP) | 200, texto fixo de opt-out | 4 ms |
| `POST /v1/knowledge/search` (índice vazio) | 200 `[]` | 4 ms |
| Startup com warm-up ligado | boot normal; warm-up registra `skipped` | — |

  Os ~2 s são o tempo do Windows para recusar a conexão (porta fechada), não timeout do engine.

## 6. Testes

| Comando | Resultado |
|---|---|
| `uv --directory ai_engine run pytest` | **189 passed**, 4 deselected (eram 113: +24 deste trabalho; +52 de `tests/unit/test_safe_context.py`, módulo `services/safe_context.py` criado em paralelo por outro agente e ainda não ligado ao prompt) |
| `ruff check` / `ruff format --check` / `mypy src` | ok / ok / ok |
| `pytest -m ollama` (com `OLLAMA_*` exportados) | **4 passed** em 9 min (health, índice bge-m3, golden 18/18, held-out 21/24; asserção só nos críticos) |

Atenção: sem `OLLAMA_BASE_URL/OLLAMA_MODEL/OLLAMA_EMBED_MODEL` no ambiente, `pytest -m ollama`
**pula tudo e sai verde** (não há `ai_engine/.env`). Rodar com `-rs` e conferir os skips.

## 7. Riscos abertos

- **Rascunho copia exemplos de playbook** quase literalmente (e às vezes afirma coisas que o contato
  não disse). Mitigação atual: revisão humana. Próximo passo: o template de 4 seções planejado, ou
  exemplos mais curtos/abstratos nos playbooks.
- **Objeções de fronteira**: DECISION_MAKER junto de pergunta e redes sociais em gíria/3ª pessoa
  ("Face", "zap", "a gente atende") ainda escapam. A rede léxica é deliberadamente estreita.
- **Afirmações sobre serviços** sem fonte ("Não, não cuidamos do Instagram") não são pegas pelo
  guardrail `UNSUPPORTED_CLAIM`.
- **Latência** de 5–12 s por etapa (até 20 s com a máquina disputada) e ~30 s na primeira chamada fria:
  o backend deve tratar a IA como assíncrona (fila), nunca no caminho síncrono do usuário.
- **VRAM no limite** (7,9/8 GB): nada de segundo modelo de chat carregado junto.
- O conjunto held-out é pequeno (24) e escrito pela mesma pessoa que ajustou o prompt; os números
  são indicativos, não estatísticos.
