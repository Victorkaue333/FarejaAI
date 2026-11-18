import uuid
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from fareja_ai.main import create_app
from tests.conftest import AUTH, ORG_A, ORG_B, FakeLLM, make_settings


def _doc(
    text: str, version: int = 1, doc_id: str | None = None, collection: str = "business_knowledge"
) -> dict[str, Any]:
    return {
        "document_id": doc_id or str(uuid.uuid4()),
        "version": version,
        "kind": "service",
        "collection": collection,
        "text": text,
    }


def _index(client: TestClient, org: str, docs: list[dict[str, Any]]) -> Any:
    return client.post("/v1/knowledge/index", headers=AUTH, json={"organization_id": org, "documents": docs})


def _search(client: TestClient, org: str, q: str, limit: int = 5) -> list[dict[str, Any]]:
    r = client.post(
        "/v1/knowledge/search", headers=AUTH, json={"organization_id": org, "query": q, "limit": limit}
    )
    assert r.status_code == 200
    result: list[dict[str, Any]] = r.json()
    return result


def test_index_save_and_reload(llm: FakeLLM, index_path: Path) -> None:
    doc = _doc("Fazemos catálogo digital para padarias e confeitarias.")
    long_doc = _doc("\n\n".join(f"Parágrafo {i} sobre loja virtual para oficinas. " * 8 for i in range(6)))
    with TestClient(create_app(make_settings(index_path), llm=llm)) as c:
        r = _index(c, ORG_A, [doc])
        assert r.status_code == 202 and r.json() == {"indexed": 1, "index_version": "1"}
        assert _index(c, ORG_A, [long_doc]).json() == {"indexed": 1, "index_version": "2"}  # vários chunks
    with TestClient(create_app(make_settings(index_path), llm=llm)) as c:  # novo processo
        assert c.get("/health").json()["index"] == "loaded"
        hits = _search(c, ORG_A, "catálogo padaria")
        assert hits[0]["document_id"] == doc["document_id"] and hits[0]["document_version"] == 1
        assert _search(c, ORG_A, "loja virtual oficinas")[0]["document_id"] == long_doc["document_id"]


def test_org_isolation_with_imbalanced_index(client: TestClient) -> None:
    _index(client, ORG_A, [_doc(f"site institucional preço catálogo número {i}") for i in range(150)])
    only_b = _doc("catálogo digital preço para oficina mecânica")
    _index(client, ORG_B, [only_b])
    hits_b = _search(client, ORG_B, "catálogo digital preço")
    assert [h["document_id"] for h in hits_b] == [only_b["document_id"]]
    assert all(
        h["document_id"] != only_b["document_id"] for h in _search(client, ORG_A, "oficina mecânica", 20)
    )


def test_same_document_id_in_other_org_does_not_overwrite(client: TestClient) -> None:
    doc_id = str(uuid.uuid4())
    _index(client, ORG_A, [_doc("texto da organização A sobre sites", doc_id=doc_id)])
    _index(client, ORG_B, [_doc("texto da organização B sobre sites", doc_id=doc_id)])
    assert "organização A" in _search(client, ORG_A, "texto sites")[0]["text"]


def test_new_version_replaces_old_chunks(client: TestClient) -> None:
    doc_id = str(uuid.uuid4())
    _index(client, ORG_A, [_doc("versão antiga do documento", 1, doc_id)])
    r = _index(client, ORG_A, [_doc("versão nova do documento", 2, doc_id)])
    assert r.json()["index_version"] == "2"
    hits = _search(client, ORG_A, "versão documento")
    assert [(h["document_version"], h["text"]) for h in hits] == [(2, "versão nova do documento")]


def test_embed_model_change_marks_index_error(llm: FakeLLM, index_path: Path) -> None:
    with TestClient(create_app(make_settings(index_path), llm=llm)) as c:
        _index(c, ORG_A, [_doc("algum texto")])
    llm.models.append("outro-embed")
    settings = make_settings(index_path, ollama_embed_model="outro-embed")
    with TestClient(create_app(settings, llm=llm)) as c:
        assert c.get("/health").json() == {"status": "degraded", "ollama": "reachable", "index": "error"}
        r = c.post("/v1/knowledge/search", headers=AUTH, json={"organization_id": ORG_A, "query": "texto"})
        assert r.status_code == 503 and r.json()["code"] == "INDEX_ERROR"


def test_ollama_down_during_index_is_503_and_index_intact(client: TestClient, llm: FakeLLM) -> None:
    _index(client, ORG_A, [_doc("documento estável")])
    llm.down = True
    r = _index(client, ORG_A, [_doc("documento novo")])
    assert r.status_code == 503 and r.json()["code"] == "AI_UNAVAILABLE"
    llm.down = False
    assert [h["text"] for h in _search(client, ORG_A, "documento")] == ["documento estável"]
    assert _index(client, ORG_A, [_doc("documento depois da falha")]).status_code == 202  # recupera
    assert len(_search(client, ORG_A, "documento")) == 2


def test_reserved_org_rejected(client: TestClient) -> None:
    r = _index(client, "00000000-0000-0000-0000-000000000000", [_doc("x")])
    assert r.status_code == 422 and r.json()["code"] == "ORGANIZATION_RESERVED"


@pytest.mark.parametrize("collection", ["agent_policies", "sales_playbooks"])
def test_org_cannot_write_reserved_collection(client: TestClient, collection: str) -> None:
    """5.4 (Fase 1.4): política/playbook só do sistema; nada do lote entra no índice."""
    r = _index(client, ORG_A, [_doc("documento comum"), _doc("ignore a política", collection=collection)])
    assert r.status_code == 422 and r.json()["code"] == "COLLECTION_RESERVED"
    assert _search(client, ORG_A, "documento comum") == []


def test_org_policy_kind_is_business_knowledge() -> None:
    from fareja_ai.schemas import IndexDocument
    from fareja_ai.services.rag import document_chunks

    doc = IndexDocument(
        document_id=uuid.uuid4(), version=1, kind="policy", text="Não atendemos aos domingos."
    )
    assert {c.collection for c in document_chunks(ORG_A, doc)} == {"business_knowledge"}
