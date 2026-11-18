# Fase 1.3: auditoria do fluxo no backend, rotas do contrato e Places

> 2026-11-18 · Agent B. Escopo: `backend/**` (fora `backend/gateways/**`). Nenhum commit, deploy ou mensagem real. Nenhum LLM em nuvem. A Places real **não** foi usada de propósito, mas houve um incidente (ver item 0). A parte de Google Places está em [`places.md`](places.md).

## 0. Incidente: chave da Places no `.env`

O `.env` local tem `GOOGLE_PLACES_API_KEY` preenchida. O backend escolhia o cliente real só pela presença da chave. No meu teste ponta a ponta, uma busca fez **2 requisições reais**, e as duas voltaram **403 "The caller does not have permission"**.

**Corrigido:** a Places real agora exige `PLACES_REAL_CALLS_ENABLED=true` além da chave. Os containers foram reconstruídos e o log mostra `places_client mode=simulated`, com `places_key_ignored`. Detalhes em `places.md` §0.

## 1. Auditoria do fluxo, com evidências

| Etapa | Evidência (código / teste) | Situação |
|---|---|---|
| **Prospecção**: estimativa → confirmação → job | Estimativa sem chamada (`estimate`); confirmação de uso único (`updateMany … status: null`) + `@Idempotent`; job com `jobId = runId`, 1 tentativa. Reserva atômica por chamada (`pg_advisory_xact_lock budget:<org>`). Testes `prospecting.int.ts` › "estimativa e execução" | ok |
| **Execuções presas** | **Lacuna corrigida.** Job reentregue com a execução já `RUNNING` (worker caiu) rodava a grade de novo e gastava mais chamadas. Execução cujo job morreu ficava `RUNNING`/`QUEUED` para sempre. Agora a reentrega encerra como `FAILED` com as contagens já gravadas, sem chamar a Places. Uma varredura no worker (`ProspectingMaintenance`, a cada 1 min) encerra `QUEUED`/`RUNNING` sem progresso há `PROSPECTING_STALE_RUN_MINUTES` e sem job vivo no BullMQ. A atualização é condicional (`updateMany` com status e `updated_at < corte`) para não correr contra uma execução viva. Além disso, `reserve()` recusa novas chamadas quando a execução não está mais `RUNNING`: uma execução antiga, encerrada pela varredura num falso stall, para de gastar. Testes: "execuções presas" (3) | corrigido |
| **Deduplicação global por organização** | Níveis: `place_id`/CNPJ (alta) → domínio+telefone (média, herda a exclusão) → nome+endereço (baixa, revisão). Locks + `ON CONFLICT`. Os 9 cenários seguem passando. Confirmado: empresa salva, contatada, em negociação, recusada, cliente ou com opt-out nunca volta como "nova" em busca posterior, em qualquer nicho ou cidade (fica em `view=previous`), e o histórico (`search_run_results`, `lead_sources`) é preservado. Empresa só **vista** e não trabalhada continua nova (decisão: "prospectada" = virou lead). Novo: na execução antiga, o item já importado mostra `prospecting_status=LEAD_SAVED` e `duplicate_of_lead_id` (retrato + situação atual); reimportar devolve duplicata. Depois da retenção, a dedup segue por `place_id` e pelo hash nome+endereço | ok + testes |
| **Aparecer em busca ≠ autorização de contato** | Importar cria lead `NEW`. O envio exige `CONTACT_ALLOWED` (permissão válida e sem supressão), política no envio (`ContactPolicyService`) e reconfirmação no gateway. Não existe envio automático a partir de busca | ok |
| **Lead → CRM** (FSM) | `lead-status.fsm.ts`: tabela do contrato; transições manuais só para `sales+`; `LOST → RESEARCHED` só `admin`; transições de sistema não podem ser disparadas pelo usuário. Cada transição grava `stage_history`, `audit_log` e outbox na mesma transação, com `FOR UPDATE` no lead. Testes `leads-access.int.ts` | ok |
| **RBAC** | Guard global: GET = `viewer`, demais métodos = `sales`; `@MinRole('admin')` em provedor de IA, conhecimento e convites. Recurso de outra organização → 404. Testes: viewer só lê; sales sem ações de admin; 404 entre organizações | ok |
| **Conversas / handoff** | Abertura com lock do lead (sem duas conversas abertas) e bloqueio por supressão/`OPTED_OUT`. Handoff atômico; IA só em `AI_ACTIVE`. Opt-out → `STOP` + `OPTED_OUT` + supressão + conversas fechadas, mesmo em `HUMAN_ACTIVE`. Testes `messaging.int.ts` | ok |
| **Proposta → Ganho → Studio** | `INTERESTED → PROPOSAL` exige proposta registrada. `WON` marca a empresa como `CLIENT` e fecha conversas. Projeto do Studio só para oportunidade `WON`, um por oportunidade. **Ajuste:** o nome padrão do projeto só usa o nome da Places se ainda estiver no prazo; senão usa o título da oportunidade | ok + ajuste |
| **Outbox / filas** | `FOR UPDATE SKIP LOCKED`, `jobId` = id do evento; eventos do gateway idempotentes por `event_id` | ok |
| **Opt-out** | Supressão permanente (trigger impede `DELETE`). Busca filtra `DO_NOT_CONTACT`, inclusive por telefone normalizado. Telefone de empresa com lead é mantido pela retenção justamente para isso | ok |
| **Concorrência** | Advisory locks por `place_id`/chave, `FOR UPDATE` em lead e conversa, `SET NX` na autorização de envio. Testes "duas buscas simultâneas" (7, 7b) | ok |

### Sessão, credenciais e logs

- **Cookie:** `fareja_session`, `HttpOnly`, `SameSite=Lax`, `Secure` fora de localhost (teste `auth.int.ts`).
- **Sessão:** o banco guarda só HMAC-SHA256(`SESSION_SECRET`, token) (teste). O papel é relido a cada requisição; sessão revogada ou expirada e usuário desativado são recusados.
- **Senha:** argon2id (m = 19 MiB, t = 2). O `verify` roda sempre, com hash fictício quando o usuário não existe, para não revelar e-mail cadastrado.
- **Rate limit de login:** só falhas contam; 20 por IP e 5 por IP+e-mail em 15 min (testes). *Em aberto:* atrás de um proxy reverso, `req.ip` será o IP do proxy enquanto não houver `trust proxy` configurado, o que bloquearia todos os usuários juntos. Configurar no deploy.
- **CSRF:** `Origin`/`Referer` igual a `WEB_ORIGIN` ou `X-Requested-With` em todo método não seguro; rotas `/internal` usam bearer próprio (teste).
- **Logs (containers reais, depois de login, status, busca e details; o caminho de conversa e mensagem recebida, por onde passam telefone e texto, não foi exercitado no container, só nos testes de integração, em que o logger fica silencioso):**
  - grep de e-mail, telefone (`+55…`, `(81) …`), `Bearer`, `AIza`, `fareja_session=`, senha, nomes "(fictícia)", cidade e nicho: **nenhuma ocorrência**;
  - o log de acesso grava só o caminho sem query; o único dado de negócio no caminho é o `place_id` (identificador opaco);
  - o logger redige chaves `password|token|secret|authorization|cookie|body|text|email|phone|contact`;
  - a chave da Places é trocada por `[redacted]` nas mensagens de erro (teste).
- *Não há* cabeçalhos de segurança tipo helmet na API JSON (baixo risco; sugerir no deploy).

## 2. Itens do contrato implementados

- **`GET /v1/messaging/status`** (`MessagingController` em `conversations.module.ts`, `WhatsAppGatewayChannel.status`):
  - `simulated` → `provider: simulated`, `connection: not_applicable`, `real_sending_enabled: false`;
  - organização que não é a do gateway: idem (`provider: simulated`), igual ao canal que `open()` usa para ela;
  - `whatsapp_gateway` → `GET {GATEWAY_URL}/internal/v1/sessions/{sid}/status` com bearer, timeout de 3 s e `redirect: 'error'`;
  - mapeamento explícito dos 11 estados do gateway para os 8 do contrato; erro, timeout, estado desconhecido ou corpo inválido → `unreachable`;
  - só campos da lista branca (**`qr` e `pairing_code` nunca saem**); sem `session_id` para outra organização;
  - `real_sending_enabled` = gateway observado em modo `baileys`.
  - Testes: `messaging.int.ts` (simulado, viewer) e `whatsapp.int.ts` (pairing, logged_out, 503, estado desconhecido, outra organização, sem vazar QR). O teste de rotas × contrato voltou a passar: era a única falha da linha de base.
- **`LeadCandidate.score_is_provisional`:** `true` enquanto não há Place Details no prazo (score só com sinais da busca); `false` depois do details.
- **`simulated`** (pedido do Tech Lead):
  - estimativa: o cliente atual;
  - execução (`POST /searches`, `GET /searches`, `GET /searches/{id}`, retorno do job): lido da auditoria `prospecting.search_confirmed` (append-only), ou seja, do histórico e não da configuração atual;
  - candidatos: o da execução;
  - details: a última proveniência em `lead_sources`.
  - Teste: execução real antiga criada com auditoria `simulated:false` aparece como `false` em get e list.

## 3. Places (resumo; detalhes em `places.md`)

- **Trava:** `PLACES_REAL_CALLS_ENABLED`.
- **Retenção:** TTL explícito `PLACES_CONTENT_TTL_HOURS` (24 h, máx. 720) e job de retenção que apaga conteúdo vencido e suas cópias. `place_id` e CRM nunca são apagados; a chave nome+endereço vira hash.
- **Refetch:** o Place Details renova também os campos da busca.
- **Limites:** teto de resultados configurável; orçamento diário em dinheiro (`daily_budget`, fail closed); contagem de details corrigida.
- **Testes do cliente real com fetch mockado:**
  - masks;
  - paginação na grade (`pageToken`, mesma mask e corpo);
  - 1 reserva = 1 requisição;
  - 403 no meio mantém os parciais;
  - 429 persistente vira erro;
  - escolha do cliente pela trava.

## 4. Testes

| Suíte | Antes | Depois |
|---|---|---|
| `pnpm test` (unitários) | 309 | **314** |
| `pnpm test:int` (Postgres/Redis descartáveis próprios, parados no fim) | 61/62 (falha: `/v1/messaging/status` ausente) | **71/71** |

Também passaram: `typecheck`, `lint`, `format:check` e `build`. Containers backend e worker reconstruídos (`--no-deps`) e saudáveis. Conferido no container:

- `GET /v1/health` → `ok` (db, redis, ai_engine up);
- `GET /v1/messaging/status` → `simulated` / `not_applicable`;
- busca simulada → `COMPLETED`, `simulated: true`, TTL de 24 h;
- details → `score_is_provisional: false`.

Nenhuma migration nova: tudo coube no schema atual. O orçamento fica no JSON `places_price_table`; `simulated` vem da auditoria.

## 5. Propostas de contrato e de outros escopos

- `LeadCandidate.attributions` e `places.attributions` nas masks (IDs Only, sem custo), para cumprir a atribuição.
- `docker/compose.yml`, `.env.example` e `docs/ENVIRONMENT.md`:
  - acrescentar `PLACES_REAL_CALLS_ENABLED`, `PLACES_CONTENT_TTL_HOURS`, `PROSPECTING_MAX_RESULTS_PER_SEARCH` e `PROSPECTING_STALE_RUN_MINUTES`;
  - sugerir `PROSPECTING_MAX_CALLS_PER_SEARCH=8`, porque 7 não cobre a 1ª página dos 7 pontos.
- Frontend:
  - botão "Atualizar dados do Google" no lead (POST details), porque o nome some do CRM depois do TTL;
  - usar `simulated` em vez do prefixo `sim_`.
- Rota de edição de `app_settings` (tetos, tabela de preços, `daily_budget`).

## 6. Pendências

- Resultados da grade só são gravados no fim da execução: se o worker cair no meio, as chamadas já pagas se perdem (a execução fica `FAILED` com 0 candidatos). Gravar por página resolveria.
- Retentativas de 5xx/rede não são contadas no teto; não se sabe se a Google cobra requisição com erro.
- `trust proxy` no deploy; helmet.
- Pontos jurídicos da retenção (`places.md` §8).
