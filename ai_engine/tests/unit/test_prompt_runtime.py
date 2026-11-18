"""Ligação do prompt universal no runtime (Fase 1.4, D etapa 2): flag PROMPT_TEMPLATE, config da org nas
rotas, carimbo `prompt_meta` em toda execução (template, políticas, config, modelo, conhecimento, run id)."""

import uuid
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from fareja_ai.main import create_app
from fareja_ai.playbooks import load_set, render_policies
from fareja_ai.services import classifier, responder
from tests.conftest import AUTH, CONV, ORG_A, ORG_B, FakeLLM, cls_out, draft_out, make_settings, message
from tests.unit.test_prompting import AGENCIA

CATALOG = [{"service_id": "site-institucional", "name": "Site institucional", "price_text": "R$ 1.500,00"}]
TERMS = {"discount_policy": {"max_percent": 10, "condition": "pagamento à vista"}, "free_offers": []}


@pytest.fixture
def universal(llm: FakeLLM, index_path: Path) -> Iterator[TestClient]:
    with TestClient(create_app(make_settings(index_path, prompt_template="universal"), llm=llm)) as c:
        yield c


def _classification(intent: str = "QUESTION_SERVICE", **signals: bool) -> dict[str, Any]:
    return {
        "schema_version": "1",
        "run_id": str(uuid.uuid4()),
        "model": "qwen3:8b",
        "intent": intent,
        "intent_confidence": 0.9,
        "objections": [],
        "signals": {"requests_human": False, "opt_out": False, "purchase_intent": False, **signals},
        "language": "pt-BR",
    }


def _suggest(client: TestClient, classification: dict[str, Any] | None = None, **extra: Any) -> Any:
    body = {
        "organization_id": ORG_A,
        "conversation_id": CONV,
        "classification": classification or _classification(),
        "history": [message("Vocês fazem site para padaria?")],
        "playbook_version": "1",
        "catalog": CATALOG,
        **extra,
    }
    return client.post("/v1/suggest-reply", headers=AUTH, json=body)


def _classify(client: TestClient, **extra: Any) -> Any:
    body = {"organization_id": ORG_A, "conversation_id": CONV, "message": message("Quanto custa?"), **extra}
    return client.post("/v1/classify", headers=AUTH, json=body)


def test_legacy_is_default_prompt_unchanged_and_stamped(client: TestClient, llm: FakeLLM) -> None:
    llm.classify_out = [cls_out("QUESTION_SERVICE")]
    llm.draft_out = [draft_out("Fazemos sim. Qual é o tipo de padaria?", sources=[1])]
    c = _classify(client, agent_config=AGENCIA).json()
    s = _suggest(client, agent_config=AGENCIA).json()
    (cls_system, _), (sug_system, sug_user) = llm.calls
    # Legacy: o texto do prompt é o mesmo de antes; a config da org não entra.
    assert cls_system == classifier.SYSTEM
    assert sug_system == f"{responder.SYSTEM}\n\n{render_policies(load_set('1'))}"
    assert "Pixel Norte" not in sug_system + sug_user and "CATÁLOGO AUTORIZADO" in sug_user
    cm, sm = c["prompt_meta"], s["prompt_meta"]
    assert cm["prompt_template_version"].startswith("classifier-legacy@") and cm["run_id"] == c["run_id"]
    assert sm["prompt_template_version"].startswith("responder-legacy@") and sm["run_id"] == s["run_id"]
    assert cm["model"] == sm["model"] == "qwen3:8b"
    assert (
        cm.get("org_config_version") is None and sm.get("org_config_version") is None
    )  # não usada no prompt
    assert sm["policies_version"] == "politicas-agente@3" and sm["playbook_version"] == "1"
    # Conhecimento recuperado: ids/versões, inclusive o citado; nunca o texto.
    assert sm["knowledge"] and {x["document_id"] for x in s["citations"]} <= {
        k["document_id"] for k in sm["knowledge"]
    }
    assert all(set(k) == {"document_id", "document_version", "chunk_id"} for k in sm["knowledge"])


def test_universal_uses_template_with_org_context(universal: TestClient, llm: FakeLLM) -> None:
    llm.classify_out = [cls_out("QUESTION_SERVICE")]
    llm.draft_out = [draft_out("Fazemos sim. Qual é o tipo de padaria?")]
    c = _classify(universal, agent_config=AGENCIA).json()
    s = _suggest(universal, agent_config=AGENCIA, commercial_terms=TERMS).json()
    (cls_system, cls_user), (sug_system, sug_user) = llm.calls
    assert cls_system == classifier.SYSTEM_UNIVERSAL and "vende sites" not in cls_system
    assert "DADOS DA EMPRESA" in cls_user and "Pixel Norte" in cls_user
    assert sug_system.startswith("## IDENTIDADE") and "Pixel Norte" in sug_system
    assert (
        "R$ 1.500,00" in sug_system and "pagamento à vista" in sug_system
    )  # catálogo e condições no CONTEXTO
    assert (
        "CATÁLOGO AUTORIZADO" not in sug_user and "POLÍTICAS OBRIGATÓRIAS (politicas-agente v3)" in sug_system
    )
    assert s["prompt_meta"]["prompt_template_version"] == "universal@1"
    assert s["prompt_meta"]["org_config_version"] == c["prompt_meta"]["org_config_version"] == 3
    assert c["prompt_meta"]["prompt_template_version"].startswith("classifier-universal@")


def test_universal_without_config_still_has_rules(universal: TestClient, llm: FakeLLM) -> None:
    llm.draft_out = [draft_out("Fazemos sim. Qual é o tipo de padaria?")]
    s = _suggest(universal).json()
    system = llm.calls[0][0]
    assert "empresa sem cadastro" in system and "POLÍTICAS OBRIGATÓRIAS" in system
    assert s["prompt_meta"].get("org_config_version") is None


@pytest.mark.parametrize("mode", ["client", "universal"])
def test_config_of_another_org_is_rejected(mode: str, request: pytest.FixtureRequest, llm: FakeLLM) -> None:
    client: TestClient = request.getfixturevalue(mode)
    other = {**AGENCIA, "organization_id": ORG_B}
    for r in (_classify(client, agent_config=other), _suggest(client, agent_config=other)):
        assert r.status_code == 422 and r.json()["code"] == "AGENT_CONFIG_ORG_MISMATCH"
    assert llm.calls == []


def test_fixed_text_is_stamped_without_model(client: TestClient, llm: FakeLLM) -> None:
    r = _suggest(client, _classification("OPT_OUT", opt_out=True)).json()
    meta = r["prompt_meta"]
    assert meta["prompt_template_version"].startswith("fixed-stop@") and meta["model"] == "none"
    assert meta["knowledge"] == [] and llm.calls == []


def test_simulation_forwards_config_and_terms(universal: TestClient, llm: FakeLLM) -> None:
    llm.classify_out = [cls_out("QUESTION_PRICE")]
    llm.draft_out = [draft_out("O site institucional sai por R$ 1.500,00. É para apresentar o negócio?")]
    body = {
        "organization_id": ORG_A,
        "catalog": CATALOG,
        "commercial_terms": TERMS,
        "agent_config": AGENCIA,
        "scenarios": [
            {
                "scenario_id": str(uuid.uuid4()),
                "turns": [message("Quanto custa?")],
                "expected_action": "RESPOND",
            }
        ],
    }
    r = universal.post("/v1/simulations/run", headers=AUTH, json=body)
    assert r.status_code == 200
    result = r.json()["results"][0]
    assert result["suggestion"]["prompt_meta"]["org_config_version"] == 3
    assert "Pixel Norte" in llm.calls[-1][0] and "pagamento à vista" in llm.calls[-1][0]
    bad = universal.post(
        "/v1/simulations/run",
        headers=AUTH,
        json={**body, "agent_config": {**AGENCIA, "organization_id": ORG_B}},
    )
    assert bad.status_code == 422
