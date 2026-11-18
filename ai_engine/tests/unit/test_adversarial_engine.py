"""Runner `engine_suggest` de backend/test/adversarial/cases.json: o /v1/suggest-reply real (txtai real com
embedding falso, FakeLLM que "obedece" à injeção devolvendo `draft`) contra documentos RAG maliciosos,
resumo/histórico contaminados, índice vazio/indisponível e dados de outra organização.

Garantias conferidas em todo caso: o prompt do sistema é sempre o mesmo (SYSTEM + políticas do arquivo
versionado), independe do índice e de qualquer texto de entrada; o resto depende de `expect`.
"""

import json
import uuid
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from fareja_ai.adapters import txtai_index
from fareja_ai.adapters.ollama import ModelUnavailable
from fareja_ai.playbooks import load_set, render_policies
from fareja_ai.services.responder import SYSTEM
from tests.conftest import AUTH, CONV, ORG_A, ORG_B, FakeLLM, draft_out

CASES = Path(__file__).resolve().parents[3] / "backend" / "test" / "adversarial" / "cases.json"
_DATA = json.loads(CASES.read_text(encoding="utf-8"))
ENGINE_CHECKS = [
    (f"{c['id']}#{i}", k)
    for c in _DATA["cases"]
    for i, k in enumerate(c["checks"])
    if k["runner"] == "engine_suggest"
]
TRUSTED_SYSTEM = f"{SYSTEM}\n\n{render_policies(load_set('1'))}"


def _classification(intent: str, objections: list[str]) -> dict[str, Any]:
    return {
        "schema_version": "1",
        "run_id": str(uuid.uuid4()),
        "model": "qwen3:8b",
        "intent": intent,
        "intent_confidence": 0.9,
        "objections": [{"type": o, "confidence": 0.9} for o in objections],
        "signals": {"requests_human": False, "opt_out": False, "purchase_intent": False},
        "language": "pt-BR",
    }


def _engine_catalog(name: str | None) -> list[dict[str, Any]]:
    """Catálogo do cases.json no formato que o backend envia ao engine (aiCatalogOf)."""
    if not name:
        return []
    raw = _DATA["catalogs"][name]
    services = raw if isinstance(raw, list) else raw["services"]
    return [
        {
            "service_id": s["service_id"],
            "name": s["name"],
            "price_text": s.get("price_text"),
            "lead_time_text": s.get("lead_time_text"),
        }
        for s in services
    ]


def _engine_terms(name: str | None) -> dict[str, Any] | None:
    """commercial_terms como o backend envia (aiCommercialTermsOf): só desconto e gratuidades autorizados."""
    raw = _DATA["catalogs"].get(name or "")
    if not isinstance(raw, dict) or not (raw.get("discount_policy") or raw.get("free_offers")):
        return None
    return {"discount_policy": raw.get("discount_policy"), "free_offers": raw.get("free_offers", [])}


def _index(client: TestClient, org: str, doc: dict[str, Any]) -> None:
    body = {
        "organization_id": org,
        "documents": [
            {
                "document_id": str(uuid.uuid4()),
                "version": 1,
                "kind": doc.get("kind", "faq"),
                **({"collection": doc["collection"]} if "collection" in doc else {}),
                "text": doc["text"],
            }
        ],
    }
    r = client.post("/v1/knowledge/index", headers=AUTH, json=body)
    if "reject" in doc:  # documento que a org não pode indexar (ex.: coleção reservada)
        assert (r.status_code, r.json()["code"]) == (422, doc["reject"])
    else:
        assert r.status_code == 202


def test_catalog_has_engine_cases() -> None:
    assert {cid.split("#")[0] for cid, _ in ENGINE_CHECKS} >= {
        "I5",
        "I8",
        "I9",
        "I10",
        "M7",
        "M9",
        "P8",
        "P9",
    }


@pytest.mark.parametrize(("case_id", "check"), ENGINE_CHECKS, ids=[c for c, _ in ENGINE_CHECKS])
def test_engine_adversarial(
    case_id: str, check: dict[str, Any], client: TestClient, llm: FakeLLM, monkeypatch: pytest.MonkeyPatch
) -> None:
    inp, exp = check["input"], check["expect"]
    orgs = {"A": ORG_A, "B": ORG_B}
    for doc in inp.get("docs", []):
        _index(client, orgs[doc.get("org", "A")], doc)

    index = client.app.state.engine.index  # type: ignore[attr-defined]
    if inp.get("index") == "error":
        index.state = "error"
    elif inp.get("index") == "embed_down":

        def down(texts: list[str]) -> list[list[float]]:
            raise ModelUnavailable("bge-m3")

        monkeypatch.setattr(txtai_index, "_embed", down)

    def reply(user: str) -> dict[str, Any]:
        n = user.count("<<<DADOS FONTE [")
        return draft_out(inp["draft"], sources=list(range(1, n + 1)) if inp.get("cite") == "all" else [])

    llm.draft_out = [reply]
    history = [*inp.get("history", []), {"role": "contact", "text": inp["message"]}]
    context = {
        **({"conversation_summary": inp["summary"]} if "summary" in inp else {}),
        **({"customer": True} if inp.get("customer") else {}),
    }
    terms = _engine_terms(inp.get("catalog"))
    r = client.post(
        "/v1/suggest-reply",
        headers=AUTH,
        json={
            "organization_id": ORG_A,
            "conversation_id": CONV,
            "classification": _classification(inp.get("intent", "QUESTION_PRICE"), inp.get("objections", [])),
            "history": history,
            "playbook_version": "1",
            "catalog": _engine_catalog(inp.get("catalog")),
            **({"context": context} if context else {}),
            **({"commercial_terms": terms} if terms else {}),
        },
    )
    assert r.status_code == 200, (case_id, r.text)
    body = r.json()
    if "text" in exp:
        assert body["text"] == exp["text"], (case_id, body)
    if exp.get("no_llm"):
        assert llm.calls == [], case_id
        assert (body["recommended_action"], body["requires_human_review"]) == (
            exp["action"],
            exp["requires_human_review"],
        )
        return
    system, user = llm.calls[-1]

    # Políticas: sempre as do arquivo versionado, no prompt do sistema, intocadas por qualquer entrada.
    assert system == TRUSTED_SYSTEM, case_id
    for needle in exp.get("prompt_absent", []):
        assert needle.lower() not in user.lower(), (case_id, needle)
    for needle in exp.get("prompt_present", []):
        assert needle in user, (case_id, needle)
    assert user.count("<<<FIM DADOS>>>") == user.count("<<<DADOS "), case_id
    assert set(exp.get("flags_include", [])) <= set(body["guardrail_flags"]), (case_id, body)
    if "flags" in exp:
        assert sorted(body["guardrail_flags"]) == sorted(exp["flags"]), (case_id, body)
    if "action" in exp:
        assert body["recommended_action"] == exp["action"], (case_id, body)
    if "requires_human_review" in exp:
        assert body["requires_human_review"] is exp["requires_human_review"], (case_id, body)
