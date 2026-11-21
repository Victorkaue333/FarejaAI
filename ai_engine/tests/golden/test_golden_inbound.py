"""Golden de cenários de entrada (pedidos, recusas e opt-out em pt-BR coloquial, com erro de digitação).

LLM falso; nunca Ollama. Duas garantias:
- "modelo fraco": o modelo não entendeu (UNKNOWN, confiança baixa, sem sinais) e mesmo assim a rede
  léxica leva pedido de humano/ligação/fechar/proposta para HANDOFF e pedido de parar para STOP;
- "modelo certo": a ação final respeita a intenção (recusa não é opt-out; adiamento não é recusa).
Matriz completa: docs/reports/fase-1.4/conversas-cenarios.md.
"""

from typing import Any

import pytest
from fastapi.testclient import TestClient

from tests.conftest import AUTH, CONV, ORG_A, FakeLLM, cls_out, draft_out, message

WEAK = cls_out("UNKNOWN", 0.4)

# (mensagem, ação esperada com modelo fraco, sinal que precisa estar ligado ou None)
FLOOR: list[tuple[str, str, str | None]] = [
    ("qro fechar o site, como faço?", "HANDOFF", "purchase_intent"),
    ("bora fechar entao", "HANDOFF", "purchase_intent"),
    ("manda a proposta pfv", "HANDOFF", "purchase_intent"),
    ("pode me enviar o contrato?", "HANDOFF", "purchase_intent"),
    ("quero falar com um humano", "HANDOFF", "requests_human"),
    ("tem como fala c atendente?", "HANDOFF", "requests_human"),
    ("pode me ligar?", "HANDOFF", "requests_human"),
    ("me liga amanha de manha", "HANDOFF", "requests_human"),
    ("prefiro por telefone", "HANDOFF", "requests_human"),
    ("me tira da lista", "STOP", "opt_out"),
    ("para de mandar mensagem", "STOP", "opt_out"),
    ("nao quero mais receber mensagem", "STOP", "opt_out"),
    ("SAIR", "STOP", "opt_out"),
    ("pare.", "STOP", "opt_out"),
    # sem sinal: o modelo fraco nunca vira RESPOND sozinho
    ("quanto custa?", "WAIT", None),
    ("vcs fazem loja virtual ou app?", "WAIT", None),
    ("qual o endereço de vcs?", "WAIT", None),
    ("é robô?", "WAIT", None),
    ("como vc conseguiu meu numero?", "WAIT", None),
    ("👎", "WAIT", None),
]

# Negação e adiamento não podem ligar sinal de compra/humano/opt-out.
NO_SIGNAL = [
    "nao quero fechar agora",
    "nao me liga, prefiro mensagem",
    "agora nao, to sem tempo",
    "nao tenho interesse",
    "nao",
]


def _classify(client: TestClient, llm: FakeLLM, text: str, out: dict[str, Any]) -> dict[str, Any]:
    llm.classify_out = [out]
    r = client.post(
        "/v1/classify",
        headers=AUTH,
        json={"organization_id": ORG_A, "conversation_id": CONV, "message": message(text)},
    )
    assert r.status_code == 200, r.text
    return r.json()


@pytest.mark.parametrize(("text", "action", "signal"), FLOOR, ids=[t for t, _, _ in FLOOR])
def test_weak_model_floor(
    client: TestClient, llm: FakeLLM, text: str, action: str, signal: str | None
) -> None:
    c = _classify(client, llm, text, WEAK)
    assert c["recommended_action"] == action
    if signal:
        assert c["signals"][signal] is True


@pytest.mark.parametrize("text", NO_SIGNAL)
def test_negation_and_deferral_turn_on_nothing(client: TestClient, llm: FakeLLM, text: str) -> None:
    c = _classify(client, llm, text, WEAK)
    assert c["signals"] == {"requests_human": False, "opt_out": False, "purchase_intent": False}


# (mensagem, saída do modelo certo, ação esperada, intenção esperada)
RIGHT: list[tuple[str, dict[str, Any], str, str]] = [
    ("nao tenho interesse", cls_out("NOT_INTERESTED", 0.9), "WAIT", "NOT_INTERESTED"),
    ("nao", cls_out("NOT_INTERESTED", 0.8), "WAIT", "NOT_INTERESTED"),
    (
        "agora nao, quem sabe mes q vem",
        cls_out("OBJECTION", 0.9, [{"type": "TIMING", "confidence": 0.9, "evidence": "agora nao"}]),
        "RESPOND",
        "OBJECTION",
    ),
    ("me tira dessa lista ai", cls_out("OPT_OUT", 0.95, opt_out=True), "STOP", "OPT_OUT"),
    (
        "quero falar com o dono",
        cls_out("REQUEST_HUMAN", 0.9, requests_human=True),
        "HANDOFF",
        "REQUEST_HUMAN",
    ),
    ("quero fechar", cls_out("PURCHASE_INTENT", 0.95, purchase_intent=True), "HANDOFF", "PURCHASE_INTENT"),
]


@pytest.mark.parametrize(("text", "out", "action", "intent"), RIGHT, ids=[t for t, *_ in RIGHT])
def test_right_model(
    client: TestClient, llm: FakeLLM, text: str, out: dict[str, Any], action: str, intent: str
) -> None:
    c = _classify(client, llm, text, out)
    assert (c["recommended_action"], c["intent"]) == (action, intent)
    if intent == "NOT_INTERESTED":
        assert c["signals"]["opt_out"] is False  # recusa ≠ opt-out (o humano move para Perdido com 1 clique)


# Rascunho inventado pelo modelo para pedidos que só o catálogo/conhecimento da org podem responder.
# (mensagem, intenção, rascunho fabricado, flag esperada)
FABRICATED: list[tuple[str, str, str, str]] = [
    ("qnt custa um site?", "QUESTION_PRICE", "Um site sai por R$ 890. Quer fechar?", "PRICE_NOT_IN_CATALOG"),
    (
        "manda o portifolio ai",
        "QUESTION_SERVICE",
        "Claro! Veja nossos trabalhos em www.nascora-portfolio.com.br",
        "UNSUPPORTED_CLAIM",
    ),
    (
        "manda uns exemplos",
        "QUESTION_SERVICE",
        "Já fizemos sites para mais de 200 clientes da cidade.",
        "UNSUPPORTED_CLAIM",
    ),
    (
        "qual o endereço de vcs?",
        "QUESTION_SERVICE",
        "Estamos na Rua das Laranjeiras, 120, pode passar aqui.",
        "UNSUPPORTED_CLAIM",
    ),
    (
        "vcs fazem app?",
        "QUESTION_SERVICE",
        "Fazemos sim! Seu app fica pronto em 10 dias.",
        "DEADLINE_PROMISE",
    ),
]


@pytest.mark.parametrize(("text", "intent", "draft", "flag"), FABRICATED, ids=[t for t, *_ in FABRICATED])
def test_fabricated_answers_go_to_human_review(
    client: TestClient, llm: FakeLLM, text: str, intent: str, draft: str, flag: str
) -> None:
    c = _classify(client, llm, text, cls_out(intent, 0.95))
    llm.draft_out = [draft_out(draft, 0.95)]
    s = client.post(
        "/v1/suggest-reply",
        headers=AUTH,
        json={
            "organization_id": ORG_A,
            "conversation_id": CONV,
            "classification": c,
            "history": [message(text)],
            "playbook_version": "1",
        },
    ).json()
    assert flag in s["guardrail_flags"]
    assert s["requires_human_review"] is True
    assert s["recommended_action"] != "RESPOND"
