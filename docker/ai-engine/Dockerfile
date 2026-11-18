# syntax=docker/dockerfile:1
# AI Engine FastAPI (python:3.13-slim + uv). CPU-only: torch vem do índice pytorch-cpu
# declarado em ai_engine/pyproject.toml ([tool.uv.sources]) e travado no uv.lock.
# Nenhum modelo é baixado no build nem em runtime (HF_HUB_OFFLINE); LLM/embeddings vêm do Ollama.
# NÃO BUILDADO AINDA: exige ai_engine/src/fareja_ai/main.py com `app` e GET /health.
# Contexto de build: raiz do repositório, ver .dockerignore.
ARG PYTHON_IMAGE=python:3.13-slim

FROM ${PYTHON_IMAGE} AS build
COPY --from=ghcr.io/astral-sh/uv:0.11.21 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never UV_PROJECT_ENVIRONMENT=/app/.venv
WORKDIR /src
COPY ai_engine/pyproject.toml ai_engine/uv.lock ai_engine/.python-version ./
RUN uv sync --frozen --no-dev --no-install-project
COPY ai_engine/ ./
RUN uv sync --frozen --no-dev --no-editable

FROM ${PYTHON_IMAGE} AS runtime
RUN useradd --system --uid 10001 --no-create-home app \
 && mkdir -p /data/txtai && chown app:app /data/txtai
COPY --from=build /app/.venv /app/.venv
ENV PATH=/app/.venv/bin:$PATH \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    HF_HUB_OFFLINE=1 \
    TRANSFORMERS_OFFLINE=1 \
    HF_HUB_DISABLE_TELEMETRY=1 \
    TXTAI_INDEX_PATH=/data/txtai
WORKDIR /app
USER app
EXPOSE 8000
CMD ["uvicorn", "fareja_ai.main:app", "--host", "0.0.0.0", "--port", "8000"]
