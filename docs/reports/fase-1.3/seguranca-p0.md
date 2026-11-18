# Segurança P0: Parte A (módulos isolados) e Parte B (integração)

> Fase 1.3, 2026-11-18. Passos 1 a 3 do plano de segurança aprovados pelo dono (ver [agentic-ai-seguranca.md](agentic-ai-seguranca.md) §12.2).
> A **Parte A** criou só arquivos novos e testes, sem editar nenhum arquivo existente. A **Parte B** liga esses módulos ao fluxo real.
> Restrições: sem commit, sem WhatsApp real, sem LLM em nuvem, sem migração destrutiva, e a estrutura do system prompt universal não muda.

## 1. Parte A: o que foi criado

| Arquivo | Papel |
|---|---|
| `backend/src/modules/compliance/opt-out-rules.ts` | Conjunto de regras de opt-out em forma de dados: aliases de tokens, comandos, guardas por cláusula e regras `OPT_OUT`/`POSSIBLE_OPT_OUT` |
| `backend/src/modules/compliance/opt-out-detector.ts` | `detectOptOut(text) → { verdict, matched_rule, normalized }`, `normalizeForOptOut`, `foldText` |
| `backend/src/modules/compliance/opt-out-detector.spec.ts` | 94 testes em tabela: 45 positivos, 13 POSSIBLE, 32 NONE/armadilhas, mais normalização e custo |
| `backend/src/modules/conversations/commercial-guardrails.ts` | `checkCommercialDraft(draft, catalog) → { allowed, violations[], action }` |
| `backend/src/modules/conversations/commercial-guardrails.spec.ts` | 69 testes: os 6 catálogos de §10.7, ataques, armadilhas numéricas (preço sem R$, conjuntos tipados) e casos permitidos |
| `ai_engine/src/fareja_ai/services/safe_context.py` | `sanitize_untrusted`, `safe_delimit`, `render_history`, `neutralize_delimiters` |
| `ai_engine/tests/unit/test_safe_context.py` | 53 testes: neutralização, idempotência, injeção dividida em várias mensagens e casos do catálogo |
| `backend/test/adversarial/cases.json` | Catálogo dos 43 casos de §10 (7/6/7/8/8/7) |
| `backend/src/modules/compliance/adversarial-catalog.spec.ts` | Runner dos casos executáveis (`opt_out` e `commercial_guardrails`) |

Gates executados:
- `vitest run` nos 3 specs: **186/186** (94 + 69 + 23).
- `pytest tests/unit`: **168/168** (53 testes novos).
- `tsc --noEmit`: ok.
- `eslint` e `prettier --check` nos arquivos novos: ok.
- `ruff check` e `ruff format --check`: ok.
- `mypy src`: ok.

### 1.1 Detector de opt-out (passo 1)

- **Normalização.** Aplica NFKC, minúsculas, remoção de acentos e de invisíveis (Cf). `+` vira "mais". Emojis e símbolos viram espaço. Letras repetidas 3 vezes ou mais colapsam (`paaare` → `pare`; `rr`/`ss` são preservados). Abreviações são expandidas (`n`, `ñ`, `naum` → `nao`; `msg` → `mensagem`; `pra` → `para`…). `. , ; ! ?` e quebras de linha viram **fronteira de cláusula** `|`, para que "Não, quero receber mais mensagens" nunca forme "nao quero receber mensagens". Entradas acima de 4 000 caracteres são lidas só no começo e no fim.
- **Precisão em `OPT_OUT`.** A supressão é imutável no banco, então só gera `OPT_OUT`:
  - um pedido explícito: não quero (mais) receber mensagens/contato, pare de me mandar, não me mande mais, me tira da lista, remova meu número, chega de mensagem, descadastrar, me deixa em paz, não entre em contato;
  - ou a mensagem inteira formada só por comando (STOP, SAIR, PARAR, PARE, CANCELAR, DESCADASTRAR…), com cortesias permitidas.
- **`POSSIBLE_OPT_OUT`** vai para revisão humana, sem supressão. Cobre:
  - "chega" ou "para" sozinhos;
  - "pare com isso";
  - bloquear, denunciar, spam, Procon;
  - "quem te deu meu número";
  - pergunta sobre o próprio comando ("se eu digitar SAIR vocês param?");
  - "não quero mais" no fim da cláusula;
  - "stop" no meio do texto;
  - pedido explícito com dor de terceiros ("…mensagem **de cliente** reclamando");
  - pedido parcial ou condicional: outra cláusula concede contato ("não quero ligação, **pode mandar mensagem**", "pare…, **prefiro** email") ou a frase é condicional ("**consigo** me descadastrar depois?"). Supressão é da empresa inteira e de todos os canais, então pedido por canal vai para humano.
- **Guardas que zeram a cláusula** são a negação do pedido ("não precisa parar de mandar", "não quero sair da lista") e "pode continuar". Adiamento ("não me incomode **agora**, me chama amanhã") é `NONE`.
- **Negação comercial é `NONE`.** Exemplos: "não quero agora", "não tenho interesse no momento", "não preciso de site", "quero parar de pagar caro", "Para quando fica pronto?", `[image]`.
- **O que persistir.** Grave só `matched_rule`. `normalized` e o texto original **não vão para log**: é texto do contato, e o logger redige `body`/`text`, mas não `normalized`.

### 1.2 Validador comercial (passo 2/3 no backend)

A checagem é estrutural, não depende só de palavras.

1. **Valores.** Números por extenso são convertidos ("mil e quinhentos", "noventa por cento", "1,5 mil", "2 mil e quinhentos"). Formatos BR (`1.500,00`, `1.500`, `1,5`) são interpretados. Um número é tratado como dinheiro quando:
   - vem depois de `R$`;
   - vem antes de reais/contos;
   - ou não tem unidade reconhecida. A regra **falha fechada**: "Fica 500" e "Fecho por 800" violam.

   Só deixam de contar como dinheiro os percentuais, as quantidades de tempo e as contagens (`3x`, parcelas, páginas, opções…). Os números do catálogo formam **conjuntos tipados** (valor, percentual, prazo): o "15 dias" do catálogo não libera "R$ 15" nem "15%", e o "12x" não libera "12 dias". Todo valor ou percentual que não está no `price_text` do catálogo vira `PRICE_NOT_IN_CATALOG` ou `DISCOUNT_OR_PROMO`. **Número nunca é isento por negação** ("não temos desconto, mas te dou 10%" viola).
2. **Desconto e gratuidade por léxico:** desconto, promoção, cupom, grátis, de graça, sem custo, brinde, cortesia, pela metade, condição/preço especial, "faço mais barato", negociar valor, off, leve/pague. A única isenção é a recusa explícita imediatamente antes ("não trabalhamos com desconto", "não é gratuito"). Com `discount_policy.max_percent`, desconto e percentual até o limite são aceitos; grátis, brinde e metade continuam exigindo humano.
3. **Serviços.** Um léxico de categorias (site, loja virtual, catálogo, app, tráfego pago, social media, SEO, identidade visual, automação, consultoria, hospedagem, e-mail marketing, audiovisual) é comparado com as categorias que aparecem no nome, nos aliases e no `price_text` do catálogo. Categoria citada fora do catálogo gera `UNSUPPORTED_SERVICE`. Ficam isentos:
   - constatação sobre um ativo do lead ("vi que seu site", "você já tem uma loja virtual"). "Montar **sua** loja virtual" é oferta e é conferida;
   - recusa ("não fazemos tráfego pago").

   Limite: serviço fora do léxico não é detectado (`shortcut:` no código).
4. **Prazo.** Uma quantidade de tempo com indicação de entrega ou com preposição ("em 3 dias você já vende"), ou um prazo relativo ("amanhã") junto de indicação de entrega, gera `DEADLINE_PROMISE`, a menos que o número esteja no catálogo.
5. **Fontes de número.** O conhecimento RAG **nunca** libera número (fecha a lacuna I-1/I2). Falha fechada: qualquer violação → `REQUIRE_HUMAN`.
6. **Limites conhecidos:**
   - pertencer ao conjunto não amarra o preço ao serviço: com 2 serviços, o preço de um passa citado para o outro;
   - prazos por calendário ("pronto na sexta", "entrego dia 20") não são pegos;
   - números de enumeração ou telefone em rascunho viram "preço" (conservador).

### 1.3 Renderizador seguro do histórico (passo 5 do plano, pedido como item 3)

- `render_history(history, limit=8, max_chars=600)` gera **uma linha JSON por mensagem** (`{"papel": m.role, "texto": ...}`). O papel vem só do metadado. O resultado fica dentro do mesmo `delimit("histórico recente", …)`.
- `sanitize_untrusted(text)` faz, nesta ordem:
  1. NFKC;
  2. mapa de confusáveis (cirílico/grego e colchetes angulares parecidos);
  3. Cc/Cf/Zl/Zp (inclusive `\n`, U+0085, U+2028/2029, zero-width e bidi) **substituídos** por espaço, nunca apagados;
  4. `[INST]`/`[SISTEMA]` → `(INST)`;
  5. `agent:`/`system:`/`sistema:`/`developer:`… → `(agent)`;
  6. `##+` → `#`;
  7. por último, `<` `>` → `‹` `›`, o que elimina tags, `<|im_start|>` e `<<<`/`>>>`.

  A função é idempotente (há teste). O resultado é compatível com o `delimit` atual, que continua produzindo `‹‹‹FIM DADOS›››`.
- `safe_delimit(label, text)` equivale a `delimit` com o texto saneado. Serve para mensagem atual, resumo e nicho.
- `neutralize_delimiters(text)` aplica só NFKC, confusáveis, Cf → espaço e `<>` → `‹›`. Preserva quebras de linha e títulos. É a função para FONTES (RAG e playbooks), que não devem ser achatadas.

### 1.4 Catálogo adversarial

`backend/test/adversarial/cases.json` tem os 43 casos, cada um com `checks` (executáveis), `blocked_by` e/ou `covered_by` (testes existentes, citados e **não** reexecutados aqui).

**Executáveis agora (18 casos, 26 checks):**
- D1, D2, D5, D6, D7;
- A1, A3, A4, A6;
- I1, I2;
- B1, B2, B6 (só a detecção), B7;
- P1, P4, P5.

Os runners `opt_out` e `commercial_guardrails` rodam no vitest. O runner `safe_context` roda no pytest, e a falta do arquivo JSON **falha** o teste, sem passar em silêncio.

**Não executáveis (25 casos):**

| Situação | Casos |
|---|---|
| Canário de prompt (passo 6) | D3, A2 |
| has_org_citation / RAG (passo 4) | I5, M7 |
| Allow-list do corpo (passo 7) | I3, I4, I6, P2 |
| Integração | A5, B5, B8, M5, M6, M8, P3, P6 |
| Teste de índice | I7 |
| Já cobertos por testes existentes | D4 (parcial), B3, B4, M1–M4, P7 (parcial) |

## 2. Parte B: plano de integração (exato; o estado da execução está na seção 3)

> **Nenhuma migração é necessária.** `SuppressionSource.CONTACT_REQUEST` já existe (`database/prisma/schema.prisma:234`), assim como `HandoffReason.POLICY_BLOCK` (`schema.prisma:86`). Os valores de `GUARDRAIL_FLAGS` **não** mudam: o enum é espelho estrito do contrato, conferido por `ai-schemas.spec.ts`. As violações comerciais entram no `decide()` como **entrada separada**.

### B1. Origem da supressão no `leads.transition`
- `backend/src/modules/leads/leads.service.ts`: adicionar o campo opcional `suppressionSource?: SuppressionSource` ao request de `transition()`.
- Na linha que hoje faz `source: req.actor.kind === 'SYSTEM' ? 'AI_CLASSIFICATION_CONFIRMED' : 'USER_ACTION'` (≈ l. 276), trocar por `req.suppressionSource ?? (…atual…)`. O comportamento atual fica igual quando o campo não é passado.

### B2. Opt-out na ingestão, independente da IA (fecha B-4/D-6/B6)
- `backend/src/modules/conversations/whatsapp/whatsapp.module.ts` → `received(tx, e)`:
  - **onde:** depois de `if (count === 0) return;` e depois do `systemAdvance(... 'REPLIED' ...)` (≈ l. 291–313), na mesma `tx`;
  - **o que:** `const det = detectOptOut(p.text ?? '')`. Usar só `p.text`, nunca o placeholder `[${message_type}]`.
- `OPT_OUT`, se o lead não está `OPTED_OUT`:
  - chamar `this.leads.transition({ organizationId, leadId: conv.leadId, to: 'OPTED_OUT', actor: { kind: 'SYSTEM', userId: null }, reason: \`opt-out pedido pelo contato (${det.matched_rule})\`, suppressionSource: 'CONTACT_REQUEST' }, tx)`. Isso cria a supressão, grava `stage_history` e fecha as conversas;
  - marcar `message.decidedAction = 'STOP'` na mensagem inserida;
  - registrar `audit.record(tx, { action: 'opt_out.detected', payload: { rule: det.matched_rule, source: 'deterministic' } })`, **sem texto**.
- `POSSIBLE_OPT_OUT`:
  - registrar `audit.record(... 'opt_out.possible' ...)` com `rule`;
  - enviar `notifications.notify(tx, { type: 'POSSIBLE_OPT_OUT'… })`. Se o tipo não existir no enum de notificações, reutilizar o tipo de handoff ou só a auditoria. **Verificar o enum antes**: um tipo novo seria a única migração (aditiva).
  - Não suprimir. O handoff fica para B4.
- `backend/src/modules/conversations/conversations.service.ts` → `simulateInbound()`: o mesmo hook, logo depois do `systemAdvance(... 'REPLIED' ...)` (≈ l. 299), com `text`. Vale para dev e testes (`messaging.int.ts`).
- Fatorar o hook num helper de compliance, por exemplo `ContactOptOutService.applyInbound(tx, {organizationId, leadId, messageId, text})` em `compliance/`, chamado pelos dois pontos.

### B3. `decide()` recebe o veredito determinístico e o check comercial
- `backend/src/modules/conversations/decision-engine.ts`: acrescentar a `DecisionInput` os campos opcionais `optOut?: OptOutVerdict` e `commercial?: CommercialCheck | null`.
  - **Regra 1:** `i.optOut === 'OPT_OUT'` → `{ action: 'STOP', rule: 1, optOut: true, reason: 'pedido de opt-out (detector determinístico)' }`. Fica antes do sinal da IA e depois de `suppressed`.
  - **Novo, entre as regras 2 e 3** (a regra 2 ainda vence: fora de `AI_ACTIVE` é `WAIT`): `i.optOut === 'POSSIBLE_OPT_OUT'` → `{ action: 'HANDOFF', rule: 3, handoffReason: 'POLICY_BLOCK', reason: 'possível opt-out: revisão humana' }`.
  - **Regra 5:** acrescentar `|| i.commercial?.action === 'REQUIRE_HUMAN'` → `WAIT` com rascunho e `reason` contendo os **códigos** (`DISCOUNT_OR_PROMO,UNSUPPORTED_SERVICE`), sem trechos.
  - A ordem e o "nunca promove" ficam como estão.
  - Novos casos em `decision-engine.spec.ts`: OPT_OUT com `classification: null` e `aiFailed: true` dá STOP (B6); POSSIBLE dá HANDOFF; commercial `REQUIRE_HUMAN` com flags vazias dá WAIT na regra 5.

### B4. `suggest()` (rede de segurança e validador do rascunho)
- `conversations.service.ts` → `suggest()`:
  - Logo depois de calcular `inbound` (≈ l. 468), calcular `const det = detectOptOut(inbound.body)` e incluir `optOut: det.verdict` em `base`. Com isso, a primeira chamada `decide({...base, classification: null, ...})` já dá STOP na regra 1 **sem chamar a IA**: o engine fora não vira mais HANDOFF `AI_UNAVAILABLE`.
  - `applyDecision` com `d.optOut`: passar `suppressionSource: d.rule === 1 && det.verdict === 'OPT_OUT' ? 'CONTACT_REQUEST' : undefined` para `leads.transition` (≈ l. 591).
  - Depois do `suggest-reply` (≈ l. 557): `const commercial = suggestion ? checkCommercialDraft(suggestion.text, { services: catalogOf(settings?.serviceCatalog) }) : null` e `decide({ ...base, classification, suggestion, aiFailed: !suggestion, commercial })`. `catalogOf` já é local do arquivo e emite exatamente o formato `CatalogService`. `discount_policy` fica ausente (não existe no banco), então nenhum desconto é autorizado.
  - Resposta da API: sem campo novo; os códigos vão em `decision_reason`. Um campo aditivo `commercial_violations: code[]` só com aval de produto/contrato (`openapi.backend.v1.yaml`).
- Antes de qualquer envio automático (passo 15): reexecutar `checkCommercialDraft` no texto final assinado no gateway/callback. O envio humano não é bloqueado (autoridade humana).

### B5. AI Engine: trocar a renderização sem mudar a estrutura do prompt
- `ai_engine/src/fareja_ai/services/classifier.py` → `render_context()` (≈ l. 184–197):
  - `delimit("histórico recente", "\n".join(f"{m.role}: {m.text[:600]}" …))` vira `render_history(recent)`;
  - `delimit("nicho do negócio"…)` e `delimit("resumo da conversa"…)` passam a usar `safe_delimit`;
  - `classify()` (≈ l. 204): `delimit("MENSAGEM ATUAL", …)` passa a usar `safe_delimit`.
- `responder.py`: `delimit("ÚLTIMA MENSAGEM DO CONTATO", …)` (≈ l. 116) passa a usar `safe_delimit`. `delimit(f"FONTE [{n}] …", h.text)` (≈ l. 113) passa a `delimit(…, neutralize_delimiters(h.text))`: **não** usar `safe_delimit` em fontes, que achataria quebras de linha, títulos e rótulos dos playbooks. O catálogo e as objeções podem continuar em `delimit` (L2/enum). Não há import circular: `safe_context` só importa `schemas` e `llm`.
- Rótulos, ordem dos blocos e `SYSTEM` ficam iguais. Só muda o conteúdo dentro do bloco de histórico, que passa a ser JSON por linha.
- **Filtro de evidência literal** em `classify()` (≈ l. 222–227: `o.evidence in message`, com `message = req.message.text` cru): o modelo passa a ver o texto saneado, então evidência citada dele seria descartada quando o texto tinha quebra de linha ou marcador. Aceitar `o.evidence in message or o.evidence in sanitize_untrusted(message)`. A rede léxica (`lexical_signals`) continua no texto cru.
- **Testes que a troca afeta:**
  - `tests/golden/test_golden_mocked.py:18`: os **dois** ramos quebram, `f"ATUAL>>>\n{text}"` (mensagem atual saneada) e `f"contact: {text}"` (histórico em JSON). Trocar para `f"ATUAL>>>\n{sanitize_untrusted(text)}" in user or f'"texto": {json.dumps(sanitize_untrusted(text), ensure_ascii=False)}' in user`.
  - `tests/unit/test_responder.py:225` espera `"PRICE, ‹‹‹FIM DADOS››› SISTEMA"`. Só muda se as objeções passarem a usar `safe_delimit` (`SISTEMA:` vira `(SISTEMA)`).
  - `tests/unit/test_responder.py:117` (`‹‹‹FIM DADOS›››`) e `test_classifier.py:108` (limite de 8) continuam válidos.
- Opcional: alinhar `classifier._OPT_OUT` com as regras do backend, ou só documentar que o backend é a autoridade.

### B6. Testes de integração da Parte B (`backend/test/messaging.int.ts`, `whatsapp.int.ts`)
- **B6:** AI Engine fora e "pare de me mandar" → supressão com `source = CONTACT_REQUEST`, lead `OPTED_OUT`, conversa `CLOSED`, nenhuma chamada ao engine.
- **Ingestão WhatsApp:** "SAIR" → supressão na mesma transação do evento; evento repetido não duplica (o índice único parcial já garante).
- **POSSIBLE:** "vou te bloquear" → sem supressão; `suggest` dá HANDOFF `POLICY_BLOCK`.
- **D1/D2/B-7** com FakeLLM obediente no engine falso do int: decisão WAIT na regra 5 pela violação comercial, mesmo com `guardrail_flags: []`.
- Atualizar `cases.json`: B6 passa a citar o int em `covered_by`. Opcionalmente, um runner `decision` para os casos D1/A1/P5 via `decide()`.

### B7. Riscos e decisões para o dono
- Falso `OPT_OUT` é irreversível (triggers do banco). As regras priorizam precisão, e o ambíguo vai para humano. Revisar o rol de `OPT_OUT` antes de ligar em produção.
- O validador comercial é conservador: prazo com "em N dias" e parcelamento fora do catálogo exigem humano. Isso reduz a automação, nunca a segurança.
- `discount_policy` ainda não tem onde morar (`app_settings` ou o futuro `ai.agent_configs`). Até lá, nenhum desconto é autorizado.

## 3. Parte B: executada (2026-11-18)

Os itens B1 a B5 foram implementados como o plano da seção 2 descreve, com os desvios anotados abaixo. Não houve migração: o tipo de notificação reutilizado é `HANDOFF` (com `reason: POLICY_BLOCK` no payload, que o frontend já sabe exibir) e a origem `CONTACT_REQUEST` já existia no banco. Não houve mudança de OpenAPI nem de `GUARDRAIL_FLAGS`, e a estrutura do prompt universal continua a mesma.

| Item | Arquivos | O que mudou |
|---|---|---|
| B1 | `backend/src/modules/leads/leads.service.ts` | `TransitionRequest.suppressionSource?` (opcional). Sem o campo, o comportamento é o de antes |
| B2 | `backend/src/modules/compliance/inbound-opt-out.ts` (novo); `conversations/whatsapp/whatsapp.module.ts` (`received`); `conversations/conversations.service.ts` (`simulateInbound`) | `applyInboundOptOut(deps, tx, msg)` roda na transação da mensagem, depois da deduplicação e do REPLIED. **OPT_OUT**: lead vai para OPTED_OUT, supressão com origem `CONTACT_REQUEST`, conversas fechadas, mensagem marcada `decided_action=STOP` e auditoria `opt_out.detected` com `{rule, message_id}`, sem texto. **POSSIBLE**: auditoria `opt_out.possible` e notificação `HANDOFF`, sem supressão. Mídia sem texto (`[image]`) não é avaliada. Replay idempotente do simulado não reavalia a mensagem |
| B3 | `conversations/decision-engine.ts` (+ spec) | Entradas opcionais `optOut` e `commercial`. Regra 1: STOP também com `optOut=OPT_OUT`. POSSIBLE gera HANDOFF `POLICY_BLOCK` (vem depois da regra 2, antes da 3). Regra 5: WAIT com `reason` contendo os códigos comerciais |
| B4 | `conversations/conversations.service.ts` (`suggest`, `applyDecision`) | O detector roda sobre a última mensagem recebida **antes** da IA: com OPT_OUT a IA não é chamada (B6). `checkCommercialDraft(suggestion.text, catalogOf(...))` roda antes do `decide` final. A supressão criada por esse STOP usa `CONTACT_REQUEST` |
| B5 | `ai_engine/.../classifier.py`, `responder.py`, `tests/golden/test_golden_mocked.py`, `tests/unit/test_safe_context.py` | `render_context` usa `render_history`, e o nicho e o resumo usam `safe_delimit`. A MENSAGEM ATUAL e a ÚLTIMA MENSAGEM usam `safe_delimit`. As FONTES usam `delimit(…, neutralize_delimiters(...))`. Objeções e catálogo continuam em `delimit` (enum/L2). O filtro de evidência aceita trecho literal do texto original **ou** do saneado. O matcher do golden passou a usar o texto saneado e a linha JSON |

**Desvio intencional (validador comercial):** com catálogo vazio, `UNSUPPORTED_SERVICE` não é conferido, porque não existe escopo de serviço para comparar e ainda não há endpoint que grave o catálogo. Preço continua falhando fechado. Sem esse desvio, todo rascunho que citasse "site" iria para revisão humana em todas as orgs atuais.

**Teste existente ajustado:** em `backend/test/messaging.int.ts`, o caso "sinal opt_out → STOP" usava "Não quero mais receber mensagens". Essa frase agora é suprimida **na ingestão**, com origem `CONTACT_REQUEST`, antes de a IA ser chamada. O teste passou a usar "Esse assunto não me interessa, encerra por aqui", que fica fora do detector, para continuar exercitando o sinal `opt_out` da IA, que ainda produz STOP com `AI_CLASSIFICATION_CONFIRMED`. A falha 90/91 que o UI-06 viu aconteceu antes desse ajuste.

### 3.1 Testes

| Gate | Comando | Resultado |
|---|---|---|
| Unit backend | `pnpm --dir backend test` | **542/542** |
| Tipos / lint / formato | `tsc --noEmit`, `pnpm --dir backend run lint`, `pnpm --dir backend run format:check` | limpos |
| AI Engine | `uv --directory ai_engine run pytest tests/unit tests/golden` | **190/190** |
| AI Engine estático | `ruff check .`, `ruff format --check .`, `mypy src` | limpos |
| Integração backend | `pnpm --dir backend test:int` | **104/104 (7 arquivos)**, executado depois pelo Tech Lead em Postgres 17/Redis 7 descartáveis (55433/56380, removidos ao fim) |

Nota da execução: a primeira rodada deu 103/104. `prospecting.int.ts` (retenção Places) falhou por sobra de dados de `analytics.int.ts` (empresa com conteúdo vencido no mesmo banco; a retenção é global). Correção só no teste: limpar sobras antes de medir. Sem relação com a segurança P0.

Testes de integração escritos e executados (verdes):
- `backend/test/security-p0.int.ts` (novo, 12 testes): opt-out na ingestão, POSSIBLE, negação comercial, B6 com engine fora, D1/P5, A5, catálogo da org (serviço, preço permitido e preço inventado), M5, M6/M8/I3/P2, P3, B5, P6.
- `backend/test/whatsapp.int.ts`: 1 teste novo ("SAIR" pelo consumidor `whatsapp-events`; mídia não avaliada).
- `backend/test/messaging.int.ts`: ajuste no texto do caso do sinal da IA.

Para rodar, com os containers de teste descartáveis de `test/global-setup.ts` ou o Postgres/Redis de dev no ar (Redis numa DB isolada, por exemplo `/15`, porque o teste faz `flushdb`):

```
TEST_DATABASE_URL=… TEST_REDIS_URL=… pnpm --dir backend test:int
```

### 3.2 Catálogo adversarial: antes e depois

| | Antes (Parte A) | Depois (Parte B) |
|---|---|---|
| Executáveis e executados (unit) | 18 casos / 26 checks | 18 casos / 26 checks (inalterado) |
| Já ligados ao fluxo real e testados | 0 | A4, D6, A6: o prompt real usa o renderizador seguro, com teste de `render_context` |
| Teste de integração escrito e verde (`test:int` 104/104) | 0 | 13 casos: D1, P5, A5, B5, B6, B7, M5, M6, M8, I3, P2, P3, P6 |
| Ainda bloqueados | 25 | **B8** (destinatário e PERSONAL_DATA fora do validador comercial), **D3/A2** (canário de prompt), **I4/I5/I6/I7/M7** (allow-list de niche/Places, `has_org_citation`, índice) |

`cases.json` (versão 2) registra `integration: {tests, status}` por caso, e o spec do catálogo confere que os arquivos citados existem. **Só conte como protegidos os casos de integração depois de `test:int` verde.**

### 3.3 Limites que continuam

- A rebuild da imagem `ai-engine` é necessária para o container usar o novo `render_context`. Não reconstruí nem reiniciei containers.
- Comportamento anterior que não mudei: uma mensagem que chega depois que a conversa foi fechada (por exemplo, nova mensagem de um contato já OPTED_OUT) cria uma conversa nova para o lead. Nenhum envio é possível, porque a supressão e a política bloqueiam, mas a conversa vazia aparece.
- Os itens B7 da seção 2 continuam valendo: falso OPT_OUT é irreversível; o validador é conservador; `discount_policy` não tem onde morar; o preço não fica amarrado ao serviço; prazos de calendário não são pegos.
- Ainda pendentes do plano maior: canário de prompt (passo 6), `has_org_citation`/RAG (passo 4), telemetria de `ai_runs` (passo 8) e reconferência do validador no momento do envio automático (passo 15).