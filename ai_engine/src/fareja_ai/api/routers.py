"""Rotas do contrato openapi.ai-engine.v1.yaml. Rotas `def` (threadpool): chamada longa ao Ollama não trava /health."""

import time
from typing import Annotated

from fastapi import APIRouter, Depends

from fareja_ai.adapters.ollama import OllamaUnavailable, has_model
from fareja_ai.api.deps import Engine, engine, require_token
from fareja_ai.schemas import (
    AIClassification,
    ClassifyRequest,
    Health,
    IndexRequest,
    IndexResponse,
    OutreachDraft,
    OutreachRequest,
    ProviderCheck,
    SearchHit,
    SearchRequest,
    SimulationRequest,
    SimulationResult,
    SuggestedReply,
    SuggestRequest,
)
from fareja_ai.services import classifier, outreach, rag, responder, simulator

Eng = Annotated[Engine, Depends(engine)]

public = APIRouter()
v1 = APIRouter(prefix="/v1", dependencies=[Depends(require_token)])


def _check(e: Engine) -> ProviderCheck:
    start = time.perf_counter()
    try:
        models = e.llm.list_models()
    except OllamaUnavailable:
        return ProviderCheck(
            reachable=False,
            model_available=False,
            model=e.settings.ollama_model,
            models=[],
            prompt_template=e.settings.prompt_template,
        )
    return ProviderCheck(
        reachable=True,
        model_available=has_model(models, e.settings.ollama_model),
        model=e.settings.ollama_model,
        embed_model_available=has_model(models, e.settings.ollama_embed_model),
        models=models,
        latency_ms=int((time.perf_counter() - start) * 1000),
        prompt_template=e.settings.prompt_template,
    )


@public.get("/health", response_model=Health)
def health(e: Eng) -> Health:
    p = _check(e)
    ok = p.reachable and p.model_available and bool(p.embed_model_available) and e.index.state != "error"
    return Health(
        status="ok" if ok else "degraded",
        ollama="reachable" if p.reachable else "unreachable",
        index=e.index.state,
    )


@v1.post("/providers/check", response_model=ProviderCheck, response_model_exclude_none=True)
def providers_check(e: Eng) -> ProviderCheck:
    return _check(e)


@v1.post("/classify", response_model=AIClassification, response_model_exclude_none=True)
def classify(req: ClassifyRequest, e: Eng) -> AIClassification:
    s = e.settings
    return classifier.classify(req, e.llm, s.ollama_model, s.low_confidence_threshold, s.prompt_template)


@v1.post("/suggest-reply", response_model=SuggestedReply, response_model_exclude_none=True)
def suggest_reply(req: SuggestRequest, e: Eng) -> SuggestedReply:
    s = e.settings
    return responder.suggest(
        req, e.llm, e.index, s.low_confidence_threshold, s.ollama_model, s.prompt_template
    )


@v1.post("/outreach-draft", response_model=OutreachDraft, response_model_exclude_none=True)
def outreach_draft(req: OutreachRequest, e: Eng) -> OutreachDraft:
    return outreach.draft(req, e.llm, e.settings.ollama_model)


@v1.post("/knowledge/index", status_code=202, response_model=IndexResponse)
def knowledge_index(req: IndexRequest, e: Eng) -> IndexResponse:
    n = rag.index_documents(e.index, str(req.organization_id), req.documents)
    return IndexResponse(indexed=n, index_version=e.index.version)


@v1.post("/knowledge/search", response_model=list[SearchHit])
def knowledge_search(req: SearchRequest, e: Eng) -> list[SearchHit]:
    hits = rag.search_org(e.index, str(req.organization_id), req.query, req.limit)
    return [SearchHit(**{k: getattr(h, k) for k in SearchHit.model_fields}) for h in hits]


@v1.post("/simulations/run", response_model=SimulationResult, response_model_exclude_none=True)
def simulations_run(req: SimulationRequest, e: Eng) -> SimulationResult:
    s = e.settings
    return simulator.run(req, e.llm, e.index, s.ollama_model, s.low_confidence_threshold, s.prompt_template)
