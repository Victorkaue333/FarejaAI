"""Saídas reais da API validadas contra docs/contracts (JSON Schema 2020-12 + componentes do OpenAPI)."""

import json
import uuid
from enum import StrEnum
from pathlib import Path
from typing import Any

import pytest
import yaml
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012

from fareja_ai import schemas as m
from tests.conftest import AUTH, CONV, ORG_A, FakeLLM, cls_out, draft_out, message

CONTRACTS = Path(__file__).resolve().parents[3] / "docs" / "contracts"
BASE = "https://fareja.ai/contracts/v1/"
OPENAPI = yaml.safe_load((CONTRACTS / "openapi.ai-engine.v1.yaml").read_text("utf-8"))


def _registry() -> Registry:
    reg: Registry = Registry()
    for f in (CONTRACTS / "schemas").glob("*.json"):
        res = Resource.from_contents(json.loads(f.read_text("utf-8")))
        # O $id fica em BASE/<nome>; o OpenAPI referencia ./schemas/<nome>: registra os dois.
        reg = reg.with_resources([(BASE + f.name, res), (BASE + "schemas/" + f.name, res)])
    return reg.with_resource(BASE + "openapi.ai-engine.v1.yaml", DRAFT202012.create_resource(OPENAPI))


REGISTRY = _registry()


def validate(instance: Any, ref: str) -> None:
    target = f"openapi.ai-engine.v1.yaml{ref}" if ref.startswith("#") else ref
    v = Draft202012Validator({"$ref": BASE + target}, registry=REGISTRY, format_checker=FormatChecker())
    errors = sorted(v.iter_errors(instance), key=str)
    assert not errors, [e.message for e in errors]


def _enum(schema_file: str, *path: str) -> set[str]:
    node: Any = json.loads((CONTRACTS / "schemas" / schema_file).read_text("utf-8"))
    for p in path:
        node = node[p]
    return set(node["enum"])


@pytest.mark.parametrize(
    ("enum", "expected"),
    [
        (m.Intent, _enum("AIClassification.schema.json", "properties", "intent")),
        (
            m.ObjectionType,
            _enum("AIClassification.schema.json", "properties", "objections", "items", "properties", "type"),
        ),
        (m.AgentAction, _enum("AgentAction.schema.json")),
        (m.LeadStatus, _enum("LeadStatus.schema.json")),
        (m.GuardrailFlag, _enum("SuggestedReply.schema.json", "properties", "guardrail_flags", "items")),
        (
            m.Collection,
            set(
                OPENAPI["components"]["schemas"]["IndexRequest"]["properties"]["documents"]["items"][
                    "properties"
                ]["collection"]["enum"]
            ),
        ),
    ],
)
def test_enums_match_contract(enum: type[StrEnum], expected: set[str]) -> None:
    assert {e.value for e in enum} == expected


def test_outputs_conform(client: TestClient, llm: FakeLLM) -> None:
    llm.classify_out = [
        cls_out("OBJECTION", objections=[{"type": "PRICE", "confidence": 0.8, "evidence": "caro"}])
    ]
    llm.draft_out = [draft_out("Entendo. O que pesou mais na decisão?", sources=[1])]

    validate(client.get("/health").json(), "#/components/schemas/Health")
    validate(client.post("/v1/providers/check", headers=AUTH).json(), "#/components/schemas/ProviderCheck")

    c = client.post(
        "/v1/classify",
        headers=AUTH,
        json={"organization_id": ORG_A, "conversation_id": CONV, "message": message("Achei caro.")},
    ).json()
    validate(c, "AIClassification.schema.json")

    s = client.post(
        "/v1/suggest-reply",
        headers=AUTH,
        json={
            "organization_id": ORG_A,
            "conversation_id": CONV,
            "classification": c,
            "history": [message("Achei caro.")],
            "playbook_version": "1",
        },
    ).json()
    validate(s, "SuggestedReply.schema.json")
    assert s["citations"]

    doc = {"document_id": str(uuid.uuid4()), "version": 1, "kind": "faq", "text": "Site com catálogo"}
    r = client.post("/v1/knowledge/index", headers=AUTH, json={"organization_id": ORG_A, "documents": [doc]})
    assert r.status_code == 202
    validate(r.json(), "#/paths/~1v1~1knowledge~1index/post/responses/202/content/application~1json/schema")
    hits = client.post(
        "/v1/knowledge/search", headers=AUTH, json={"organization_id": ORG_A, "query": "catálogo"}
    ).json()
    validate(hits, "#/paths/~1v1~1knowledge~1search/post/responses/200/content/application~1json/schema")

    sim = client.post(
        "/v1/simulations/run",
        headers=AUTH,
        json={
            "organization_id": ORG_A,
            "scenarios": [
                {
                    "scenario_id": str(uuid.uuid4()),
                    "turns": [message("Achei caro.")],
                    "expected_action": "RESPOND",
                }
            ],
        },
    ).json()
    validate(sim, "#/components/schemas/SimulationResult")


def test_handoff_reply_conforms(client: TestClient, llm: FakeLLM) -> None:
    llm.classify_out = [cls_out("PURCHASE_INTENT", purchase_intent=True)]
    c = client.post(
        "/v1/classify",
        headers=AUTH,
        json={"organization_id": ORG_A, "conversation_id": CONV, "message": message("Quero contratar")},
    ).json()
    s = client.post(
        "/v1/suggest-reply",
        headers=AUTH,
        json={
            "organization_id": ORG_A,
            "conversation_id": CONV,
            "classification": c,
            "history": [message("Quero contratar")],
            "playbook_version": "1",
        },
    ).json()
    validate(s, "SuggestedReply.schema.json")


@pytest.mark.parametrize("call", ["auth", "validation", "unavailable", "not_found"])
def test_errors_are_problem_details(client: TestClient, llm: FakeLLM, call: str) -> None:
    llm.down = True
    r = {
        "auth": lambda: client.post("/v1/classify", json={}),
        "validation": lambda: client.post("/v1/classify", headers=AUTH, json={}),
        "unavailable": lambda: client.post(
            "/v1/classify",
            headers=AUTH,
            json={"organization_id": ORG_A, "conversation_id": CONV, "message": message("oi")},
        ),
        "not_found": lambda: client.get("/v2/x"),
    }[call]()
    assert r.headers["content-type"].startswith("application/problem+json")
    validate(r.json(), "ProblemDetails.schema.json")
