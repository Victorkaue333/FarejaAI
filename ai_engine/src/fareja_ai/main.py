"""App factory. `uvicorn fareja_ai.main:app` cria o app sob demanda (lê ai_engine/.env)."""

import logging
import threading
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from fareja_ai.adapters.ollama import LLM, OllamaClient
from fareja_ai.adapters.txtai_index import KnowledgeIndex
from fareja_ai.api.deps import Engine
from fareja_ai.api.routers import public, v1
from fareja_ai.config import Settings
from fareja_ai.errors import install_handlers
from fareja_ai.observability import configure_logging, request_id_middleware
from fareja_ai.playbooks import LATEST, load_set
from fareja_ai.services import rag

log = logging.getLogger("fareja_ai.main")


def _warm_playbooks(index: KnowledgeIndex) -> None:
    try:
        rag.ensure_playbooks(index, load_set(LATEST))
    except Exception as e:  # Ollama fora ou índice com erro: o 1º suggest-reply tenta de novo
        log.warning("playbook warm-up skipped", extra={"reason": type(e).__name__})


def create_app(settings: Settings | None = None, llm: LLM | None = None) -> FastAPI:
    settings = settings or Settings()  # type: ignore[call-arg]  # campos vêm do ambiente
    configure_logging(settings.log_level)
    llm = llm or OllamaClient(settings)
    index = KnowledgeIndex(settings.txtai_index_path, settings.ollama_embed_model, llm.embed)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        index.load()  # recarrega o índice persistido; não precisa do Ollama
        if settings.index_playbooks_on_startup:
            # Em thread: não atrasa o boot nem o healthcheck; embeddings dependem do Ollama.
            threading.Thread(target=_warm_playbooks, args=(index,), daemon=True).start()
        yield

    app = FastAPI(title="Fareja.AI — AI Engine", version="1.0.0", lifespan=lifespan)
    app.state.engine = Engine(settings, llm, index)
    app.middleware("http")(request_id_middleware)
    install_handlers(app)
    app.include_router(public)
    app.include_router(v1)
    return app


def __getattr__(name: str) -> FastAPI:
    if name == "app":
        return create_app()
    raise AttributeError(name)
