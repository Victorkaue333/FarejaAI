# Fase 1.4 — Auditoria prévia e linha de base

> 2026-11-18 · Tech Lead. Feita **antes** de qualquer delegação ou alteração de código. Nenhum commit, push, integração real ou chamada paga.

## 1. Git

| Item | Valor |
|---|---|
| HEAD | `99dd382` (`docs: README principal`) |
| Relação com `origin/main` | igual (sem commits locais à frente) |
| Mudanças não commitadas | nenhuma (`git status` vazio; `git stash list` vazio) |

## 2. Gates no HEAD (rodados agora, não herdados de build anterior)

| Gate | Comando | Resultado |
|---|---|---|
| database build | `pnpm --dir database build` | ok |
| backend typecheck / lint / format | `tsc --noEmit`, `lint`, `format:check` | ok |
| backend unit | `pnpm --dir backend test` | 542/542 (16 arquivos) |
| backend build | `pnpm --dir backend build` | ok |
| backend integração | `pnpm --dir backend test:int` (Postgres 17 / Redis 7 descartáveis) | **124/124** (8 arquivos) — a rodada registrou 125 porque incluiu o teste temporário de reprodução do B3 (§4), removido em seguida |
| gateway typecheck / lint / test / build | `pnpm --dir backend/gateways/whatsapp …` | ok; 74 passou, 1 pulado |
| frontend typecheck / lint / format / test / build | `pnpm --dir frontend …` | ok; 278/278 (27 arquivos); build compilado |
| AI Engine | `ruff check`, `ruff format --check`, `mypy src`, `pytest tests/unit tests/golden` | ok; 190/190 |
| compose | `docker compose … --profile core --profile ai --profile whatsapp config --quiet` | ok |

Integração ao vivo com Ollama: ver §5.

## 3. Containers e versão realmente executada

| Imagem | Criada (UTC) | Situação |
|---|---|---|
| `fareja/frontend:dev` | 2026-11-18 13:16 | **desatualizada** (anterior ao UI-04/05/06) |
| `fareja/backend:dev` (backend e worker) | 2026-11-18 13:35 | **desatualizada** (anterior a Segurança P0, analytics, identidade v2) |
| `fareja/whatsapp-gateway:dev` | 2026-11-18 14:43 | anterior ao HEAD (16:04 UTC); conteúdo do gateway não mudou depois, mas não reconferido |
| `fareja/ai-engine:dev` | 2026-11-18 14:56 | **desatualizada**: contém `services/safe_context.py`, mas `classifier.py`/`responder.py` da imagem **não** o usam (nenhuma referência a `render_history`/`safe_delimit`); no repositório os dois usam |

Todos os containers `fareja-*` estão parados (encontrados assim). Ollama no host responde com `qwen3:8b`, `bge-m3:latest` (e `qwen2.5vl:7b`, não usado).

## 4. Reprodução de B1, B2 e B3

**B1 — Redis cai no meio do envio.** Reproduzido pelo teste existente `backend/test/journey.int.ts:624-637`: com `redis.set` da autorização falhando, `POST /v1/conversations/:id/messages` devolve ≥ 500 (`INTERNAL_ERROR`). Causa em `backend/src/modules/conversations/whatsapp/whatsapp-gateway.channel.ts`: a mensagem é criada `QUEUED` (`:128-139`) **antes** de `redis.set(authKey…)` (`:156`), sem tratamento; a linha fica `QUEUED` para sempre.

**B2 — Pendências sem reconciliação.** Reproduzido por `journey.int.ts:665-671` e `:904-906`: gateway com porta fechada → 502 `GATEWAY_UNAVAILABLE`, mensagem fica `QUEUED` com autorização emitida (válida até `GATEWAY_AUTH_TTL_S`+60 s). O `catch` em `whatsapp-gateway.channel.ts:192` cobre **também timeout**, quando o resultado é desconhecido. Não existe job de reconciliação; `QUEUED` só é gravado em `:137`.

**B3 — Cliente WON volta como conversa comercial.** Reproduzido com teste temporário (removido; árvore limpa depois):

1. Lead `WON`, conversa da venda `CLOSED`.
2. Mensagem recebida pelo consumidor real `whatsapp-events`: "Oi, queria mudar uma foto do site".
3. Resultado:

```json
{
 "conversations": [{ "state": "CLOSED" }, { "state": "AI_ACTIVE" }],
 "leadStatus": "WON",
 "suggestion": {
  "status": 200,
  "classification": { "intent": "QUESTION_SERVICE", "recommended_action": "RESPOND" },
  "suggestion": { "text": "Olá! Posso explicar como funciona o site.", "recommended_action": "RESPOND" },
  "decision": "WAIT", "decision_rule": 6, "decision_reason": "LEAD_NOT_CONTACTABLE",
  "draft_available": true
 }
}
```

(AI Engine falso nos testes; o texto vem do servidor de teste.) Nada foi enviado, mas: (a) o consumidor abre conversa nova `AI_ACTIVE` para cliente WON (`whatsapp.module.ts:245-274`); (b) a IA é chamada e produz **rascunho comercial** para um cliente; (c) o lead é localizado só pelo telefone (`whatsapp.module.ts:246`, `lead.findFirst` por `company.normalizedPhone`), sem critério quando há mais de um lead/oportunidade.

## 5. Linha de base ao vivo do Ollama no HEAD

Medida **antes** de qualquer alteração em `ai_engine/`, para servir de comparação na Fase 1.4. Resultado em §5.1 (preenchido ao fim da execução).

### 5.1 Resultado

Tentativa em 2026-11-18 (`pytest -m ollama tests/live -s`, `OLLAMA_*` do `ai_engine/.env`, base `http://127.0.0.1:11434`): **2 passaram, 2 falharam** em 38 s.

- `test_health_and_provider` e `test_index_and_search_bge_m3` passaram (index de 3 docs 6,6 s; busca 178 ms; só `bge-m3` carregado).
- `test_golden_scenarios_live` e `test_holdout_scenarios_live` falharam no 1º `classify`: 503 `AI_UNAVAILABLE` "Ollama não respondeu" — carregamento a frio do `qwen3:8b` (≈17 s na Fase 1.3) acima do timeout do cliente, com a máquina sob carga.

Decisão: não repetir agora (três agentes rodando testes, pouca RAM livre distorceria a latência). O HEAD `99dd382` fica preservado no git; o **Agente E** mede a linha de base (worktree em `99dd382`) e a versão nova **na mesma sessão e nas mesmas condições**, com aquecimento do modelo antes, e compara. Os números da Fase 1.3 (`docs/reports/fase-1.3/ai.md`) ficam só como referência histórica: foram medidos antes da integração da Segurança P0 no prompt.

## 6. Isolamento dos agentes

O isolamento automático por worktree da ferramenta falhou (worktrees dentro de `.claude/worktrees` foram recusados por redirecionamento do git) e foi removido. Worktrees manuais, em `detached HEAD` no `99dd382`, sem branch e sem commits: `C:/tmp/fareja-wt/a`, `…/b`, `…/c`. Cada agente entrega um patch (`git diff --cached --binary HEAD`); o Tech Lead aplica um por vez com `--3way` e roda os gates entre cada um.
