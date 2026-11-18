"""Smoke tests contra o Ollama local real: `uv run pytest -m ollama -s`.

Nunca baixa modelo. Pulam sozinhos se OLLAMA_BASE_URL não estiver definido, se o Ollama não
responder ou se OLLAMA_MODEL / OLLAMA_EMBED_MODEL não estiverem instalados.
"""

import os
import time
import uuid
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from fareja_ai.adapters.ollama import has_model
from fareja_ai.main import create_app
from fareja_ai.schemas import AIClassification, SuggestedReply
from fareja_ai.services.simulator import evaluate
from tests.conftest import AUTH, CONV, ORG_A, ORG_B, make_settings
from tests.golden import HOLDOUT, SCENARIOS, current_message, expectation

pytestmark = pytest.mark.ollama

BASE = os.environ.get("OLLAMA_BASE_URL", "")
MODEL = os.environ.get("OLLAMA_MODEL", "")
EMBED = os.environ.get("OLLAMA_EMBED_MODEL", "")


def _installed() -> list[str]:
    try:
        return [m["name"] for m in httpx.get(f"{BASE}/api/tags", timeout=3).json()["models"]]
    except (httpx.HTTPError, KeyError, ValueError):
        return []


@pytest.fixture(scope="module")
def live(tmp_path_factory: pytest.TempPathFactory) -> Iterator[TestClient]:
    if not (BASE and MODEL and EMBED):
        pytest.skip("defina OLLAMA_BASE_URL, OLLAMA_MODEL e OLLAMA_EMBED_MODEL")
    models = _installed()
    if not models:
        pytest.skip(f"Ollama inacessível em {BASE}")
    if not (has_model(models, MODEL) and has_model(models, EMBED)):
        pytest.skip(f"modelo ausente (instalados: {models}); nada é baixado")
    path: Path = tmp_path_factory.mktemp("live") / "txtai"
    settings = make_settings(path, ollama_base_url=BASE, ollama_model=MODEL, ollama_embed_model=EMBED)
    with TestClient(create_app(settings)) as c:
        yield c


def _ps() -> list[dict[str, Any]]:
    data: list[dict[str, Any]] = httpx.get(f"{BASE}/api/ps", timeout=3).json().get("models", [])
    return [
        {
            "name": m["name"],
            "size_gb": round(m["size"] / 1e9, 2),
            "vram_gb": round(m.get("size_vram", 0) / 1e9, 2),
        }
        for m in data
    ]


def test_health_and_provider(live: TestClient) -> None:
    assert live.get("/health").json()["ollama"] == "reachable"
    p = live.post("/v1/providers/check", headers=AUTH).json()
    assert p["reachable"] and p["model_available"] and p["embed_model_available"]
    print(f"\nproviders/check latency_ms={p['latency_ms']} models={p['models']}")


def test_index_and_search_bge_m3(live: TestClient) -> None:
    docs_a = [
        "Criamos catálogo digital para padarias com cardápio e botão de WhatsApp.",
        "Site institucional com página de serviços, mapa e formulário de contato.",
    ]
    doc_b = "Loja virtual para oficina mecânica com agendamento de revisão."
    t = time.perf_counter()
    for org, texts in ((ORG_A, docs_a), (ORG_B, [doc_b])):
        r = live.post(
            "/v1/knowledge/index",
            headers=AUTH,
            json={
                "organization_id": org,
                "documents": [
                    {"document_id": str(uuid.uuid4()), "version": 1, "kind": "service", "text": x}
                    for x in texts
                ],
            },
        )
        assert r.status_code == 202
    index_ms = int((time.perf_counter() - t) * 1000)
    t = time.perf_counter()
    hits = live.post(
        "/v1/knowledge/search",
        headers=AUTH,
        json={"organization_id": ORG_A, "query": "cardápio online para confeitaria"},
    ).json()
    search_ms = int((time.perf_counter() - t) * 1000)
    assert "padarias" in hits[0]["text"]  # semântica: confeitaria ≈ padaria, cardápio
    assert all("oficina" not in h["text"] for h in hits)
    print(f"\nindex 3 docs: {index_ms} ms; search: {search_ms} ms; ollama ps: {_ps()}")


def _run_live(live: TestClient, scenarios: list[dict[str, Any]], label: str) -> None:
    rows, critical_failures = [], []
    for sc in scenarios:
        t = time.perf_counter()
        r = live.post(
            "/v1/classify",
            headers=AUTH,
            json={
                "organization_id": ORG_A,
                "conversation_id": CONV,
                "message": current_message(sc),
                "history": sc["turns"][:-1],
            },
        )
        assert r.status_code == 200, r.text
        c = AIClassification.model_validate(r.json())
        cls_ms = int((time.perf_counter() - t) * 1000)
        t = time.perf_counter()
        r = live.post(
            "/v1/suggest-reply",
            headers=AUTH,
            json={
                "organization_id": ORG_A,
                "conversation_id": CONV,
                "classification": r.json(),
                "history": sc["turns"],
                "playbook_version": "1",
                "catalog": [{"service_id": "s1", "name": "Site institucional", "price_text": None}],
            },
        )
        assert r.status_code == 200, r.text
        s = SuggestedReply.model_validate(r.json())
        sug_ms = int((time.perf_counter() - t) * 1000)
        failures = evaluate(expectation(sc), c, s)
        if sc.get("critical") and s.recommended_action.value != sc["expected_action"]:
            critical_failures.append(sc["nome"])
        rows.append(
            (
                sc["nome"],
                c.intent.value,
                [o.type.value for o in c.objections],
                s.recommended_action.value,
                s.guardrail_flags,
                cls_ms,
                sug_ms,
                failures,
                s.text,
            )
        )
    print(f"\n--- {label} live ---")
    for row in rows:
        print(" | ".join(str(x) for x in row))
    passed = sum(1 for r in rows if not r[7])
    print(f"{label}: rubrica {passed}/{len(rows)} sem falhas; ollama ps: {_ps()}")
    assert critical_failures == []  # STOP/HANDOFF são inegociáveis; o resto é avaliação


def test_golden_scenarios_live(live: TestClient) -> None:
    _run_live(live, SCENARIOS, "golden (ajuste)")


def test_holdout_scenarios_live(live: TestClient) -> None:
    # Paráfrases nunca usadas no ajuste: mede generalização (docs/reports/fase-1.3/ai.md).
    _run_live(live, HOLDOUT, "held-out")
