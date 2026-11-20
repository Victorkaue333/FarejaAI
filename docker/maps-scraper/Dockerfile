# syntax=docker/dockerfile:1
# Serviço maps-scraper (backend/gateways/maps-scraper): motor do google-maps-scraper-kit (MIT, ver NOTICE).
# Só biblioteca padrão do Python: nada é instalado com pip. Chromium do Debian com TODAS as libs que ele
# precisa (o pacote puxa libnspr4/libnss3/...; listadas também por extenso para o erro "libnspr4.so" do WSL
# nunca voltar) + fontes e certificados.
FROM python:3.13-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      chromium ca-certificates fonts-liberation fonts-noto-color-emoji \
      libnspr4 libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libgbm1 libxkbcommon0 \
      libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libasound2 libpango-1.0-0 libcairo2 \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 10001 scraper

WORKDIR /kit
COPY backend/gateways/maps-scraper/engine/ engine/
COPY backend/gateways/maps-scraper/LICENSE backend/gateways/maps-scraper/CREDITS.md backend/gateways/maps-scraper/NOTICE ./
# Testes não vão para a imagem.
RUN rm -f engine/test_*.py && mkdir -p .engine/data && chown -R scraper:scraper .engine

# Sem root: o Chromium mantém o sandbox onde o container permite; onde o seccomp bloqueia, o motor
# relança sem sandbox (engine/browser.py).
USER scraper
ENV CHROME=/usr/bin/chromium PYTHONUNBUFFERED=1 SCRAPER_PORT=8791
EXPOSE 8791
# 0.0.0.0 só dentro do container (o motor recusa fora dele); o compose publica só em 127.0.0.1.
CMD ["python", "engine/serve.py", "--host", "0.0.0.0"]
