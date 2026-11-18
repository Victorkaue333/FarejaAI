"""Dependências comuns: estado do app e autenticação serviço-serviço (Bearer AI_INTERNAL_TOKEN)."""

import hmac
from dataclasses import dataclass

from fastapi import Request

from fareja_ai.adapters.ollama import LLM
from fareja_ai.adapters.txtai_index import KnowledgeIndex
from fareja_ai.config import Settings
from fareja_ai.errors import AIEngineError


@dataclass
class Engine:
    settings: Settings
    llm: LLM
    index: KnowledgeIndex


def engine(request: Request) -> Engine:
    e: Engine = request.app.state.engine
    return e


def require_token(request: Request) -> None:
    expected = engine(request).settings.ai_internal_token.get_secret_value().encode()
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not hmac.compare_digest(token.strip().encode(), expected):
        raise AIEngineError(401, "UNAUTHORIZED", "Token interno ausente ou inválido")
