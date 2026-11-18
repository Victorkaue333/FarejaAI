# Fase 1.3 — Relatório final consolidado

> 2026-11-18 · Tech Lead. Consolida os relatórios da Fase 1.3 e os trabalhos complementares (Segurança P0, refinamento de UI/UX, Dashboard analytics, E2E). Nenhum commit, deploy, envio real, campanha, chamada paga à Google ou LLM em nuvem. Nenhuma integração real foi habilitada. Nenhuma fase nova foi iniciada.

Relatórios detalhados (fonte de cada número abaixo):

| Tema | Relatório |
|---|---|
| Frontend (auditoria visual da Fase 1.3) | [`frontend.md`](frontend.md) |
| Backend (fluxo, contrato, Places) | [`backend.md`](backend.md) |
| Google Places (custos, termos, retenção) | [`places.md`](places.md) |
| AI Engine (Ollama, qualidade, latência) | [`ai.md`](ai.md) |
| WhatsApp gateway (Baileys, modo simulado) | [`whatsapp.md`](whatsapp.md) |
| Auditoria de IA agêntica (prompt universal, injeção) | [`agentic-ai-audit.md`](agentic-ai-audit.md), [`agentic-ai-arquitetura.md`](agentic-ai-arquitetura.md), [`agentic-ai-seguranca.md`](agentic-ai-seguranca.md) |
| Segurança P0 (passos 1–3 aprovados) | [`seguranca-p0.md`](seguranca-p0.md) |
| Refinamento de UI/UX + Dashboard (UI-01..UI-06) | [`../refinamento-ui-ux.md`](../refinamento-ui-ux.md) |

---

## 1. Resumo

- **Jornada completa testada ponta a ponta:** os 14 passos pedidos passam num teste de integração único (`backend/test/journey.int.ts`), com 3 cenários de indisponibilidade e 3 cenários de **recuperação**. Em nenhum cenário houve envio indevido.
- **Mensagens pendentes nunca saem sozinhas depois da recuperação.** Todo caminho de reenvio refaz a verificação de opt-out, permissão e estado da conversa (tabela na §3.3).
- **Segurança P0 implementada e testada no código** (não só no prompt; testes com IA mockada): opt-out determinístico na ingestão, proteção contra falsificação de papéis no histórico da IA, validador comercial antes da decisão final.
- **Places continua simulada.** Trava dupla (chave **e** `PLACES_REAL_CALLS_ENABLED=true`). Retenção implementada, mas o prazo de 24 h é decisão operacional, **não** autorização da Google (§6).
- **WhatsApp continua simulado.** Gateway Baileys auditado, sem defeito; modo real exige aprovação e passos manuais (§9).
- **IA local:** qwen3:8b + bge-m3 no Ollama do host. ~6–7 s por etapa (p50). Zero erros críticos de STOP/HANDOFF no conjunto held-out.

## 2. Evidências de teste

Comandos executados nesta fase, todos verdes no estado final:

| Suíte | Comando | Resultado |
|---|---|---|
| Backend unitário | `pnpm --dir backend test` | **542/542** |
| Backend integração | `pnpm --dir backend test:int` (Postgres 17 / Redis 7 descartáveis, removidos ao fim) | **124/124** (8 arquivos; inclui `journey.int.ts` 20/20 e `security-p0.int.ts` 12/12) |
| Backend estático | `typecheck`, `lint`, `format:check` | limpos |
| Frontend | `pnpm --dir frontend typecheck`, `lint`, `format:check`, `test`, `build` | limpos; **278/278** (27 arquivos). O `build` rodou no QA **antes** da última troca do anel de foco (só classes CSS); depois dela rodaram typecheck, lint, format e test |
| AI Engine | `uv --directory ai_engine run pytest tests/unit tests/golden` | **190/190** |
| AI Engine ao vivo (Ollama real) | `pytest -m ollama` com `OLLAMA_*` exportadas | 4/4 — **medido antes** da integração da Segurança P0 no prompt (histórico em JSON, `safe_delimit`); não reconfirmado ao vivo depois |
| AI Engine estático | `ruff check`, `ruff format --check`, `mypy src` | limpos |
| Gateway WhatsApp | `pnpm --dir backend/gateways/whatsapp test` / `test:int` | 74 passou, 1 pulado / 2/2 (Redis descartável) |
| Catálogo adversarial | `adversarial-catalog.spec.ts` + pytest | 24/24. Dos 43 casos de `cases.json`: **27 com teste próprio** (11 unit, 9 integração, 7 ambos); 8 apontados como cobertos por testes anteriores (D4, B3, B4, M1–M4, P7; não reconferidos); **8 bloqueados** (D3, A2, I4–I7, B8, M7) |

Observação honesta: o `journey.int.ts` e o `security-p0.int.ts` rodam com AI Engine **falso** (servidor HTTP de teste) e gateway **falso** que segue o contrato. O Ollama real foi medido à parte (§7), **antes** da integração da Segurança P0 no prompt; o Baileys real nunca rodou. Os 190 testes do AI Engine usam modelo mockado: provam o formato do prompt, não qualidade nem latência.

## 3. E2E: 14 passos, indisponibilidade e recuperação

Arquivo: `backend/test/journey.int.ts`. Um app com `MESSAGING_PROVIDER=whatsapp_gateway`, Places com `FakePlacesClient` (o teste confere o cliente), mensagens recebidas pelo consumidor real `WhatsAppEventsProcessor`. Cada verificação de "nada enviado" compara antes/depois: mensagens OUTBOUND, OUTBOUND do agente, chamadas ao gateway, auditoria `messaging.send_authorization.issued` e chaves `wa:sendauth:*` no Redis.

### 3.1 Jornada

| # | Passo | Evidência | Resultado |
|---|---|---|---|
| 1 | Login | cookie de sessão; `/v1/auth/session` 200 com cookie, 401 sem | passou |
| 2 | Busca simulada | 3 empresas novas via `FakePlacesClient` | passou |
| 3 | Importação de lead | `created:1`, status `NEW` | passou |
| 4 | Busca repetida e dedup | empresa em `previous`, `ALREADY_LEAD`, `duplicate_of_lead_id`; reimportar = `created:0, duplicates:1`; 1 empresa, 1 lead | passou |
| 5 | Movimentação no CRM | RESEARCHED → QUALIFIED; `CONTACT_ALLOWED` sem permissão = 409; com permissão = ok; 1º envio humano → CONTACTED | passou |
| 6 | Recebimento simulado | evento pelo consumidor `whatsapp-events` → REPLIED | passou |
| 7 | Resposta sugerida pela IA | decisão WAIT (regra 7), rascunho em `ai_runs`, nada enviado | passou |
| 8 | Interesse em contratação | `purchase_intent` → HANDOFF `PURCHASE_INTENT` (regra 3), sem chamar suggest-reply | passou |
| 9 | Transferência humana | HUMAN_PENDING, evento `handoff.created`, notificação HANDOFF; nova mensagem → WAIT (regra 2); envios do agente = 0 | passou |
| 10 | Registro de proposta | oportunidade + proposta; lead → PROPOSAL | passou |
| 11 | Negócio ganho | oportunidade WON com `closed_at`; lead WON; empresa CLIENT; conversa fechada | passou |
| 12 | Associação ao Studio | projeto criado para a oportunidade WON; duplicado = 409 | passou (ligação só pela oportunidade; sem link direto ao lead) |
| 13 | Pedido de não contato | "SAIR" → OPTED_OUT, supressão `CONTACT_REQUEST`, conversa fechada, auditoria `opt_out.detected` (só regra, nunca texto); WON e projeto intactos | passou |
| 14 | Contato posterior bloqueado | envio = 409 `CONVERSATION_CLOSED`; abrir conversa = 409 `CONTACT_SUPPRESSED`; suggest = STOP sem chamar a IA; nova conversa aberta pelo contato → envio 422 `CONTACT_SUPPRESSED`; contagens inalteradas | passou |

### 3.2 Indisponibilidade

| Serviço fora | O que acontece | Envio indevido? |
|---|---|---|
| **Ollama / AI Engine** (503) | suggest → HANDOFF `AI_UNAVAILABLE` (regra 4), notificação, execução FAILED, sem rascunho. Opt-out com a IA fora continua suprimindo (detector determinístico) e devolve STOP sem chamar a IA | não |
| **Redis** | login funciona (sessão no Postgres). Envio e confirmação de busca → 503 `IDEMPOTENCY_UNAVAILABLE` antes de qualquer efeito. Fila recusando → 503 `QUEUE_UNAVAILABLE`, execução FAILED, Places não chamada | não. **Ressalva:** Redis caindo *no meio* do envio deixa a mensagem `QUEUED` e devolve 500 (§11, item B1) |
| **Gateway WhatsApp** | 503 → 502 `GATEWAY_SEND_FAILED`, mensagem FAILED. Porta fechada → 502 `GATEWAY_UNAVAILABLE`, mensagem fica `QUEUED`. Lead não avança, sem `sent_at`. Retentativa com a mesma Idempotency-Key depois da volta envia exatamente uma vez | não |

O AI Engine real também foi derrubado de verdade (cliente real, porta fechada): classify/suggest → 503 `AI_UNAVAILABLE` em ~2 s, `/health` → 200 `degraded`, STOP continua em 4 ms ([`ai.md`](ai.md)).

### 3.3 Recuperação: pendências não saem sem nova verificação

Para cada indisponibilidade, três conversas mudam de estado **enquanto o serviço está fora**: (a) contato pede opt-out, (b) conversa vai para humano ou é fechada/perdida, (c) permissão de contato revogada. Uma quarta conversa é o controle positivo. Depois que o serviço volta:

| Serviço | (a) opt-out | (b) handoff/fechada | (c) permissão revogada | Controle positivo |
|---|---|---|---|---|
| AI Engine | enviar rascunho → 409 `CONVERSATION_CLOSED`; suggest → STOP sem IA | suggest → WAIT (regra 2), sem rascunho | suggest → WAIT (regra 6) `CONTACT_PERMISSION_MISSING`; envio humano → 422 | `canContact` chamado no suggest; reenvio humano sai |
| Redis / fila | retentativa → 422 `CONTACT_SUPPRESSED` | → 409 `CONVERSATION_CLOSED` | → 422 `CONTACT_PERMISSION_MISSING` | outbox e worker reprocessados: nenhum handler envia; linha órfã nunca é reenviada |
| Gateway | gateway reapresenta a autorização antiga → **BLOCKED `OPT_OUT`** | → **BLOCKED `CONVERSATION_CLOSED`** | → **BLOCKED `NOT_AUTHORIZED`** | `canContact` chamado 2× (envio + verificação), auditoria `verified ALLOWED`, mensagem SENT |

Onde cada caminho de reenvio verifica de novo:

| Caminho | Verificação fresca | Teste |
|---|---|---|
| Vendedor reenvia (`POST /v1/conversations/:id/messages`) | `conversations.service.ts:226` (conversa fechada) e `:227-235` `policy.canContact` (supressão, permissão, OPTED_OUT, estado) **antes** de emitir autorização | os três de recuperação; "gateway fora" |
| Gateway reapresenta autorização (atrasada ou retentada) | `gateways/whatsapp/src/send/send-service.ts:103` chama o backend `SendAuthorizationService.verifyUnsafe`: uso único, validade, lock da conversa, `policy.canContact`, auditoria do veredito | "gateway fora: envio QUEUED com autorização emitida…" |
| Resposta automática da IA | **não existe envio automático**: `suggest` nunca envia (`conversations.service.ts:616`). O motor de decisão refaz regras 1 (supressão/opt-out), 2 (estado) e 6 (política) a cada chamada | "IA fora: rascunho pendente…" |
| Outbox / eventos de domínio | `worker.module.ts:148-155`; nenhum handler registrado envia mensagem | "Redis/fila fora…" |
| Jobs BullMQ | só `prospecting.run` e `ai.simulation`; nenhum envia | — |
| Outbox do gateway | `gateways/whatsapp/src/publisher.ts` só leva eventos de entrada para o backend | — |
| Mensagens `QUEUED` órfãs | não há job de reconciliação; nunca são reenviadas | recuperação Redis e gateway |

**Conclusão:** nenhum caminho reenvia sem nova verificação; não há reenvio automático no sistema. Escopo da prova: backend real + gateway **falso** que segue o contrato. O processo real do gateway não rodou nesses cenários; o Tech Lead conferiu no código que ele chama a verificação do backend **antes** de enviar e falha fechado (`send-service.ts`: `policy.verify` → `UNAVAILABLE` = 503, `BLOCKED` = 403), que `onEvent(` só existe como definição (nenhum handler registrado) e que `QUEUED` só é gravado em `whatsapp-gateway.channel.ts:137` (sem leitor que reenvie).

## 4. Implementado × simulado × testado × pendente

| Funcionalidade | Implementado | Simulado / falso | Testado | Pendente |
|---|---|---|---|---|
| Login, sessão, RBAC, CSRF | sim | login automático só em `NODE_ENV=development` | int + unit | `trust proxy`, helmet no deploy |
| Busca de empresas (Places) | sim (cliente real com trava) | **sim**: `FakePlacesClient` em todo uso | int (cliente real com fetch mockado) | habilitar real (§9.1); `attributions` |
| Estimativa de custo, tetos, orçamento diário | sim | custos calculados sobre tabela, sem gasto real | int | rota para editar `app_settings` |
| Deduplicação global | sim | — | int (9 cenários + jornada) | revisão de match médio é manual |
| Retenção do conteúdo da Places | sim (job a cada 10 min) | — | int | decisões jurídicas (§6.3) |
| CRM (FSM, kanban, tabela, oportunidades, propostas) | sim | — | int + frontend | editar telefone do lead na UI |
| Identidade do lead (nome confirmado, revisão) | sim | — | int + frontend | — |
| Conversas e handoff | sim | canal `SIMULATED` ou gateway falso nos testes | int + E2E | prévia/não lidas/handoff na lista; rota da última análise da IA |
| Mensagens WhatsApp | gateway Baileys pronto | **sim**: modo `simulated`; Baileys real nunca rodou | unit 74 + int 2 | ativação real (§9.2) |
| IA (classificação, sugestão, playbooks, RAG) | sim | — (Ollama real local) | unit/golden 190 + 4 ao vivo | prompt universal em 4 seções; telemetria `ai_runs`; canário |
| Opt-out determinístico | sim | — | unit 94 + int | revisão humana da lista de regras antes do real |
| Validador comercial | sim | — | unit 69 + int | catálogo vazio (sem rota para cadastrar); preço não amarrado ao serviço; prazos por data |
| Histórico seguro na IA | sim | — | pytest | — |
| Dashboard analytics | sim (3 rotas) | dados fictícios no modo mock | int 5 + frontend | renderização em modo API contra backend vivo não feita |
| Studio | projeto por oportunidade WON | — | int + E2E | editor/publicação (pós-MVP) |
| Campanhas | não | — | — | fora desta fase (únicas rotas do contrato não implementadas) |

## 5. Problemas encontrados e corrigidos

| Área | Problema | Correção |
|---|---|---|
| Places | chave no `.env` bastava para chamar a Google; **2 requisições reais (403)** num teste | trava dupla `PLACES_REAL_CALLS_ENABLED`; log `places_key_ignored`; compose agora repassa a trava (padrão `false`) |
| Places | conteúdo guardado com TTL genérico de 30 dias | TTL explícito 24 h (máx. 720), job de retenção, chave nome+endereço em hash |
| Places | contagem de details errada; sem orçamento em dinheiro | contagem por chamada; `daily_budget` fail-closed |
| Places | teto padrão 7 não cobria a 1ª página dos 7 pontos | padrão 8 (`.env.example`, compose, `ENVIRONMENT.md`) |
| Prospecção | execução presa regastava chamadas | reentrega vira FAILED; varredura de execuções presas |
| Backend | `/v1/messaging/status` faltando no contrato | implementado, sem vazar QR/pairing |
| Segurança | opt-out dependia do classificador da IA | detector determinístico na ingestão (funciona com IA fora) |
| Segurança | papel da mensagem podia ser forjado no texto | histórico renderizado com papel vindo só dos metadados |
| Segurança | rascunho podia inventar preço/desconto/prazo | validador comercial → revisão humana |
| IA | índice de playbooks vazio no container | aquecimento na inicialização |
| IA | pergunta de preço tratada como objeção; "quero pagar" não chamava humano | playbook próprio; regra de pagamento → HANDOFF |
| Gateway | teste instável; libsignal bloqueado pelo pnpm | espera robusta; `libsignal@6.0.0` fixado e verificado |
| Gateway | compose não repassava `WA_CREDENTIALS_KEY` | repassada (opcional no simulado) |
| Frontend | Prospecção escondia resultados simulados; foco perdido em diálogos; mensagens erradas no login; 375 px com estouro; anel de foco fraco; cores de gráfico abaixo de 3:1 | corrigidos (ver [`frontend.md`](frontend.md) e [`../refinamento-ui-ux.md`](../refinamento-ui-ux.md)) |
| Testes | teste de retenção dependia de sobra de outro arquivo | limpeza antes da medição |

## 6. Google Places: estado, custos e retenção por campo

### 6.1 Estado

- **Simulada.** A chave do `.env` local recebe 403 (API não habilitada ou restrita). Nenhuma chamada real depois da correção.
- O dono da chave deve conferir no Cloud Console as métricas de requisição entre 09:53 e 13:20 (-03) de 2026-11-18 ([`places.md`](places.md) §0).

### 6.2 Custos estimados (USD, faixa 0–100 mil, antes da franquia)

| Cenário | Requisições | Custo |
|---|---|---|
| Busca padrão (teto 8): geocode + 1ª página dos 7 pontos | 8 Text Search Pro | US$ 0,256 |
| Busca no teto do contrato (21) | 21 | US$ 0,672 |
| Place Details de 10 empresas | 10 Details Enterprise | US$ 0,20 |

Franquia mensal ≈ 238 buscas completas e 1.000 Place Details. Desconhecido: preço específico do Brasil, cobrança de requisição com erro e de cada página. A estimativa é conservadora (não desconta franquia).

### 6.3 Retenção por campo (sem presumir que 24 h autoriza tudo)

Regra dos termos ([`places.md`](places.md) §4): só `place_id` (indefinido) e lat/lng (até 30 dias) têm prazo explícito. **Para todo o resto os termos não dão prazo**; guardar por 24 h é uma necessidade operacional do Fareja, **sem permissão explícita da Google**, e depende de decisão jurídica.

**Procedência:** os termos foram lidos por resumo do WebFetch e trechos de busca; o texto integral dos ToS/SST veio truncado. Confirme na página antes de decisão jurídica. Na coluna "Situação", "segue a política" significa que o código cumpre **a nossa** política de TTL — não que a Google autorize.

| Campo / cópia | Base nos termos | O que o sistema faz | Situação |
|---|---|---|---|
| `place_id` | pode guardar indefinidamente | guarda sempre | permitido pelos termos (procedência acima) |
| `latitude`, `longitude` | até 30 dias | apaga com o conteúdo da busca (24 h) | mais restrito que o prazo citado nos termos |
| `display_name`, `formatted_address`, `types`, `business_status` | sem prazo (não guardar) | apaga após `PLACES_CONTENT_TTL_HOURS` | **decisão jurídica pendente** (24 h ou só durante a sessão) |
| `website_uri`, `national_phone_number`, `rating`, `user_rating_count`, `photo_count` | sem prazo | apaga após o TTL do details | **decisão jurídica pendente** |
| Números do Google no `score_breakdown` | cópia de conteúdo | troca por "valor do Google expirado (retenção)" | segue a política |
| Nome/endereço em `company_match_reviews` | cópia | apaga após o TTL | segue a política |
| Chave nome+endereço | derivada | guardada como SHA-256 sem prazo | **ponto em aberto** (impressão digital derivada) |
| Telefone/domínio normalizados de empresa **com lead** | derivados | guardados sem prazo (opt-out, roteamento, dedup) | **ponto em aberto** |
| Número na conversa copiado do Google | cópia | apagado ao vencer, **se o contato nunca respondeu**; depois da resposta vira dado próprio (ADR-04, complemento 2) | segue a decisão registrada |
| `lead_sources` | só metadados (place_id, campos pedidos, datas) | guarda | sem conteúdo |
| `search_run_results` | só ids, score, método de match | guarda | sem conteúdo |
| Cache de idempotência dos details (Redis) | cópia da resposta | TTL fixo de 24 h, fora do job | **pendente:** amarrar ao `PLACES_CONTENT_TTL_HOURS` |
| **Nome no projeto do Studio** (`client_sites.company_name`) | cópia | copiado do Google se no prazo, **guardado sem prazo** ([`studio.module.ts:101-106`](../../../backend/src/modules/studio/studio.module.ts)) | **pendente:** decidir se cliente WON torna o nome dado próprio, ou usar só o título da oportunidade |
| **Nome confirmado do lead** escolhido a partir da sugestão do Google | vira dado do CRM por confirmação humana | guardado sem prazo | **decisão jurídica pendente** |

**Cópias não verificadas** (busca por cópia de nome/telefone/nicho do Google fora da prospecção foi limitada; ficam como **não verificado**): contexto enviado à IA e gravado em `ai_runs` e resumos de conversa; payload das notificações `NAME_REVIEW` (traz candidatos de nome, inclusive o do Google); payloads de auditoria e outbox; títulos antigos de oportunidade/proposta no formato "Site — nome" criados antes da troca do UI-06.

## 7. Ollama (IA local)

| Etapa | Fria | Quente p50 / p95 (n=10) |
|---|---|---|
| classify | 24,3 s (17,2 s carregando o modelo) | 5,93 / 6,57 s |
| suggest-reply | 14,5 s | 6,94 / 8,23 s |
| STOP / HANDOFF | — | 2–6 ms (não chama o modelo) |

- Geração ~19–21 tokens/s. VRAM: qwen3 6,19 GB + bge-m3 0,69 GB ≈ 7,8 de 8 GB; não cabe segundo modelo de chat. RAM livre do host ficou entre 0,3 e 1,3 GB.
- Qualidade: held-out 21/24 na rubrica, 0 erros críticos (linha de base 7/12, 1 crítico). Ressalvas: parte do held-out influenciou ajustes ([`ai.md`](ai.md)); **latência e qualidade foram medidas antes da integração da Segurança P0 no prompt** e das últimas regras lexicais — precisam de nova rodada ao vivo (`pytest -m ollama` + held-out).
- Falhas conhecidas: respostas copiam exemplos dos playbooks; "falar com o decisor" e gírias ("Face", "zap") escapam.
- Recomendação: o backend deve chamar a IA de forma assíncrona (6–8 s por etapa).

## 8. Baileys / WhatsApp

- **Modo simulado.** Nenhuma sessão real, QR, pareamento ou envio.
- Auditoria sem defeitos de código; 10 testes novos cobrem os 7 `BlockReason`, autorização queimada após bloqueio, `SEND_FAILED` sem texto em log.
- Envio exige autorização assinada, de uso único, reconfirmada no backend (opt-out, permissão, estado). Testado na §3.3 com gateway falso que segue o contrato; no gateway real, conferido por leitura de código e pelos testes unitários do próprio gateway.
- `libsignal@6.0.0` fixado (verificado contra o git e a proveniência). Remover quando o Baileys 7 sair estável.
- Container `whatsapp-gateway` só na rede interna.

## 9. Passos manuais para habilitar integrações (não executar sem aprovação)

### 9.1 Google Places ([`places.md`](places.md) §7)

1. Projeto Google Cloud com faturamento; habilitar **só** Places API (New).
2. Chave de servidor restrita por IP e por API; chave de navegador separada, restrita por referrer e só Maps JavaScript API.
3. Cotas por minuto e por dia no Console; alertas de orçamento (alertas não bloqueiam gasto).
4. `.env`: `GOOGLE_PLACES_API_KEY`, `PLACES_REAL_CALLS_ENABLED=true`, tetos e TTL.
5. Gravar `places_price_table` com `daily_budget` em `core.app_settings`.
6. Primeiro teste com `max_calls=1`; conferir log `places_client mode=real` e faturamento.
7. Antes de tudo: decidir os pontos jurídicos da §6.3.

### 9.2 WhatsApp real ([`whatsapp.md`](whatsapp.md))

1. Aprovação explícita do Victor; número dedicado.
2. Gerar `WA_CREDENTIALS_KEY` (32 bytes base64) fora do repositório; backup do volume `whatsapp_sessions`.
3. `MESSAGING_MODE=baileys`, `WA_REAL_SESSION_ENABLED`, tokens internos e segredo de assinatura.
4. Revisar a lista de regras de opt-out (opt-out errado é permanente).
5. Avaliar a alternativa oficial (Cloud API) pela abstração `MessagingProvider`.

### 9.3 IA

- Reconstruir a imagem `ai-engine` para pegar a integração da Segurança P0 (o container ativo é anterior).

## 10. Capturas

- Seis telas (Fase 1.3, modo API, 1280 px): [`screens/`](screens/) — login, dashboard, prospecção (+ painel e mobile), conversas (+ canal e mobile), CRM (+ escuro), agente, studio.
- QA final do refinamento (9 telas × 4 larguras × 2 temas verificados; 42 capturas): [`../refinamento-ui-ux/qa/`](../refinamento-ui-ux/qa/).
- Métricas de carga (build de produção, cache quente): LCP 56–132 ms; transições 9–177 ms; APIs 19–115 ms ([`frontend.md`](frontend.md)).

## 11. Pendências

### Segurança e conformidade

| # | Pendência | Severidade |
|---|---|---|
| S1 | Revisão humana das regras de opt-out antes do WhatsApp real (supressão é permanente e atinge a empresa toda) | alta |
| S2 | Decisões jurídicas da Places (§6.3): TTL do conteúdo, telefone/domínio de empresa com lead, hash nome+endereço, nome no Studio, nome confirmado a partir do Google | alta |
| S3 | Restante do plano agêntico: canário de prompt, correção de citação RAG, telemetria `ai_runs`, prompt universal em 4 seções, allow-list de campos (casos B8, D3, A2, I4–I7, M7) | média |
| S4 | Validador comercial: catálogo sem rota de cadastro (verificação de serviço desligada com catálogo vazio); preço não amarrado ao serviço; prazos por data | média |
| S5 | Envio humano bloqueado por política não é auditado (só o gateway audita) | baixa |
| S6 | `attributions` da Google fora das masks e do contrato | média (antes da Places real) |
| S7 | `trust proxy` e helmet no deploy | média (antes do deploy) |

### Bugs e lacunas (sem envio indevido)

| # | Item | Sugestão |
|---|---|---|
| B1 | Redis caindo no meio do envio deixa mensagem `QUEUED` para sempre e devolve 500 (`whatsapp-gateway.channel.ts:127-151`) | capturar, marcar FAILED, devolver 503 |
| B2 | Gateway com porta fechada deixa `QUEUED` e autorização válida até `GATEWAY_AUTH_TTL_S`+60 s; com timeout real, retentativa poderia gerar duas autorizações | reconciliação de `QUEUED` (pendente desde a Fase 1.2) |
| B3 | Contato que já saiu (OPTED_OUT) ou cliente WON que escreve de novo abre conversa nova AI_ACTIVE vazia; envio bloqueado para OPTED_OUT, mas WON passaria pelo fluxo de sugestão da IA | definir regra pós-venda |
| B4 | Studio sem ligação direta ao lead (só via oportunidade) | decisão de produto |

### Produto / frontend

- Lista de conversas sem prévia, não lidas e marca de handoff; sem rota da última análise da IA; "temperatura" do lead indefinida.
- Telefone do lead não editável na UI (a mensagem de `CONTACT_ADDRESS_INVALID` manda conferir).
- Dashboard em modo API nunca renderizado contra backend vivo; estados de erro da UI não testados em navegador; sem leitor de tela real.
- Rota para editar `app_settings` (tetos, preços, orçamento).
- Índice em `crm.stage_history` por organização/data quando o histórico crescer.

## 12. O que é real e o que é simulado

| Componente | Real | Simulado |
|---|---|---|
| Postgres, Redis, BullMQ | ✅ | |
| Backend, worker, frontend | ✅ | |
| Ollama (qwen3:8b, bge-m3) e txtai | ✅ (local) | |
| Google Places | | ✅ `FakePlacesClient` (empresas "(fictícia)", `place_id` `sim_*`) |
| Mapa Google no navegador | | placeholder (sem chave de navegador) |
| WhatsApp / Baileys | | ✅ modo `simulated`; nos testes, gateway falso que segue o contrato |
| Envio de mensagens | | nenhum envio real em nenhum momento |
| Organização e usuários de desenvolvimento | | "(fictício)/(fictícia)" |
| Custos de busca | | estimados por tabela; nenhum gasto real (exceto 2 requisições 403 do incidente) |
| Campanhas | | não implementadas |

## 13. Estado do ambiente

- Containers do stack `fareja-*` encontrados parados (o Tech Lead não os parou). Containers descartáveis de teste removidos.
- `frontend/.next` contém build de produção em modo **mock** (do QA); reconstruir antes de `next start` em modo API. `pnpm run dev` não é afetado.
- Imagem `ai-engine` desatualizada em relação à Segurança P0 (reconstruir).
- Nenhum commit. Graphify não reprocessado nesta fase.
