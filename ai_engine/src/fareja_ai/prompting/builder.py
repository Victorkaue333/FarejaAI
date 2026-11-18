"""Montagem do prompt de sistema universal (4 seções) e carimbo de versão por execução.

Função pura: sem estado, sem cache por organização, sem banco. Tudo que vem da organização entra em
CONTEXTO como uma linha JSON por campo, com rótulo do código e valor saneado (`sanitize_untrusted`:
uma linha, sem marcador de papel, sem `##`, sem `<`/`>`). Não há como um valor abrir seção, forjar
rótulo ou virar regra; as tags/títulos são organização de leitura, não o controle de segurança.
REGRAS = texto fixo do template + políticas globais carregadas pelo runtime de arquivo versionado.
"""

import hashlib
import json
import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from typing import Protocol
from uuid import UUID

import yaml

from fareja_ai.errors import AIEngineError
from fareja_ai.playbooks import Playbook, load_set, policies, render_policies
from fareja_ai.prompting.org_config import OrganizationAgentConfig, ReplyLength, Tone, free_text
from fareja_ai.schemas import CatalogItem, CommercialTerms, KnowledgeRef, PromptRunMeta
from fareja_ai.services.safe_context import sanitize_untrusted

_DIR = Path(__file__).parent
LATEST_TEMPLATE = 1
SECTIONS = ("IDENTIDADE", "CONTEXTO", "COMPORTAMENTO", "REGRAS")
SLOTS = frozenset(
    {"dados_empresa", "catalogo", "tom", "tamanho", "tarefa", "politicas_versao", "politicas_globais"}
)
_SLOT = re.compile(r"\{\{(\w+)\}\}")
_HEADER = re.compile(r"^## (\w+)$", re.M)
# ~3,5 mil tokens (pt-BR ≈ 3,5 caracteres/token): sobra num_ctx=8192 para histórico, fontes e saída.
MAX_SYSTEM_CHARS = 12_000

_TONE = {
    Tone.FORMAL: "formal e respeitoso, sem gírias.",
    Tone.CORDIAL: "cordial e próximo, sem exageros.",
    Tone.DIRECT: "direto e objetivo, sem rodeios.",
    Tone.CASUAL: "descontraído, sem gírias ofensivas nem intimidade forçada.",
}
_LENGTH = {ReplyLength.SHORT: "até 3 frases.", ReplyLength.MEDIUM: "até 5 frases."}
_NO_PROFILE = (
    '{"campo": "aviso", "valor": "empresa sem cadastro: não ofereça serviço; diga que a equipe confirma"}'
)


@dataclass(frozen=True)
class Template:
    id: str
    version: int
    body: str
    sha256: str  # do arquivo inteiro: editar sem subir a versão quebra o teste de pin

    @property
    def ref(self) -> str:
        return f"{self.id}@{self.version}"


@cache
def load_template(version: int = LATEST_TEMPLATE) -> Template:
    # Normaliza fim de linha: o hash não pode mudar com o checkout (CRLF no Windows).
    text = (_DIR / f"universal-v{version}.md").read_bytes().decode("utf-8").replace("\r\n", "\n")
    _, front, body = text.split("---\n", 2)
    meta = yaml.safe_load(front)
    if meta.get("version") != version:
        raise ValueError(f"template v{version}: versão do cabeçalho difere do arquivo")
    if tuple(_HEADER.findall(body)) != SECTIONS:
        raise ValueError(f"template v{version}: seções devem ser exatamente {SECTIONS}, nessa ordem")
    slots = _SLOT.findall(body)
    if set(slots) != SLOTS or len(slots) != len(SLOTS):
        raise ValueError(f"template v{version}: slots {sorted(slots)} != {sorted(SLOTS)}")
    return Template(str(meta["id"]), version, body.strip("\n"), hashlib.sha256(text.encode()).hexdigest())


@dataclass(frozen=True)
class GlobalPolicies:
    """Políticas globais (fonte confiável: arquivo versionado do engine, nunca RAG nem requisição)."""

    version: str
    text: str


def policies_of(books: tuple[Playbook, ...]) -> GlobalPolicies:
    """Mesma fonte e mesmo texto do runtime (`render_policies`): `agent_policies` do conjunto versionado."""
    return GlobalPolicies(",".join(f"{b.id}@{b.version}" for b in policies(books)), render_policies(books))


@cache
def policies_from_playbooks(playbook_version: str) -> GlobalPolicies:
    return policies_of(load_set(playbook_version))


def check_config_org(organization_id: UUID, config: OrganizationAgentConfig | None) -> None:
    """Falha fechada: nunca usar a config de uma organização na requisição de outra."""
    if config is not None and config.organization_id != organization_id:
        raise AIEngineError(422, "AGENT_CONFIG_ORG_MISMATCH", "Configuração de outra organização")


def _line(field: str, value: str) -> str:
    return json.dumps({"campo": field, "valor": sanitize_untrusted(value)}, ensure_ascii=False)


def company_lines(config: OrganizationAgentConfig | None) -> str:
    """Dados da empresa como linhas JSON (rótulo do código, valor saneado). Usado também pelo classificador."""
    return "\n".join(_line(f, v) for f, v in free_text(config)) if config else _NO_PROFILE


def catalog_lines(catalog: Sequence[CatalogItem], terms: CommercialTerms | None) -> str:
    items = [
        json.dumps(
            {
                "servico": sanitize_untrusted(f"{i.service_id} | {i.name}"),
                "preco": sanitize_untrusted(i.price_text) if i.price_text else "a confirmar com a equipe",
                **({"prazo": sanitize_untrusted(i.lead_time_text)} if i.lead_time_text else {}),
            },
            ensure_ascii=False,
        )
        for i in catalog
    ]
    if terms and terms.discount_policy:
        p = terms.discount_policy
        items.append(_line("desconto_autorizado", f"até {p.max_percent:g}%, só com: {p.condition}"))
    items += [_line("gratuito_autorizado", f.description) for f in (terms.free_offers if terms else [])]
    return "\n".join(items) or '{"aviso": "catálogo vazio: não cite preço, prazo, desconto nem gratuidade"}'


@dataclass(frozen=True)
class BuiltPrompt:
    system: str
    sections: dict[str, str]
    template_ref: str
    template_sha256: str
    policies_version: str | None
    org_config_version: int | None
    prompt_sha256: str


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def stamp(
    name: str,
    template_text: str,
    system: str,
    policies_version: str | None = None,
    org_config_version: int | None = None,
) -> BuiltPrompt:
    """Carimbo de um prompt que não vem do template universal (legado, classificador, texto fixo)."""
    sha = _sha(template_text)
    return BuiltPrompt(
        system, {}, f"{name}@{sha[:12]}", sha, policies_version, org_config_version, _sha(system)
    )


def build_system_prompt(
    *,
    organization_id: UUID,
    config: OrganizationAgentConfig | None,
    catalog: Sequence[CatalogItem],
    policies: GlobalPolicies,
    task: str,
    commercial_terms: CommercialTerms | None = None,
    template_version: int = LATEST_TEMPLATE,
) -> BuiltPrompt:
    """`organization_id` vem da requisição autenticada (backend/sessão); a config tem de ser dessa org.

    `catalog`/`commercial_terms`: o que o backend já manda do catálogo v2 (`aiCatalogOf`/`aiCommercialTermsOf`).
    `task`: instrução de tarefa/formato, constante do runtime (responder), nunca de dado.
    """
    check_config_org(organization_id, config)
    t = load_template(template_version)
    agent = config.agent if config else None
    values = {
        "dados_empresa": company_lines(config),
        "catalogo": catalog_lines(catalog, commercial_terms),
        "tom": _TONE[agent.tone if agent else Tone.CORDIAL],
        "tamanho": _LENGTH[agent.reply_length if agent else ReplyLength.SHORT],
        "tarefa": task.strip(),
        "politicas_versao": policies.version,
        "politicas_globais": policies.text.strip(),
    }
    system = _SLOT.sub(lambda m: values[m.group(1)], t.body)  # uma passada: valor nunca é reexpandido
    if len(system) > MAX_SYSTEM_CHARS:
        # Falha fechada: acima do num_ctx o Ollama corta parte do prompt em silêncio (pode levar as regras).
        raise AIEngineError(422, "PROMPT_TOO_LARGE", "Configuração ou catálogo grandes demais para o prompt")
    parts = _HEADER.split(system)[1:]
    sections = {parts[i]: parts[i + 1].strip("\n") for i in range(0, len(parts), 2)}
    if tuple(sections) != SECTIONS:
        raise AIEngineError(422, "PROMPT_INVALID", "Prompt montado fora do formato")  # tarefa forjou seção
    return BuiltPrompt(
        system=system,
        sections=sections,
        template_ref=t.ref,
        template_sha256=t.sha256,
        policies_version=policies.version,
        org_config_version=config.config_version if config else None,
        prompt_sha256=_sha(system),
    )


# ---- Carimbo por execução (só metadados; nunca o texto do prompt, da mensagem ou das fontes) ----


class _KnowledgeHit(Protocol):
    @property
    def document_id(self) -> str: ...
    @property
    def document_version(self) -> int: ...
    @property
    def chunk_id(self) -> str: ...


def run_meta(
    built: BuiltPrompt,
    run_id: UUID,
    model: str,
    retrieved: Iterable[_KnowledgeHit] = (),
    playbook_version: str | None = None,
) -> PromptRunMeta:
    return PromptRunMeta(
        run_id=run_id,
        model=model,
        prompt_template_version=built.template_ref,
        template_sha256=built.template_sha256,
        policies_version=built.policies_version,
        org_config_version=built.org_config_version,
        prompt_sha256=built.prompt_sha256,
        playbook_version=playbook_version,
        knowledge=[
            KnowledgeRef(document_id=h.document_id, document_version=h.document_version, chunk_id=h.chunk_id)
            for h in retrieved
        ],
    )
