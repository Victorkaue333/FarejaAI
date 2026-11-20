# Sobe o serviço maps-scraper no host (Windows), em 127.0.0.1:$env:SCRAPER_PORT (padrão 8791).
# Pré-requisitos: uv (como o ai_engine) e Chrome/Edge instalado (ou $env:CHROME = caminho do binário).
# Token: $env:SCRAPER_API_KEY (>= 32 caracteres) = MAPS_SCRAPER_TOKEN do backend, ou o arquivo
# backend/gateways/maps-scraper/.env (ignorado pelo Git).
Set-Location (Join-Path $PSScriptRoot '..')
uv run --no-dev python engine/serve.py @args
