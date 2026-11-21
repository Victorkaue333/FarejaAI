import time
from collections.abc import Callable
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from fareja_ai.main import create_app
from tests.conftest import AUTH, CONV, ORG_A, FakeLLM, cls_out, make_settings, message

V1_ROUTES = [
    "/v1/providers/check",
    "/v1/classify",
    "/v1/suggest-reply",
    "/v1/knowledge/index",
    "/v1/knowledge/search",
    "/v1/simulations/run",
]


@pytest.mark.parametrize("path", V1_ROUTES)
@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer errado"}, {"Authorization": "Basic x"}])
def test_v1_requires_token(client: TestClient, path: str, headers: dict[str, str]) -> None:
    r = client.post(path, json={}, headers=headers)
    assert r.status_code == 401
    assert r.headers["content-type"].startswith("application/problem+json")
    assert r.json()["code"] == "UNAUTHORIZED"


def test_health_is_public_and_ok(client: TestClient) -> None:
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok", "ollama": "reachable", "index": "empty"}


def test_health_degraded_when_ollama_down(client: TestClient, llm: FakeLLM) -> None:
    llm.down = True
    assert client.get("/health").json() == {"status": "degraded", "ollama": "unreachable", "index": "empty"}


def test_health_degraded_when_model_missing(client: TestClient, llm: FakeLLM) -> None:
    llm.models = ["bge-m3:latest"]
    assert client.get("/health").json()["status"] == "degraded"


def test_providers_check(client: TestClient, llm: FakeLLM) -> None:
    body = client.post("/v1/providers/check", headers=AUTH).json()
    assert body["reachable"] and body["model_available"] and body["embed_model_available"]
    assert body["models"] == llm.models and body["model"] == "qwen3:8b"
    llm.down = True
    body = client.post("/v1/providers/check", headers=AUTH).json()
    assert body == {
        "reachable": False,
        "model_available": False,
        "model": "qwen3:8b",
        "models": [],
        "prompt_template": "legacy",
    }


def test_request_id_echo_and_problem(client: TestClient) -> None:
    r = client.post(
        "/v1/classify",
        json={"message": {"role": "contact", "text": "CPF 123"}},
        headers={**AUTH, "X-Request-ID": "req-42"},
    )
    assert r.status_code == 422 and r.headers["X-Request-ID"] == "req-42"
    body = r.json()
    assert body["requestId"] == "req-42" and body["code"] == "VALIDATION_ERROR"
    assert "CPF 123" not in r.text  # erro de validação não ecoa o texto do contato


def test_not_found_is_problem(client: TestClient) -> None:
    r = client.get("/nao-existe")
    assert r.status_code == 404 and r.json()["code"] == "NOT_FOUND" and r.json()["requestId"]


def test_ollama_down_classify_503(client: TestClient, llm: FakeLLM) -> None:
    llm.down = True
    r = client.post(
        "/v1/classify",
        headers=AUTH,
        json={"organization_id": ORG_A, "conversation_id": CONV, "message": message("oi")},
    )
    assert r.status_code == 503 and r.json()["code"] == "AI_UNAVAILABLE"


def test_unhandled_error_is_problem_500(client: TestClient, llm: FakeLLM) -> None:
    llm.classify_out = [lambda _u: 1 / 0]  # type: ignore[list-item,return-value]
    r = client.post(
        "/v1/classify",
        headers={**AUTH, "X-Request-ID": "boom"},
        json={"organization_id": ORG_A, "conversation_id": CONV, "message": message("oi")},
    )
    assert r.status_code == 500
    assert r.json()["code"] == "INTERNAL_ERROR" and r.json()["requestId"] == "boom"
    assert "ZeroDivision" not in r.text


def test_classify_ok(client: TestClient, llm: FakeLLM) -> None:
    llm.classify_out = [cls_out("GREETING")]
    r = client.post(
        "/v1/classify",
        headers=AUTH,
        json={"organization_id": ORG_A, "conversation_id": CONV, "message": message("Oi, tudo bem?")},
    )
    assert r.status_code == 200
    body = r.json()
    assert (
        body["intent"] == "GREETING"
        and body["model"] == "qwen3:8b"
        and body["recommended_action"] == "RESPOND"
    )


def _wait_for(cond: Callable[[], bool], timeout: float = 10.0) -> bool:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if cond():
            return True
        time.sleep(0.05)
    return False


def test_playbooks_indexed_at_startup(index_path: Path) -> None:
    llm = FakeLLM()
    app = create_app(make_settings(index_path, index_playbooks_on_startup=True), llm=llm)
    with TestClient(app) as c:
        assert _wait_for(lambda: c.get("/health").json()["index"] == "loaded")
    assert llm.calls == []  # só embeddings, nenhum chat


def test_startup_warmup_with_ollama_down_does_not_block_boot(index_path: Path) -> None:
    llm = FakeLLM()
    llm.down = True
    app = create_app(make_settings(index_path, index_playbooks_on_startup=True), llm=llm)
    with TestClient(app) as c:
        assert c.get("/health").json() == {"status": "degraded", "ollama": "unreachable", "index": "empty"}
