"""Recuperação contextual: playbooks globais filtrados por intenção/objeção/estágio + conhecimento da organização.

txtai recupera; o modelo raciocina. Playbooks versionados ficam no mesmo índice, sob GLOBAL_ORG.
"""

import logging
from collections.abc import Callable

from fareja_ai.adapters.ollama import ModelUnavailable, OllamaUnavailable
from fareja_ai.adapters.txtai_index import GLOBAL_ORG, Chunk, Hit, KnowledgeIndex, chunk_text
from fareja_ai.errors import AIEngineError, unavailable
from fareja_ai.playbooks import Playbook
from fareja_ai.schemas import AIClassification, Collection, IndexDocument, LeadStatus

log = logging.getLogger("fareja_ai.rag")

ORG_HITS = 4
NICHE_HITS = 1  # o argumento mais próximo do nicho; os demais seguem a busca geral
# Só o sistema escreve nestas coleções (playbooks versionados); organização recebe 422.
RESERVED_COLLECTIONS = frozenset({Collection.AGENT_POLICIES, Collection.SALES_PLAYBOOKS})
_DEFAULT_COLLECTION = {
    "playbook": Collection.SALES_PLAYBOOKS,
    "policy": Collection.BUSINESS_KNOWLEDGE,  # política da org é conhecimento dela, nunca política do agente
    "faq": Collection.BUSINESS_KNOWLEDGE,
    "service": Collection.BUSINESS_KNOWLEDGE,
}


def _guard[T](fn: Callable[[], T]) -> T:
    try:
        return fn()
    except OllamaUnavailable:
        raise unavailable("AI_UNAVAILABLE", "Ollama não respondeu ao gerar embeddings.") from None
    except ModelUnavailable:
        raise unavailable(
            "EMBED_MODEL_UNAVAILABLE", "Modelo de embeddings não está instalado no Ollama."
        ) from None


def _require_index(index: KnowledgeIndex) -> None:
    if index.state == "error":
        raise AIEngineError(
            503, "INDEX_ERROR", "Índice indisponível", "Índice não carregou ou usa outro modelo."
        )


def document_chunks(org: str, doc: IndexDocument) -> list[Chunk]:
    # Sem coleção explícita, deriva do kind; só faq/service caem em business_knowledge (que libera números).
    collection = (doc.collection or _DEFAULT_COLLECTION[doc.kind]).value
    return [
        Chunk(
            org,
            str(doc.document_id),
            doc.version,
            f"{doc.document_id}:{doc.version}:{n}",
            doc.kind,
            collection,
            t,
        )
        for n, t in enumerate(chunk_text(doc.text))
    ]


def index_documents(index: KnowledgeIndex, org: str, docs: list[IndexDocument]) -> int:
    _require_index(index)
    if org == GLOBAL_ORG:
        raise AIEngineError(422, "ORGANIZATION_RESERVED", "organization_id reservado")
    if any(d.collection in RESERVED_COLLECTIONS for d in docs):
        raise AIEngineError(
            422,
            "COLLECTION_RESERVED",
            "Coleção reservada",
            "agent_policies e sales_playbooks são só do sistema.",
        )
    grouped = {(org, str(d.document_id)): document_chunks(org, d) for d in docs}
    _guard(lambda: index.replace_documents(grouped))
    return len(grouped)  # documentos, não chunks


def ensure_playbooks(index: KnowledgeIndex, books: tuple[Playbook, ...]) -> None:
    _require_index(index)
    # Políticas não vão ao índice: o runtime as carrega do arquivo (playbooks.render_policies).
    missing = [
        b
        for b in books
        if b.collection is not Collection.AGENT_POLICIES
        and not index.has_document(GLOBAL_ORG, b.document_id, b.version)
    ]
    if not missing:
        return
    grouped = {
        (GLOBAL_ORG, b.document_id): [
            Chunk(
                GLOBAL_ORG,
                b.document_id,
                b.version,
                f"playbook:{b.id}:{b.version}:{n}",
                "playbook",
                b.collection.value,
                t,
            )
            for n, t in enumerate(chunk_text(b.render()))
        ]
        for b in missing
    }
    _guard(lambda: index.replace_documents(grouped))
    log.info("playbooks indexed", extra={"count": len(missing)})


def search_org(index: KnowledgeIndex, org: str, query: str, limit: int) -> list[Hit]:
    _require_index(index)
    return _guard(lambda: index.search(org, query, limit))


def retrieve(
    index: KnowledgeIndex,
    books: tuple[Playbook, ...],
    org: str,
    classification: AIClassification,
    stage: LeadStatus | None,
    query: str,
    niche: str | None = None,
) -> list[Hit]:
    """Conhecimento da organização (business_knowledge, depois niche_arguments do nicho), depois playbooks.

    Só conhecimento comercial: políticas obrigatórias nunca saem daqui (ficam no prompt do sistema).
    """
    ensure_playbooks(index, books)
    objections = {o.type for o in classification.objections}
    matched = [
        b
        for b in books
        if b.collection is not Collection.AGENT_POLICIES
        and b.matches(classification.intent, objections, stage)
    ]
    # O playbook da intenção (o que o contato pediu), depois os das objeções.
    matched.sort(key=lambda b: classification.intent not in b.triggers.intents)
    chosen = [b.document_id for b in matched]
    org_hits = search_org(index, org, query, ORG_HITS) if query.strip() else []
    targeted: set[str] = set()
    if niche and niche.strip():
        # Reforço (não filtro): busca dirigida ao nicho só em niche_arguments; esses chunks sobem para logo
        # depois de business_knowledge. Filtrar de verdade exige o nicho como metadado do documento indexado.
        _require_index(index)
        # Consulta só pelo nicho: a mensagem dominaria e traria o argumento de outro nicho.
        extra = _guard(lambda: index.search(org, niche, NICHE_HITS, Collection.NICHE_ARGUMENTS.value))
        targeted = {h.chunk_id for h in extra}
        org_hits = [h for h in org_hits if h.chunk_id not in targeted] + extra  # score da busca do nicho

    def rank(h: Hit) -> int:
        if h.collection == Collection.BUSINESS_KNOWLEDGE.value:
            return 0
        return 1 if h.chunk_id in targeted else 2

    org_hits.sort(key=lambda h: (rank(h), -h.score))
    return org_hits + index.playbook_chunks(chosen)
