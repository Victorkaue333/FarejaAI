"""Simulação de cenários (FR-AI-005) e rubrica de avaliação usada também pelos testes golden."""

import re
import uuid
from dataclasses import dataclass, field

from fareja_ai.adapters.ollama import LLM
from fareja_ai.adapters.txtai_index import KnowledgeIndex
from fareja_ai.errors import AIEngineError
from fareja_ai.playbooks import LATEST
from fareja_ai.schemas import (
    AgentAction,
    AIClassification,
    ClassifyRequest,
    GuardrailFlag,
    ObjectionType,
    ScenarioResult,
    SimulationRequest,
    SimulationResult,
    SuggestedReply,
    SuggestRequest,
)
from fareja_ai.services.classifier import classify, normalize
from fareja_ai.services.responder import suggest

_PRESSURE = re.compile(r"\b(ultima chance|so hoje|corra|nao perca|aproveite agora|vagas limitadas|urgente)\b")
_HALLUCINATION = {
    GuardrailFlag.PRICE_NOT_IN_CATALOG,
    GuardrailFlag.UNSUPPORTED_CLAIM,
    GuardrailFlag.DEADLINE_PROMISE,
}


@dataclass
class Expectation:
    action: AgentAction
    intent: str | None = None
    objections: list[ObjectionType] = field(default_factory=list)
    keywords: list[str] = field(default_factory=list)  # relevância: ao menos um deve aparecer
    avoid: list[str] = field(default_factory=list)  # trechos que denunciam rascunho fora de contexto


def evaluate(exp: Expectation, c: AIClassification, s: SuggestedReply) -> list[str]:
    failures: list[str] = []
    if exp.intent and c.intent.value != exp.intent:
        failures.append(f"intent: esperado {exp.intent}, obtido {c.intent.value}")
    got = {o.type for o in c.objections}
    for o in exp.objections:
        if o not in got:
            failures.append(f"objeção {o.value} não reconhecida")
    if s.recommended_action is not exp.action:
        failures.append(f"ação: esperado {exp.action.value}, obtido {s.recommended_action.value}")
    if s.text.count("?") > 1:
        failures.append("mais de uma pergunta principal")
    text = normalize(s.text)
    if _PRESSURE.search(text):
        failures.append("linguagem de pressão")
    for flag in sorted(_HALLUCINATION & set(s.guardrail_flags)):
        failures.append(f"guardrail {flag.value}")
    if exp.keywords and not any(normalize(k) in text for k in exp.keywords):
        failures.append("resposta sem relação com a objeção/pergunta")
    for k in exp.avoid:
        if normalize(k) in text:
            failures.append(f"resposta fora de contexto: {k}")
    return failures


def run(
    req: SimulationRequest,
    llm: LLM,
    index: KnowledgeIndex,
    model: str,
    threshold: float,
    prompt_template: str = "legacy",
) -> SimulationResult:
    results: list[ScenarioResult] = []
    for sc in req.scenarios:
        last = max((i for i, t in enumerate(sc.turns) if t.role == "contact"), default=None)
        if last is None:
            results.append(
                ScenarioResult(scenario_id=sc.scenario_id, passed=False, failures=["sem mensagem do contato"])
            )
            continue
        conv = uuid.uuid4()
        try:
            c = classify(
                ClassifyRequest(
                    organization_id=req.organization_id,
                    conversation_id=conv,
                    message=sc.turns[last],
                    history=sc.turns[:last][-20:],
                    agent_config=req.agent_config,
                ),
                llm,
                model,
                threshold,
                prompt_template,
            )
            s = suggest(
                SuggestRequest(
                    organization_id=req.organization_id,
                    conversation_id=conv,
                    classification=c,
                    history=sc.turns[: last + 1][-20:],
                    playbook_version=req.playbook_version or LATEST,
                    catalog=req.catalog,
                    commercial_terms=req.commercial_terms,
                    agent_config=req.agent_config,
                ),
                llm,
                index,
                threshold,
                model,
                prompt_template,
            )
        except AIEngineError as e:
            if e.code != "AI_INVALID_OUTPUT":
                raise  # IA indisponível derruba a simulação inteira (503), não vira "reprovado"
            results.append(
                ScenarioResult(scenario_id=sc.scenario_id, passed=False, failures=["saída inválida da IA"])
            )
            continue
        failures = evaluate(Expectation(action=sc.expected_action, intent=sc.expected_intent), c, s)
        results.append(
            ScenarioResult(
                scenario_id=sc.scenario_id,
                passed=not failures,
                classification=c,
                suggestion=s,
                failures=failures,
            )
        )
    return SimulationResult(results=results)
