# syntax=docker/dockerfile:1
# Gateway WhatsApp (backend/gateways/whatsapp) — pacote e processo próprios (ADR-07).
# Padrão MESSAGING_MODE=simulated: o módulo baileys nem é carregado; envio real é impossível.
ARG NODE_IMAGE=node:26-alpine

FROM ${NODE_IMAGE} AS build
# Node 25+ não traz corepack: pnpm fixado via npm (mesma versão do plano §1).
RUN npm install -g pnpm@11.3.0 && npm cache clean --force
WORKDIR /app
COPY backend/gateways/whatsapp/package.json backend/gateways/whatsapp/pnpm-lock.yaml backend/gateways/whatsapp/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY backend/gateways/whatsapp/ ./
RUN pnpm build && pnpm prune --prod

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production GATEWAY_HOST=0.0.0.0 GATEWAY_PORT=3100 WA_DATA_DIR=/data
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/package.json ./
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3100
CMD ["node", "dist/src/main.js"]
