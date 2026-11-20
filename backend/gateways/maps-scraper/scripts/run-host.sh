#!/usr/bin/env sh
# Sobe o serviço maps-scraper no host (Linux/macOS/WSL), em 127.0.0.1:${SCRAPER_PORT:-8791}.
# Pré-requisitos: uv (como o ai_engine) e um Chrome/Chromium/Edge/Brave instalado (ou CHROME=/caminho).
# Token: SCRAPER_API_KEY (>= 32 caracteres) = MAPS_SCRAPER_TOKEN do backend. Lido do ambiente ou de
# backend/gateways/maps-scraper/.env (ignorado pelo Git).
set -eu
cd "$(dirname "$0")/.."
exec uv run --no-dev python engine/serve.py "$@"
