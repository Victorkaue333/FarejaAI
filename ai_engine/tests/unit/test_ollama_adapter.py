"""Adaptador Ollama real, sem Ollama: porta fechada e httpx.MockTransport."""

import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from fareja_ai.adapters.ollama import InvalidModelOutput, ModelUnavailable, OllamaClient, OllamaUnavailable
from fareja_ai.main import create_app
from tests.conftest import AUTH, CONV, ORG_A, make_settings, message


def test_real_client_against_closed_port(index_path: Path) -> None:
    with TestClient(create_app(make_settings(index_path))) as c:  # sem llm=: OllamaClient de verdade
        assert c.get("/health").json() == {"status": "degraded", "ollama": "unreachable", "index": "empty"}
        assert c.post("/v1/providers/check", headers=AUTH).json()["reachable"] is False
        r = c.post(
            "/v1/classify",
            headers=AUTH,
            json={"organization_id": ORG_A, "conversation_id": CONV, "message": message("oi")},
        )
        assert r.status_code == 503 and r.json()["code"] == "AI_UNAVAILABLE"


def _client(index_path: Path, handler: httpx.MockTransport) -> OllamaClient:
    client = OllamaClient(make_settings(index_path))
    client.http = httpx.Client(base_url="http://ollama.test", transport=handler)
    return client


def _chat(content: str) -> httpx.MockTransport:
    return httpx.MockTransport(lambda _r: httpx.Response(200, json={"message": {"content": content}}))


def test_think_block_is_stripped(index_path: Path) -> None:
    c = _client(index_path, _chat('<think>raciocínio</think>\n{"ok": true}'))
    assert c.chat_json("s", "u", {}, 0) == {"ok": True}


def test_request_disables_thinking_and_sends_schema(index_path: Path) -> None:
    seen: dict[str, object] = {}

    def handler(r: httpx.Request) -> httpx.Response:
        seen.update(json.loads(r.content))
        return httpx.Response(200, json={"message": {"content": "{}"}})

    _client(index_path, httpx.MockTransport(handler)).chat_json("s", "u", {"type": "object"}, 0.1)
    assert seen["think"] is False and seen["stream"] is False and seen["format"] == {"type": "object"}
    assert seen["model"] == "qwen3:8b"


@pytest.mark.parametrize(
    ("response", "error"),
    [
        (httpx.Response(200, json={"message": {"content": "não é json"}}), InvalidModelOutput),
        (httpx.Response(200, json={"message": {"content": "[1, 2]"}}), InvalidModelOutput),
        (httpx.Response(404, json={"error": "model not found"}), ModelUnavailable),
        (httpx.Response(500, text="boom"), OllamaUnavailable),
        (httpx.Response(200, text="<html>proxy</html>"), OllamaUnavailable),
    ],
)
def test_error_mapping(index_path: Path, response: httpx.Response, error: type[Exception]) -> None:
    c = _client(index_path, httpx.MockTransport(lambda _r: response))
    with pytest.raises(error):
        c.chat_json("s", "u", {}, 0)


def test_embed_count_mismatch(index_path: Path) -> None:
    c = _client(index_path, httpx.MockTransport(lambda _r: httpx.Response(200, json={"embeddings": [[0.1]]})))
    with pytest.raises(OllamaUnavailable):
        c.embed(["a", "b"])
