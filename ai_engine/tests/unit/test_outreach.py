"""POST /v1/outreach-draft (FR-CAMP-002): rascunho da primeira mensagem, primeira pessoa, sempre para revisão."""

from fastapi.testclient import TestClient

from tests.conftest import AUTH, ORG_A, FakeLLM, draft_out

BODY = {
    "organization_id": ORG_A,
    "lead": {"company_name": "Padaria Sol", "niche": "Padarias", "city": "Campinas", "gaps": ["NO_WEBSITE"]},
    "sender": {"name": "Victor", "company": "Kaue Sites"},
    "catalog": [{"service_id": "site", "name": "Site institucional"}],
    "variation": 1,
}


def test_requires_token(client: TestClient) -> None:
    assert client.post("/v1/outreach-draft", json=BODY).status_code == 401


def test_draft_first_person_with_opt_out_and_review(client: TestClient, llm: FakeLLM) -> None:
    llm.draft_out = [
        draft_out("Oi! Aqui é Victor, da Kaue Sites. Vi que a Padaria Sol ainda não tem site. Faz sentido?")
    ]
    r = client.post("/v1/outreach-draft", json=BODY, headers=AUTH)
    assert r.status_code == 200
    out = r.json()
    assert out["text"].startswith("Oi! Aqui é Victor")
    assert out["text"].endswith("é só avisar.")  # frase de saída acrescentada
    assert out["requires_human_review"] is True
    assert out["guardrail_flags"] == []
    assert out["prompt_meta"]["prompt_template_version"].startswith("outreach@")
    system, user = llm.calls[-1]
    assert "PRIMEIRA PESSOA" in system and "nunca afirme nem negue ser uma pessoa" in system
    assert "não tem site" in user and "nome: Victor" in user and "VARIAÇÃO 1" in user


def test_invented_price_deadline_or_link_is_flagged(client: TestClient, llm: FakeLLM) -> None:
    llm.draft_out = [
        draft_out(
            "Sou Victor. Faço seu site por R$ 500 e entrego em 3 dias. Veja www.exemplo.com.br. Se não quiser, é só avisar."
        )
    ]
    out = client.post("/v1/outreach-draft", json=BODY, headers=AUTH).json()
    assert {"PRICE_NOT_IN_CATALOG", "DEADLINE_PROMISE", "UNSUPPORTED_CLAIM"} <= set(out["guardrail_flags"])


def test_ollama_down_is_503(client: TestClient, llm: FakeLLM) -> None:
    llm.down = True
    r = client.post("/v1/outreach-draft", json=BODY, headers=AUTH)
    assert r.status_code == 503
    assert r.json()["code"] == "AI_UNAVAILABLE"


def test_config_of_other_org_is_refused(client: TestClient, llm: FakeLLM) -> None:
    llm.draft_out = [draft_out("x")]
    bad = {**BODY, "agent_config": {"organization_id": "22222222-2222-4222-8222-222222222222"}}
    assert client.post("/v1/outreach-draft", json=bad, headers=AUTH).status_code == 422
