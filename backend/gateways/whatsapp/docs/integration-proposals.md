# Propostas de integração (fora da pasta do gateway)

> Proposta do agente G em 2026-11-18. Nada aqui foi aplicado: `docker/`, `.env.example` da raiz, `docs/` e `docs/contracts/` pertencem a outros agentes ou ao Tech Lead.

## 1. Serviço Docker (agente Docker/DevOps)

```yaml
  whatsapp-gateway:
    <<: *app-hardening            # no-new-privileges + cap_drop ALL
    image: fareja/whatsapp-gateway:${FAREJA_IMAGE_TAG:-dev}
    build:
      context: ..
      dockerfile: docker/whatsapp-gateway/Dockerfile
    profiles: ["core"]
    restart: unless-stopped
    read_only: true
    tmpfs: [/tmp]
    user: "node"
    env_file: ../backend/gateways/whatsapp/.env   # ou variáveis do .env da raiz, ver §3
    environment:
      GATEWAY_HOST: 0.0.0.0        # escuta só na rede do container; SEM "ports:" publicado
      WA_DATA_DIR: /data
      REDIS_URL: redis://redis:6379/0
      BACKEND_INTERNAL_URL: http://backend:3001
    volumes:
      - whatsapp_sessions:/data    # credenciais cifradas + outbox; backup cifrado, nunca no Git
    networks: [internal]          # modo simulado: só internal (sem saída para a internet)
    depends_on:
      redis: { condition: service_healthy }
    healthcheck:
      test: ["CMD", "wget", "-q", "-O", "/dev/null", "http://127.0.0.1:3100/health"]
      interval: 10s
      timeout: 3s
      retries: 6
      start_period: 15s
    logging: *logging

volumes:
  whatsapp_sessions:
```

- **Rede:** `internal` sempre (Redis e backend). O modo real precisa de saída para `web.whatsapp.com`/`*.whatsapp.net` (WebSocket TLS 443 e mídia): criar uma rede `wa_egress` (bridge, sem porta publicada), análoga a `ai_egress`, e anexar o serviço a ela **só** num perfil/override de modo real aprovado. No simulado o serviço não tem rota para a internet, o que reforça a impossibilidade de envio.
- **Healthcheck:** usar `/health` (liveness). `/ready` devolve 503 quando o Redis está fora (eventos acumulando no outbox) e serve para alerta/monitoramento, não para reiniciar o container.
- **Volume:** `whatsapp_sessions` montado em `/data`; diretórios criados com 0700 e arquivos 0600 pelo próprio processo (usuário `node`). A chave `WA_CREDENTIALS_KEY` fica fora do volume (segredo do ambiente).
- **Uma sessão por container.** Mais números = mais réplicas com `WA_SESSION_ID`/volume próprios; nunca duas réplicas na mesma sessão (o WhatsApp derruba a anterior com 440).

Dockerfile sugerido (`docker/whatsapp-gateway/Dockerfile`):

```dockerfile
FROM node:26-alpine AS build
WORKDIR /app
RUN corepack enable
COPY backend/gateways/whatsapp/package.json backend/gateways/whatsapp/pnpm-lock.yaml backend/gateways/whatsapp/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY backend/gateways/whatsapp/ ./
RUN pnpm build && pnpm prune --prod

FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/package.json ./
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3100
CMD ["node", "dist/src/main.js"]
```

## 2. Variáveis de ambiente

| Variável | Obrigatória | Padrão | Uso |
|---|---|---|---|
| `MESSAGING_MODE` | não | `simulated` | `simulated` ou `baileys` |
| `WA_REAL_SESSION_ENABLED` | só no modo real | `false` | segunda trava; sem ela o processo não sobe em modo real |
| `WA_ORGANIZATION_ID` | sim | — | UUID da organização dona do número |
| `WA_SESSION_ID` | sim | — | `^[a-z0-9][a-z0-9-]{0,63}$` |
| `WA_DATA_DIR` | não | `./data` | volume `/data` no container |
| `WA_CREDENTIALS_KEY` | só no modo real | — | 32 bytes base64 (AES-256-GCM). Sem ela no simulado, o outbox usa chave efêmera |
| `GATEWAY_HOST` / `GATEWAY_PORT` | não | `127.0.0.1` / `3100` | `0.0.0.0` no container, sem publicar porta |
| `GATEWAY_INTERNAL_TOKEN` | sim | — | ≥32 caracteres; também configurado no backend |
| `GATEWAY_SEND_SIGNING_SECRET` | sim | — | ≥32 caracteres; também no backend |
| `BACKEND_INTERNAL_URL` | sim | — | base do callback de verificação |
| `BACKEND_CALLBACK_TOKEN` | sim | — | ≥32 caracteres; o backend valida |
| `REDIS_URL` | sim | — | fila de eventos e uso único das autorizações |
| `WA_EVENTS_QUEUE` | não | `whatsapp-events` | |
| `LOG_LEVEL` | não | `info` | |

## 3. Divergências encontradas na documentação (para o Tech Lead)

- `.env.example` da raiz (linha 30) e `docs/ENVIRONMENT.md` (linhas 32 e 146) usam `MESSAGING_PROVIDER`; o briefing do gateway pede `MESSAGING_MODE`. O gateway usa `MESSAGING_MODE`; sugiro que o backend mantenha `MESSAGING_PROVIDER` para a porta `MessagingGateway` (`simulated` | `whatsapp-gateway`) e que o catálogo de variáveis registre as duas.
- `docs/ARCHITECTURE.md` (tabela de ADRs e diagrama "PENDENTE, ADR-07") trata ADR-07 como Proposta; `docs/DECISIONS.md` (linha 19 e §ADR-07) já a registra como Aceita (planejamento). Também `docs/API.md` (linha 209) e a matriz (`FR-INT-001`, `FR-MSG-002`: "webhook do gateway (PENDENTE)") ainda descrevem webhook; a proposta aqui é fila BullMQ.
- `docs/DATABASE.md` não prevê tabela de autorizações de envio; o schema Prisma atual (`database/prisma/schema.prisma`) ainda não tem modelos de `messaging`.
- `docs/spec/plano-fundacao.md` diz "ioredis vem do bullmq"; no BullMQ 6.7.7 o `ioredis` é peer dependency e precisa ser declarado (o gateway fixa 5.11.1).
