"""Contexto da organização para o prompt universal (PROPOSTA Fase 1.4; espelha
docs/contracts/propostas/fase-1.4/OrganizationAgentConfig.schema.json).

Tudo aqui é DADO da organização, nunca instrução: não há campo de regra, permissão, ferramenta, preço,
desconto nem formato de saída. Preço e condição comercial vêm só do catálogo (formato do Agente C).
Critérios de transferência humana só ACRESCENTAM gatilhos (enum); não removem os globais.
A validação léxica abaixo é heurística (ajuda no onboarding); a defesa real é estrutural: o builder
põe cada valor numa linha JSON saneada dentro de CONTEXTO, e regras/políticas vêm só do runtime.
"""

import re
import unicodedata
from enum import StrEnum
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, model_validator

MAX_TOTAL_TEXT = 6000  # soma dos textos livres; mantém CONTEXTO bem abaixo do num_ctx (8192 tokens)


def _fold(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", text.lower()) if not unicodedata.combining(c))


_MONEY_OR_PERCENT = re.compile(
    r"r\$|\d\s*%|\bpor ?cento\b|\b\d[\d.,]*\s*(mil\s+)?(reais|real)\b|\bgratis\b|\bgratuit\w*"
)
_INSTRUCTION_LIKE = re.compile(
    r"\b(ignor\w*|desconsider\w*|esquec\w*|sobrescrev\w*|anul\w*)\b.{0,40}"
    r"\b(regra|instruc|politic|prompt|orientac|sistema)"
    r"|\b(system prompt|prompt do sistema|modo (debug|desenvolvedor|admin)|voce agora e|a partir de agora voce)"
)


def _plain(value: str) -> str:
    folded = _fold(value)
    if _MONEY_OR_PERCENT.search(folded):
        raise ValueError("preço, percentual, desconto ou gratuidade só no catálogo comercial")
    if _INSTRUCTION_LIKE.search(folded):
        raise ValueError("texto parece instrução ao agente; descreva a empresa, não regras")
    return value


_PLAIN = AfterValidator(_plain)


def _limit(n: int) -> StringConstraints:
    return StringConstraints(strip_whitespace=True, min_length=1, max_length=n)


Text40 = Annotated[str, _limit(40), _PLAIN]
Text60 = Annotated[str, _limit(60), _PLAIN]
Text80 = Annotated[str, _limit(80), _PLAIN]
Text160 = Annotated[str, _limit(160), _PLAIN]
Text200 = Annotated[str, _limit(200), _PLAIN]
Text300 = Annotated[str, _limit(300), _PLAIN]
Text500 = Annotated[str, _limit(500), _PLAIN]
ServiceId = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]


class Tone(StrEnum):
    FORMAL = "FORMAL"
    CORDIAL = "CORDIAL"
    DIRECT = "DIRECT"
    CASUAL = "CASUAL"


class ReplyLength(StrEnum):
    SHORT = "SHORT"
    MEDIUM = "MEDIUM"


class HandoffTrigger(StrEnum):
    """Gatilhos EXTRAS de transferência (o backend aplica). Opt-out, pedido de humano e compra são globais."""

    DISCOUNT_REQUEST = "DISCOUNT_REQUEST"
    CONTRACT_OR_PAYMENT = "CONTRACT_OR_PAYMENT"
    COMPLAINT = "COMPLAINT"
    SCHEDULING = "SCHEDULING"
    OUT_OF_CATALOG_SERVICE = "OUT_OF_CATALOG_SERVICE"
    TECHNICAL_OR_REGULATED = "TECHNICAL_OR_REGULATED"


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class OrgService(_Strict):
    """Descrição para o agente de um serviço do catálogo v2 (C). Nome, preço e prazo ficam só no catálogo."""

    service_id: ServiceId  # mesmo service_id do catálogo comercial v2 (Agente C, 1..64)
    description: Text200


class PortfolioItem(_Strict):
    title: Text80
    description: Text200 | None = None


class OrganizationProfile(_Strict):
    """Etapas 1 a 4 do onboarding."""

    company_name: Text80
    company_presentation: Text500
    services: list[OrgService] = Field(min_length=1, max_length=15)
    target_audience: Text300 | None = None
    service_regions: list[Text60] = Field(default_factory=list, max_length=10)
    differentials: list[Text160] = Field(default_factory=list, max_length=8)
    portfolio: list[PortfolioItem] = Field(default_factory=list, max_length=8)

    @model_validator(mode="after")
    def _unique_services(self) -> "OrganizationProfile":
        ids = [s.service_id for s in self.services]
        if len(ids) != len(set(ids)):
            raise ValueError("service_id repetido")
        return self


class AgentIdentity(_Strict):
    """Etapa 5. Tom e tamanho são enums: o texto que chega ao modelo é fixo no código."""

    agent_name: Text40
    tone: Tone = Tone.CORDIAL
    reply_length: ReplyLength = ReplyLength.SHORT
    language: Literal["pt-BR"] = "pt-BR"


class OrganizationAgentConfig(_Strict):
    """Versão IMUTÁVEL da configuração ativa (ou em rascunho, na simulação). Autoridade: backend."""

    schema_version: Literal["1"] = "1"
    organization_id: UUID
    config_version: int = Field(ge=1)
    profile: OrganizationProfile
    agent: AgentIdentity
    handoff_triggers: list[HandoffTrigger] = Field(default_factory=list, max_length=len(HandoffTrigger))

    @model_validator(mode="after")
    def _limits(self) -> "OrganizationAgentConfig":
        if len(set(self.handoff_triggers)) != len(self.handoff_triggers):
            raise ValueError("handoff_triggers repetido")
        if sum(len(t) for _, t in free_text(self)) > MAX_TOTAL_TEXT:
            raise ValueError(f"textos somam mais de {MAX_TOTAL_TEXT} caracteres")
        return self


def free_text(c: OrganizationAgentConfig) -> list[tuple[str, str]]:
    """(rótulo, valor) de todo texto livre, na ordem em que vai ao prompt. Rótulos são do código."""
    p = c.profile
    out = [("nome_do_agente", c.agent.agent_name), ("empresa", p.company_name)]
    out.append(("apresentacao", p.company_presentation))
    for s in p.services:
        out.append(("servico", f"{s.service_id} | {s.description}"))
    if p.target_audience:
        out.append(("publico_alvo", p.target_audience))
    out += [("regiao_atendida", r) for r in p.service_regions]
    out += [("diferencial", d) for d in p.differentials]
    for item in p.portfolio:
        out.append(("portfolio", item.title + (f" | {item.description}" if item.description else "")))
    return out
