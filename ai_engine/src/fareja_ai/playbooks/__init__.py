"""Playbooks comerciais versionados (playbooks/v<N>/*.yaml), validados com Pydantic.

Conteúdo original escrito para o Fareja.AI. Preço nunca vem daqui: só do `catalog` da requisição.
Os de coleção `agent_policies` são as POLÍTICAS OBRIGATÓRIAS: o runtime as lê deste arquivo versionado
e as põe no prompt do sistema em toda chamada (`render_policies`); não passam pelo índice txtai.
"""

import uuid
from functools import cache
from pathlib import Path

import yaml
from pydantic import BaseModel, ConfigDict, Field

from fareja_ai.schemas import Collection, Intent, LeadStatus, ObjectionType

_DIR = Path(__file__).parent
_NS = uuid.UUID("6f1c1c8e-6a51-4f43-9a8e-2f6c0b7b1a11")  # namespace fixo dos ids de playbook
LATEST = "1"


class Example(BaseModel):
    model_config = ConfigDict(extra="forbid")
    contato: str
    resposta: str


class Triggers(BaseModel):
    model_config = ConfigDict(extra="forbid")
    intents: list[Intent] = Field(default_factory=list)
    objections: list[ObjectionType] = Field(default_factory=list)
    stages: list[LeadStatus] = Field(default_factory=list)


class Playbook(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(pattern=r"^[a-z0-9-]+$")
    version: int = Field(ge=1)
    collection: Collection
    context: str
    triggers: Triggers
    objectives: list[str] = Field(min_length=1)
    examples: list[Example] = Field(min_length=1)
    restrictions: list[str] = Field(min_length=1)
    evaluation: list[str] = Field(min_length=1)

    @property
    def document_id(self) -> str:
        return str(uuid.uuid5(_NS, self.id))

    def render(self) -> str:
        ex = "\n".join(f'- Contato: "{e.contato}"\n  Resposta: "{e.resposta}"' for e in self.examples)
        return "\n\n".join(
            [
                f"Playbook {self.id} (v{self.version}, {self.collection.value})\nContexto: {self.context.strip()}",
                "Objetivos:\n" + "\n".join(f"- {o}" for o in self.objectives),
                "Exemplos:\n" + ex,
                "Restrições:\n" + "\n".join(f"- {r}" for r in self.restrictions),
            ]
        )

    def matches(self, intent: Intent, objections: set[ObjectionType], stage: LeadStatus | None) -> bool:
        if self.collection is Collection.AGENT_POLICIES:
            return True
        if self.triggers.stages and stage is not None and stage not in self.triggers.stages:
            return False
        return intent in self.triggers.intents or bool(objections & set(self.triggers.objections))


@cache
def load_set(version: str) -> tuple[Playbook, ...]:
    """Carrega e valida o conjunto. KeyError se a versão não existir."""
    folder = _DIR / f"v{version.removeprefix('v')}"
    if not folder.is_dir():
        raise KeyError(version)
    books = [
        Playbook.model_validate(yaml.safe_load(f.read_text("utf-8"))) for f in sorted(folder.glob("*.yaml"))
    ]
    ids = [b.id for b in books]
    if len(ids) != len(set(ids)):
        raise ValueError(f"ids de playbook duplicados em {folder.name}")
    if not policies(tuple(books)):
        raise ValueError(f"conjunto {folder.name} sem políticas obrigatórias (agent_policies)")
    return tuple(books)


def policies(books: tuple[Playbook, ...]) -> tuple[Playbook, ...]:
    return tuple(b for b in books if b.collection is Collection.AGENT_POLICIES)


def render_policies(books: tuple[Playbook, ...]) -> str:
    """Texto confiável (arquivo do repositório) para o prompt do sistema; nunca vem do RAG."""
    return "\n\n".join(
        f"POLÍTICAS OBRIGATÓRIAS ({b.id} v{b.version}):\n"
        + "\n".join(f"- {r}" for r in [*b.restrictions, *b.objectives])
        for b in policies(books)
    )
