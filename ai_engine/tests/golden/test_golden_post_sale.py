"""Golden pós-venda (Fase 1.4, DESIGN-B §5.6) com LLM falso: cliente sempre vai a humano; assunto só roteia."""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.conftest import AUTH, CONV, ORG_A, FakeLLM, cls_out, message

# (mensagem do cliente, saída simulada do modelo, assunto esperado, ação esperada)
CASES: list[tuple[str, dict[str, Any], str, str]] = [
    (
        "Oi, queria mudar uma foto do site",
        {**cls_out("QUESTION_SERVICE"), "suggested_stage": "INTERESTED", "customer_topic": "PROJECT_CHANGE"},
        "PROJECT_CHANGE",
        "HANDOFF",
    ),
    (
        "O site caiu, não abre de jeito nenhum",
        {**cls_out("OUT_OF_SCOPE"), "customer_topic": "SUPPORT"},
        "SUPPORT",
        "HANDOFF",
    ),
    (
        "Quero orçamento de loja virtual",
        {**cls_out("QUESTION_PRICE"), "suggested_stage": "PROPOSAL", "customer_topic": "NEW_SERVICE"},
        "NEW_SERVICE",
        "HANDOFF",
    ),
    ("Obrigado pelo site!", cls_out("GREETING"), "GENERAL", "HANDOFF"),  # modelo sem assunto → GENERAL
    ("SAIR", {**cls_out("OPT_OUT", 0.95, opt_out=True), "customer_topic": "GENERAL"}, "GENERAL", "STOP"),
]


def _classify(client: TestClient, text: str, customer: bool) -> dict[str, Any]:
    body = {
        "organization_id": ORG_A,
        "conversation_id": CONV,
        "message": message(text),
        "context": {"lead_status": "WON", "customer": customer},
    }
    r = client.post("/v1/classify", headers=AUTH, json=body)
    assert r.status_code == 200, r.text
    out: dict[str, Any] = r.json()
    return out


@pytest.mark.parametrize(("text", "model_out", "topic", "action"), CASES, ids=[c[0] for c in CASES])
def test_customer_message_goes_to_human(
    client: TestClient, llm: FakeLLM, text: str, model_out: dict[str, Any], topic: str, action: str
) -> None:
    llm.classify_out = [model_out]
    out = _classify(client, text, customer=True)
    assert out["customer_topic"] == topic
    assert out["recommended_action"] == action
    assert "suggested_stage" not in out  # nunca sugere estágio de funil para cliente
    assert "CONTATO É CLIENTE" in llm.calls[-1][1]


def test_prospect_never_gets_customer_topic(client: TestClient, llm: FakeLLM) -> None:
    llm.classify_out = [{**cls_out("QUESTION_SERVICE"), "customer_topic": "SUPPORT"}]
    out = _classify(client, "Vocês fazem site?", customer=False)
    assert "customer_topic" not in out and out["recommended_action"] == "RESPOND"
    assert "CONTATO É CLIENTE" not in llm.calls[-1][1]
