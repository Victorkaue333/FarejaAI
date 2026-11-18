"""Fixtures. A suíte padrão NUNCA chama o Ollama: FakeLLM no lugar do adaptador e OLLAMA_BASE_URL
apontando para uma porta fechada, para que qualquer chamada real vazada falhe em vez de passar."""

import hashlib
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from fastapi.testclient import TestClient

from fareja_ai.adapters.ollama import OllamaUnavailable
from fareja_ai.config import Settings
from fareja_ai.main import create_app
from fareja_ai.services import classifier, responder

TOKEN = "t" * 40
AUTH = {"Authorization": f"Bearer {TOKEN}"}
ORG_A = "11111111-1111-4111-8111-111111111111"
ORG_B = "22222222-2222-4222-8222-222222222222"
CONV = "33333333-3333-4333-8333-333333333333"

Out = dict[str, Any] | Exception | Callable[[str], dict[str, Any]]


def fake_embed(texts: list[str]) -> list[list[float]]:
    """Embedding determinístico: bag-of-words com hash em 64 dimensões."""
    out = []
    for t in texts:
        v = np.zeros(64, dtype=np.float32)
        for w in t.lower().split():
            v[int(hashlib.md5(w.encode(), usedforsecurity=False).hexdigest(), 16) % 64] += 1
        out.append(v.tolist())
    return out


class FakeLLM:
    def __init__(self) -> None:
        self.models = ["qwen3:8b", "bge-m3:latest"]
        self.down = False
        self.classify_out: list[Out] = []
        self.draft_out: list[Out] = []
        self.calls: list[tuple[str, str]] = []  # (system, user)
        self.embed_calls = 0

    def list_models(self) -> list[str]:
        if self.down:
            raise OllamaUnavailable("down")
        return self.models

    def chat_json(self, system: str, user: str, schema: dict[str, Any], temperature: float) -> dict[str, Any]:
        if self.down:
            raise OllamaUnavailable("down")
        self.calls.append((system, user))
        queue = self.classify_out if schema is classifier.SCHEMA else self.draft_out
        assert schema in (classifier.SCHEMA, responder.SCHEMA)
        item = queue.pop(0) if len(queue) > 1 else queue[0]
        if isinstance(item, Exception):
            raise item
        return item(user) if callable(item) else item

    def embed(self, texts: list[str]) -> list[list[float]]:
        if self.down:
            raise OllamaUnavailable("down")
        self.embed_calls += 1
        return fake_embed(texts)


def cls_out(
    intent: str, conf: float = 0.9, objections: list[dict[str, Any]] | None = None, **signals: bool
) -> dict[str, Any]:
    return {
        "intent": intent,
        "intent_confidence": conf,
        "objections": objections or [],
        "signals": {"requests_human": False, "opt_out": False, "purchase_intent": False, **signals},
        "suggested_stage": "NONE",
        "rationale": "teste",
    }


def draft_out(text: str, conf: float = 0.9, sources: list[int] | None = None) -> dict[str, Any]:
    return {"text": text, "rationale": "teste", "confidence": conf, "sources": sources or []}


def make_settings(index_path: Path, **kw: Any) -> Settings:
    base: dict[str, Any] = {
        "ollama_base_url": "http://127.0.0.1:9",  # porta fechada: chamada real vazada falha
        "ollama_model": "qwen3:8b",
        "ollama_embed_model": "bge-m3:latest",
        "txtai_index_path": index_path,
        "ai_internal_token": TOKEN,
        "index_playbooks_on_startup": False,  # determinismo: testes que precisam ligam explicitamente
    }
    return Settings(_env_file=None, **{**base, **kw})  # type: ignore[call-arg]


@pytest.fixture
def llm() -> FakeLLM:
    return FakeLLM()


@pytest.fixture
def index_path(tmp_path: Path) -> Path:
    return tmp_path / "txtai"


@pytest.fixture
def client(llm: FakeLLM, index_path: Path) -> Iterator[TestClient]:
    with TestClient(create_app(make_settings(index_path), llm=llm)) as c:
        yield c


def message(text: str, role: str = "contact") -> dict[str, str]:
    return {"role": role, "text": text}
