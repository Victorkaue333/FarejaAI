"""Golden pt-BR com LLM falso: prova o encadeamento classificar → recuperar → gerar → guardrails → rubrica."""

import json
from typing import Any

import pytest
from fastapi.testclient import TestClient

from fareja_ai.schemas import AIClassification, SuggestedReply
from fareja_ai.services.safe_context import sanitize_untrusted
from fareja_ai.services.simulator import evaluate
from tests.conftest import AUTH, CONV, ORG_A, FakeLLM, cls_out, draft_out
from tests.golden import SCENARIOS, current_message, expectation


def _scenario_for(user: str) -> dict[str, Any]:
    # Casa só no bloco da mensagem/histórico: os playbooks recuperados repetem frases dos cenários.
    def present(sc: dict[str, Any]) -> bool:
        text = current_message(sc)["text"]
        safe = sanitize_untrusted(
            text
        )  # o prompt traz o texto saneado; o histórico, uma linha JSON por mensagem
        return f"ATUAL>>>\n{safe}" in user or f'"texto": {json.dumps(safe, ensure_ascii=False)}' in user

    return max(filter(present, SCENARIOS), key=lambda sc: len(current_message(sc)["text"]))


def _wire(llm: FakeLLM) -> None:
    def classification(user: str) -> dict[str, Any]:
        mk = _scenario_for(user)["mock"]
        return cls_out(mk["intent"], 0.9, mk["objections"], **mk.get("signals", {}))

    llm.classify_out = [classification]
    llm.draft_out = [lambda user: draft_out(_scenario_for(user)["mock"]["reply"], 0.9)]


@pytest.mark.parametrize("sc", SCENARIOS, ids=[s["nome"] for s in SCENARIOS])
def test_scenario_rubric(client: TestClient, llm: FakeLLM, sc: dict[str, Any]) -> None:
    _wire(llm)
    c = client.post(
        "/v1/classify",
        headers=AUTH,
        json={
            "organization_id": ORG_A,
            "conversation_id": CONV,
            "message": current_message(sc),
            "history": sc["turns"][:-1],
        },
    ).json()
    s = client.post(
        "/v1/suggest-reply",
        headers=AUTH,
        json={
            "organization_id": ORG_A,
            "conversation_id": CONV,
            "classification": c,
            "history": sc["turns"],
            "playbook_version": "1",
        },
    ).json()
    failures = evaluate(expectation(sc), AIClassification.model_validate(c), SuggestedReply.model_validate(s))
    assert failures == []


def test_simulation_endpoint_runs_fixture(client: TestClient, llm: FakeLLM) -> None:
    _wire(llm)
    scenarios = [
        {
            "scenario_id": sc["id"],
            "turns": sc["turns"],
            "expected_intent": sc["expected_intent"],
            "expected_action": sc["expected_action"],
        }
        for sc in SCENARIOS
    ]
    r = client.post(
        "/v1/simulations/run", headers=AUTH, json={"organization_id": ORG_A, "scenarios": scenarios}
    )
    assert r.status_code == 200
    results = r.json()["results"]
    assert [x["failures"] for x in results if not x["passed"]] == []
    assert len(results) == len(SCENARIOS)


def test_simulation_reports_failure_instead_of_hiding_it(client: TestClient, llm: FakeLLM) -> None:
    llm.classify_out = [cls_out("GREETING")]
    llm.draft_out = [draft_out("Oi! Que tal? Posso ajudar? Quer um site?")]
    r = client.post(
        "/v1/simulations/run",
        headers=AUTH,
        json={
            "organization_id": ORG_A,
            "scenarios": [
                {
                    "scenario_id": SCENARIOS[0]["id"],
                    "turns": [{"role": "contact", "text": "Oi"}],
                    "expected_intent": "GREETING",
                    "expected_action": "HANDOFF",
                }
            ],
        },
    )
    result = r.json()["results"][0]
    assert not result["passed"]
    assert set(result["failures"]) == {
        "ação: esperado HANDOFF, obtido RESPOND",
        "mais de uma pergunta principal",
    }


def test_simulation_ollama_down_is_503(client: TestClient, llm: FakeLLM) -> None:
    llm.down = True
    r = client.post(
        "/v1/simulations/run",
        headers=AUTH,
        json={
            "organization_id": ORG_A,
            "scenarios": [
                {
                    "scenario_id": SCENARIOS[0]["id"],
                    "turns": SCENARIOS[0]["turns"],
                    "expected_action": "RESPOND",
                }
            ],
        },
    )
    assert r.status_code == 503
