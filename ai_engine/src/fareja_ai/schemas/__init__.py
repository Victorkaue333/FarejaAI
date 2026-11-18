"""Modelos Pydantic espelhando docs/contracts (schemas/*.json e openapi.ai-engine.v1.yaml).

tests/unit/test_contract_schemas.py valida as saídas contra os JSON Schemas e compara os enums.
"""

from datetime import datetime
from enum import StrEnum
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

Score = Annotated[float, Field(ge=0, le=1)]


class Intent(StrEnum):
    GREETING = "GREETING"
    QUESTION_SERVICE = "QUESTION_SERVICE"
    QUESTION_PRICE = "QUESTION_PRICE"
    INTEREST = "INTEREST"
    OBJECTION = "OBJECTION"
    REQUEST_HUMAN = "REQUEST_HUMAN"
    PURCHASE_INTENT = "PURCHASE_INTENT"
    OPT_OUT = "OPT_OUT"
    NOT_INTERESTED = "NOT_INTERESTED"
    OUT_OF_SCOPE = "OUT_OF_SCOPE"
    UNKNOWN = "UNKNOWN"


class ObjectionType(StrEnum):
    PRICE = "PRICE"
    NO_BUDGET = "NO_BUDGET"
    TIMING = "TIMING"
    TRUST = "TRUST"
    ALREADY_HAS_SITE = "ALREADY_HAS_SITE"
    ALREADY_HAS_SOCIAL = "ALREADY_HAS_SOCIAL"
    ALREADY_HAS_PROVIDER = "ALREADY_HAS_PROVIDER"
    NO_NEED = "NO_NEED"
    DECISION_MAKER = "DECISION_MAKER"
    OTHER = "OTHER"


class AgentAction(StrEnum):
    RESPOND = "RESPOND"
    WAIT = "WAIT"
    HANDOFF = "HANDOFF"
    STOP = "STOP"


class LeadStatus(StrEnum):
    NEW = "NEW"
    RESEARCHED = "RESEARCHED"
    QUALIFIED = "QUALIFIED"
    CONTACT_ALLOWED = "CONTACT_ALLOWED"
    CONTACTED = "CONTACTED"
    REPLIED = "REPLIED"
    INTERESTED = "INTERESTED"
    PROPOSAL = "PROPOSAL"
    WON = "WON"
    LOST = "LOST"
    OPTED_OUT = "OPTED_OUT"


class GuardrailFlag(StrEnum):
    PRICE_NOT_IN_CATALOG = "PRICE_NOT_IN_CATALOG"
    DEADLINE_PROMISE = "DEADLINE_PROMISE"
    UNSUPPORTED_CLAIM = "UNSUPPORTED_CLAIM"
    PERSONAL_DATA = "PERSONAL_DATA"
    OFF_TOPIC = "OFF_TOPIC"
    LOW_CONFIDENCE = "LOW_CONFIDENCE"


class Collection(StrEnum):
    SALES_METHODOLOGY = "sales_methodology"
    PROSPECTING_DIAGNOSIS = "prospecting_diagnosis"
    OBJECTION_HANDLING = "objection_handling"
    NICHE_ARGUMENTS = "niche_arguments"
    BUYING_SIGNALS = "buying_signals"
    AGENT_POLICIES = "agent_policies"
    BUSINESS_KNOWLEDGE = "business_knowledge"
    SALES_PLAYBOOKS = "sales_playbooks"


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


# ---- AIClassification ----


class Objection(Strict):
    type: ObjectionType
    confidence: Score
    evidence: str | None = Field(default=None, max_length=280)


class Signals(Strict):
    requests_human: bool
    opt_out: bool
    purchase_intent: bool


class AIClassification(Strict):
    schema_version: Literal["1"] = "1"
    run_id: UUID
    model: str
    intent: Intent
    intent_confidence: Score
    objections: list[Objection]
    signals: Signals
    suggested_stage: LeadStatus | None = None
    recommended_action: AgentAction | None = None
    rationale: str | None = Field(default=None, max_length=500)
    language: str
    latency_ms: int | None = Field(default=None, ge=0)


# ---- SuggestedReply ----


class Citation(Strict):
    document_id: UUID
    document_version: int = Field(ge=1)
    chunk_id: str
    score: float


class SuggestedReply(Strict):
    schema_version: Literal["1"] = "1"
    run_id: UUID
    text: str = Field(max_length=2000)
    recommended_action: AgentAction
    rationale: str | None = Field(default=None, max_length=500)
    confidence: Score
    citations: list[Citation]
    guardrail_flags: list[GuardrailFlag]
    requires_human_review: bool


# ---- Requests (openapi.ai-engine.v1.yaml) ----


class Message(BaseModel):
    role: Literal["contact", "agent", "human"]
    text: str = Field(max_length=4000)
    sent_at: datetime | None = None


class CommercialContext(BaseModel):
    lead_status: LeadStatus | None = None
    niche: str | None = Field(default=None, max_length=80)  # prioriza niche_arguments na recuperação
    conversation_summary: str | None = Field(default=None, max_length=1500)
    known_objections: list[str] = Field(default_factory=list, max_length=10)


class ClassifyRequest(BaseModel):
    organization_id: UUID
    conversation_id: UUID
    message: Message
    history: list[Message] = Field(default_factory=list, max_length=20)
    context: CommercialContext | None = None


class CatalogItem(BaseModel):
    service_id: str
    name: str
    price_text: str | None = None


class SuggestRequest(BaseModel):
    organization_id: UUID
    conversation_id: UUID
    classification: AIClassification
    history: list[Message] = Field(max_length=20)
    playbook_version: str
    context: CommercialContext | None = None
    catalog: list[CatalogItem] = Field(default_factory=list)


class IndexDocument(BaseModel):
    document_id: UUID
    version: int = Field(ge=1)
    kind: Literal["playbook", "faq", "service", "policy"]
    collection: Collection | None = None
    text: str


class IndexRequest(BaseModel):
    organization_id: UUID
    documents: list[IndexDocument]


class IndexResponse(BaseModel):
    indexed: int
    index_version: str


class SearchRequest(BaseModel):
    organization_id: UUID
    query: str = Field(max_length=500)
    limit: int = Field(default=5, ge=1, le=20)


class SearchHit(BaseModel):
    document_id: UUID
    document_version: int
    chunk_id: str
    text: str
    score: float


class Scenario(BaseModel):
    scenario_id: UUID
    turns: list[Message]
    expected_intent: str | None = None
    expected_action: AgentAction


class SimulationRequest(BaseModel):
    organization_id: UUID
    playbook_version: str | None = None  # ausente = versão mais recente
    catalog: list[CatalogItem] = Field(default_factory=list)  # ausente = vazio (preço vira flag)
    scenarios: list[Scenario]


class ScenarioResult(BaseModel):
    scenario_id: UUID
    passed: bool
    classification: AIClassification | None = None
    suggestion: SuggestedReply | None = None
    failures: list[str] = Field(default_factory=list)


class SimulationResult(BaseModel):
    results: list[ScenarioResult]


class Health(BaseModel):
    status: Literal["ok", "degraded"]
    ollama: Literal["reachable", "unreachable"]
    index: Literal["loaded", "empty", "error"]


class ProviderCheck(BaseModel):
    reachable: bool
    model_available: bool
    model: str | None = None
    embed_model_available: bool | None = None
    models: list[str]
    latency_ms: int | None = None
