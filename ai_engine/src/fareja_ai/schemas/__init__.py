"""Modelos Pydantic espelhando docs/contracts (schemas/*.json e openapi.ai-engine.v1.yaml).

tests/unit/test_contract_schemas.py valida as saídas contra os JSON Schemas e compara os enums.
"""

from datetime import datetime
from enum import StrEnum
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from fareja_ai.prompting.org_config import OrganizationAgentConfig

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
    DISCOUNT_OR_PROMO = "DISCOUNT_OR_PROMO"


class CustomerTopic(StrEnum):
    """Assunto de mensagem de cliente (pós-venda, Fase 1.4). Só com `context.customer`."""

    SUPPORT = "SUPPORT"
    PROJECT_CHANGE = "PROJECT_CHANGE"
    NEW_SERVICE = "NEW_SERVICE"
    GENERAL = "GENERAL"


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


# ---- Carimbo de versão por execução (só metadados; vai para ai.ai_runs.prompt_meta) ----


class KnowledgeRef(Strict):
    document_id: str
    document_version: int = Field(ge=1)
    chunk_id: str


class PromptRunMeta(Strict):
    run_id: UUID
    model: str
    prompt_template_version: str  # "universal@1", "responder-legacy@<sha12>", "classifier-…", "fixed-…"
    template_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    policies_version: str | None = None  # ids@versões das agent_policies usadas
    org_config_version: int | None = Field(default=None, ge=1)  # config da org usada no prompt
    prompt_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    playbook_version: str | None = None
    knowledge: list[KnowledgeRef]  # tudo que foi recuperado e entrou no prompt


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
    customer_topic: CustomerTopic | None = None
    prompt_meta: PromptRunMeta | None = None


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
    prompt_meta: PromptRunMeta | None = None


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
    customer: bool = False  # cliente (pós-venda): nunca rascunho comercial


class ClassifyRequest(BaseModel):
    organization_id: UUID
    conversation_id: UUID
    message: Message
    history: list[Message] = Field(default_factory=list, max_length=20)
    context: CommercialContext | None = None
    agent_config: OrganizationAgentConfig | None = (
        None  # versão ativa da org (backend); ausente = sem cadastro
    )


class CatalogItem(BaseModel):
    service_id: str
    name: str
    price_text: str | None = None
    lead_time_text: str | None = Field(default=None, max_length=120)  # único lugar de onde sai prazo


class DiscountPolicy(Strict):
    max_percent: float = Field(gt=0, le=100)
    condition: str = Field(min_length=3, max_length=200)


class FreeOffer(Strict):
    description: str = Field(min_length=3, max_length=120)


class CommercialTerms(Strict):
    """Condições autorizadas pelo dono (app_settings.service_catalog v2). Ausente = nenhuma."""

    discount_policy: DiscountPolicy | None = None
    free_offers: list[FreeOffer] = Field(default_factory=list, max_length=20)


class SuggestRequest(BaseModel):
    organization_id: UUID
    conversation_id: UUID
    classification: AIClassification
    history: list[Message] = Field(max_length=20)
    playbook_version: str
    context: CommercialContext | None = None
    catalog: list[CatalogItem] = Field(default_factory=list)
    commercial_terms: CommercialTerms | None = None
    agent_config: OrganizationAgentConfig | None = None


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
    commercial_terms: CommercialTerms | None = None
    agent_config: OrganizationAgentConfig | None = None  # versão simulada (rascunho, no onboarding)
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
    prompt_template: Literal["legacy", "universal"] | None = None  # PROMPT_TEMPLATE em uso


# --- Primeira mensagem de campanha (FR-CAMP-002): só rascunho, um humano aprova ---


class OutreachGap(StrEnum):
    NO_WEBSITE = "NO_WEBSITE"
    SOCIAL_ONLY = "SOCIAL_ONLY"
    LOW_RATING = "LOW_RATING"
    FEW_REVIEWS = "FEW_REVIEWS"


class OutreachLead(BaseModel):
    company_name: str = Field(min_length=1, max_length=120)
    niche: str | None = Field(default=None, max_length=80)
    city: str | None = Field(default=None, max_length=120)
    gaps: list[OutreachGap] = Field(default_factory=list, max_length=4)
    rating: float | None = Field(default=None, ge=0, le=5)
    review_count: int | None = Field(default=None, ge=0)


class OutreachSender(BaseModel):
    name: str = Field(min_length=1, max_length=60)  # nome do Perfil de quem envia (primeira pessoa)
    company: str | None = Field(default=None, max_length=120)


class OutreachRequest(BaseModel):
    organization_id: UUID
    lead: OutreachLead
    sender: OutreachSender
    catalog: list[CatalogItem] = Field(default_factory=list)
    agent_config: OrganizationAgentConfig | None = None
    variation: int = Field(default=0, ge=0, le=10_000)  # posição no lote: varia abertura/gancho/pergunta


class OutreachDraft(Strict):
    schema_version: Literal["1"] = "1"
    run_id: UUID
    model: str
    text: str = Field(min_length=1, max_length=2000)
    rationale: str | None = Field(default=None, max_length=500)
    guardrail_flags: list[GuardrailFlag]
    requires_human_review: bool
    latency_ms: int | None = Field(default=None, ge=0)
    prompt_meta: PromptRunMeta | None = None
