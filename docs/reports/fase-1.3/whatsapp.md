# Fase 1.3 — Gateway WhatsApp (auditoria, modo simulado)

Data: 2026-11-18. Escopo: `backend/gateways/whatsapp/**`. Nenhuma sessão real foi aberta, nenhum
pareamento, nenhum envio para fora da máquina. O provedor Baileys só foi exercitado com socket falso
nos testes existentes.

## 1. Estado

| Item | Resultado |
|---|---|
| `pnpm test` (unit) | **74 passaram, 1 pulado** (eram 64 + 1 pulado; +10 testes novos) |
| `pnpm test:int` | **2/2 passaram** contra um Redis descartável (`redis:8.8-alpine` em `127.0.0.1:6390`, DB 15, removido no fim). Sem `WA_TEST_REDIS_URL` a suíte é **pulada** (é o que acontece por padrão) |
| `pnpm typecheck` / `lint` / `build` | ok / ok / ok |
| Teste pulado no unit | `permissões 0700/0600` — `skipIf(win32)`; roda no Linux/CI |

## 2. Auditoria

| Área | Como está | Veredito |
|---|---|---|
| Ciclo de vida | `SessionManager`: `idle → connecting → qr_pending/pairing_code_pending → open`; `stopped` interno. Geração (`gen`) invalida reconexões agendadas após logout/wipe/stop | ok, coberto (session.test 1–6, 14) |
| Eventos | Envelope versionado, `event_id` = UUID determinístico da `idempotency_key`; validação contra o contrato no teste | ok |
| Persistência de sessão | `EncryptedFileStore`: AES-256-GCM, IV aleatório por gravação, AAD = nome do arquivo, nome = sha256(chave) (não vaza JID), escrita atômica, chave obrigatória (32 bytes) no modo real; adulteração → `auth_failed` sem apagar nada em silêncio | ok |
| Reconexão | Backoff exponencial com *equal jitter* (base 1 s, teto 60 s, 10 tentativas → `failed`/`reconnect_exhausted`); 515 tem 1 reinício imediato grátis; 401/403/411/500/440 **não** reconectam (exigem novo pareamento autorizado) | ok |
| Dedupe | Recebidas: só `notify`, só terceiros, só individual; dedupe em memória (20k) + chave determinística → BullMQ `jobId` e unicidade no backend cobrem reinício. Status nunca regride (`STATUS_RANK`) | ok |
| Outbox | Evento gravado cifrado **antes** de publicar; apagado só após ack; timeout de 5 s no `queue.add`; retry exponencial; sobrevive a reinício | ok |
| Auth interna | Bearer comparado por hash em tempo constante; `/health` e `/ready` abertos; demais rotas exigem token e `session_id` correto; logout/wipe exigem `confirm_session_id` | ok |
| Envio | schema → org → HMAC (texto e destinatário dentro da assinatura) → expiração/TTL ≤ 300 s → sessão aberta → uso único (Redis `SET NX EX`) → **verify no backend** → limite local 20/min → provedor | ok |
| Opt-out / handoff | O gateway não decide: qualquer `BLOCKED` do backend (`OPT_OUT`, `HUMAN_HANDOFF`, …) recusa; backend fora/timeout/5xx/corpo inválido → **fail closed** (503) | ok; agora testado para **todos** os `BlockReason` |
| Logs | pino com `redact` (texto, telefone, JID, QR, assinatura, tokens); código loga `jidRef` (hash) | ok (logging.test) |
| Recuperação de erro | Redis fora no boot não derruba; outbox ilegível (chave trocada) fica no disco e não quebra o start | ok |

### Testes novos (`test/send.test.ts`, bloco "Fase 1.3")

- `BLOCKED/<reason>` → 403 `BLOCKED_<reason>` e nada enviado, para cada um dos 7 valores de `BlockReason`.
- Autorização bloqueada fica queimada: reenviar a mesma autorização depois que o backend passaria a
  liberar dá `409 AUTH_REPLAYED` (não existe "tentar até passar").
- Falha do provedor → `502 SEND_FAILED`, texto fora do log, autorização não reaproveitável.
- JSON inválido → `400 INVALID_JSON`; corpo > 64 KiB → `413`; nada chega ao backend nem ao provedor.

Nenhum defeito encontrado no código do gateway nesta auditoria; as lacunas eram só de teste.

**Teste instável corrigido:** `events.test.ts` › "guarda em disco, retenta com backoff…" esperava o
outbox drenar em no máximo 200 `setImmediate`, mas o outbox faz I/O real (arquivo cifrado). Com a
máquina carregada falhou 4/4 vezes (passava de manhã; nenhum código do gateway mudou). O `vi_wait`
agora é limitado por tempo (5 s, passos de 5 ms): 3/3 verdes em seguida.

## 3. Override `libsignal`

**Por quê.** `baileys@6.7.24` declara `"libsignal": "git+https://github.com/whiskeysockets/libsignal-node"`
— dependência git **sem commit fixo** (resolve o HEAD do dia). O pnpm 11 bloqueia dependências
"exóticas" transitivas (`blockExoticSubdeps`), então a instalação falha. O `pnpm-workspace.yaml`
troca por `overrides: libsignal: 6.0.0` (registry, com integridade no lockfile).

**Verificação (feita nesta fase, não só confiando no comentário):**

| Checagem | Resultado |
|---|---|
| `npm view libsignal@6.0.0 gitHead` | `bcea72df9ec34d9d9140ab30619cf479c7c144c7` |
| HEAD atual de `whiskeysockets/libsignal-node` (`git ls-remote`) | `bcea72df…` (= `master`) → um install via git **hoje** resolveria exatamente o mesmo commit (`chore(release): v6.0.0`, 2026-05-13) |
| Integridade registry vs lockfile | `sha512-d/5V3YFt…P1hA==` idêntico nos dois |
| Publicação | `_npmUser`: GitHub Actions (OIDC / trusted publishing) do repo `WhiskeySockets/libsignal-node`, com atestação de proveniência SLSA v1 |
| Conteúdo do tarball × árvore git em `bcea72d` | idêntico (`diff -r --strip-trailing-cr`); o tarball só omite arquivos de dev (`.github`, `protos`, `yarn.lock`, lint) |
| Instalado em `node_modules/.pnpm/libsignal@6.0.0` × tarball | idêntico |
| Imports do Baileys | `libsignal` (`ProtocolAddress`, `SessionBuilder`, `SessionCipher`, `SessionRecord`), `libsignal/src/crypto.js` (`calculateMAC`, `encrypt`, `decrypt`, `deriveSecrets`), `libsignal/src/curve.js` (`calculateSignature`, `verifySignature`, `generateKeyPair`) — todos resolvem a partir do diretório real do Baileys e exportam as funções (o pacote não tem `exports`, então os caminhos profundos são permitidos) |

**Conclusão.** O override é equivalente ao que o Baileys 6.7.24 instalaria pelo git, com a vantagem
de ficar fixado e com hash. Risco residual: se o `master` do libsignal-node avançar, o override
**continua** em 6.0.0 (é o comportamento desejado; o git flutuante é que mudaria).

**Caminho de upgrade.** `baileys@7.0.0-rc14` (tag `latest` no npm, ainda RC) já depende de
`"libsignal": "^6.0.0"` do registry. Quando a 7.x sair estável: atualizar `baileys`, remover o
`overrides` do `pnpm-workspace.yaml`, revisar a API (a 7 muda tipos de evento/`lid`) contra
`providers/baileys.ts` e `normalizer.ts`, e rodar a suíte com o socket falso. Não atualizar para RC.

## 4. Container (perfil `whatsapp`, modo simulado)

Subido com `docker compose --env-file .env -f docker/compose.yml -f docker/compose.dev.yml --profile core --profile ai --profile whatsapp up -d --build --no-deps --wait whatsapp-gateway`
(`--no-deps` para não recriar o Redis compartilhado). Build ok; container **healthy**.

| Checagem (via `docker exec`) | Resultado |
|---|---|
| `GET /health` | 200 `{"status":"ok"}` |
| `GET /ready` | 200 `{"status":"ready","session_state":"open","outbox_pending":0}` (Redis do stack alcançável) |
| `GET /internal/v1/sessions/principal/status` sem token | 401 |
| Rede | só `fareja_internal` (sem saída para a internet, sem porta publicada) |
| Log de boot | `mode: simulated`; aviso `WA_CREDENTIALS_KEY not set: using an ephemeral key` |
| Memória | ~49 MiB |

Deixei o container **rodando** (não interfere: só publicou 2 eventos `whatsapp.connection.updated`
simulados na fila `whatsapp-events`, que o backend consome quando voltar). Observação: o
`docker/compose.yml` não repassa `WA_CREDENTIALS_KEY`; no modo simulado isso só torna o outbox
efêmero (perde eventos pendentes num restart). No modo real o processo **se recusa a subir** sem a
chave (correto), então quem habilitar precisa acrescentá-la ao compose — proposta para o dono de `docker/`.

## 5. Abstração `MessagingProvider` e provedor oficial

A interface (`src/providers/types.ts`) é o ponto de troca: `connect/disconnect/logout/sendText/onEvent/status`.
`SimulatedProvider` e `BaileysProvider` a implementam; `SessionManager`, `SendService` e o contrato de
eventos não sabem qual está ativo. Preservada sem mudanças.

Um adaptador **WhatsApp Cloud API (Meta, oficial)** precisaria de:

- **Conta e aprovação:** WhatsApp Business Account, número dedicado verificado, app Meta com
  token de sistema (segredo, nunca em log), aprovação de *message templates* para iniciar conversa
  fora da janela de 24 h (prospecção ativa só por template aprovado e com opt-in do contato).
- **Entrada por webhook, não socket:** endpoint HTTPS público com verificação `hub.verify_token` e
  assinatura `X-Hub-Signature-256` (HMAC do corpo com o *app secret*). Isso inverte a topologia de
  rede atual (gateway sem porta publicada): exige proxy/ingresso dedicado.
- **Mapeamento:** `connect/disconnect/logout` viram no-op/checagem de token (não há pareamento/QR);
  `sendText` → `POST /{phone-number-id}/messages`; `onEvent` alimentado pelo webhook (`messages`,
  `statuses` → `sent/delivered/read/failed`, mesmo `STATUS_RANK`); `CloseReason` não se aplica.
- **Tipos:** `RawMessage`/`RawMessageUpdate` hoje são tipos do Baileys; o normalizador precisaria de
  uma variante para o payload do webhook (ou o provedor já emitir o payload normalizado).
- **Regras extras:** janela de atendimento de 24 h, categorias de template (marketing/utility),
  limites de qualidade/tier do número, custos por conversa. O pipeline de autorização assinada +
  verify no backend continua igual.

## 6. Riscos

- Baileys é cliente **não oficial**: risco de banimento do número e de quebra por mudança do protocolo.
  O modo real continua bloqueado por duas travas.
- Dedupe e rate limit locais são em memória (perdidos no reinício); o backend repete as duas garantias.
- `test:int` é pulado sem `WA_TEST_REDIS_URL`; recomendo um job de CI com Redis de serviço.
- Divergências de documentação já listadas em `docs/integration-proposals.md` §3 (`MESSAGING_MODE`
  vs `MESSAGING_PROVIDER` etc.) continuam abertas para o Tech Lead.

## 7. Passos manuais para algum dia habilitar uma sessão real

1. **Aprovação explícita do Victor**, registrada (ADR/decisão), para usar cliente não oficial.
2. **Base legal (LGPD)** definida para tratar número e mensagens dos contatos; política de opt-out
   e retenção; prospecção só com contato permitido (`CONTACT_ALLOWED`) e respeitando opt-out.
3. **Número dedicado** (nunca o pessoal), com WhatsApp Business, ciente do risco de banimento.
4. **Perfil de rede de saída próprio** para o container (`internal` não tem internet; criar rede de
   egress só para o gateway, conforme `docs/integration-proposals.md` §1).
5. Gerar `WA_CREDENTIALS_KEY` (32 bytes base64) e guardar fora do repositório; backup do volume
   `whatsapp_sessions` é cifrado mas a chave precisa ser preservada.
6. Variáveis: `MESSAGING_MODE=baileys` **e** `WA_REAL_SESSION_ENABLED=true` (sem a segunda o
   processo se recusa a subir); `GATEWAY_*`, `BACKEND_CALLBACK_TOKEN` já existem.
7. Backend implementando o verify (`/internal/v1/messaging/authorizations/{id}/verify`) com
   bloqueio de opt-out/handoff e limites comerciais (já existe em `whatsapp.module.ts`; validar E2E).
8. Pareamento via `POST /internal/v1/sessions/{id}/pairing` por operador autorizado, observando o QR
   só no `status` (nunca em log/evento).
9. Começar com volume mínimo, monitorando `whatsapp.session.*` e o rate limit; nada de envio em massa.
