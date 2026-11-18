# syntax=docker/dockerfile:1
# Backend NestJS (+ worker: mesma imagem, command ["node", "dist/worker.js"]).
# NÃO BUILDADO AINDA: escrito contra o layout planejado (plano-fundacao §3.2/§3.3). Conferir na integração:
#   - backend/package.json com scripts "db:generate" e "build" (saída dist/main.js e dist/worker.js);
#   - database/package.json com "build" (gera dist/) e, se o cliente Prisma morar lá, "db:generate";
#   - backend depende de @fareja/database por link:../database ou file:../database (sem workspace na raiz).
# Contexto de build: raiz do repositório (copia backend/ e database/), ver .dockerignore.
ARG NODE_IMAGE=node:26-alpine

FROM ${NODE_IMAGE} AS base
# Node 25+ não traz corepack: pnpm fixado via npm (mesma versão do plano §1).
RUN npm install -g pnpm@11.3.0 && npm cache clean --force
WORKDIR /app

FROM base AS build
# prisma.config.ts lê DATABASE_URL; valor fictício só para o generate, o build nunca conecta.
ENV DATABASE_URL=postgresql://build:build@localhost:5432/build
# database primeiro e já buildado: com file:../database o pnpm copia o pacote no install do backend.
COPY database/package.json database/pnpm-lock.yaml database/pnpm-workspace.yaml* database/
RUN pnpm --dir database install --frozen-lockfile
COPY database/ database/
RUN pnpm --dir database run --if-present db:generate \
 && pnpm --dir database run --if-present build
COPY backend/package.json backend/pnpm-lock.yaml backend/pnpm-workspace.yaml* backend/
RUN pnpm --dir backend install --frozen-lockfile
COPY backend/ backend/
RUN pnpm --dir backend db:generate \
 && pnpm --dir backend build \
 && pnpm --dir backend prune --prod \
 && pnpm --dir database prune --prod

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production PORT=3101
WORKDIR /app
# Arquivos ficam de root (só leitura para o usuário node); o processo roda sem privilégio.
COPY --from=build /app/database/package.json database/
COPY --from=build /app/database/node_modules database/node_modules
COPY --from=build /app/database/dist database/dist
COPY --from=build /app/database/prisma database/prisma
COPY --from=build /app/backend/package.json backend/
COPY --from=build /app/backend/node_modules backend/node_modules
COPY --from=build /app/backend/dist backend/dist
WORKDIR /app/backend
USER node
EXPOSE 3101
CMD ["node", "dist/main.js"]
