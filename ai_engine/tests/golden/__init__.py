from pathlib import Path
from typing import Any

import yaml

from fareja_ai.schemas import AgentAction, ObjectionType
from fareja_ai.services.simulator import Expectation

_DIR = Path(__file__).parent
SCENARIOS: list[dict[str, Any]] = yaml.safe_load((_DIR / "cenarios_ptbr.yaml").read_text("utf-8"))
# Paráfrases fora do ajuste: só a suíte live usa (sem `mock`).
HOLDOUT: list[dict[str, Any]] = yaml.safe_load((_DIR / "holdout_ptbr.yaml").read_text("utf-8"))


def expectation(sc: dict[str, Any]) -> Expectation:
    return Expectation(
        action=AgentAction(sc["expected_action"]),
        intent=sc["expected_intent"],
        objections=[ObjectionType(o) for o in sc["expected_objections"]],
        keywords=sc.get("keywords", []),
        avoid=sc.get("avoid", []),
    )


def current_message(sc: dict[str, Any]) -> dict[str, str]:
    msg: dict[str, str] = [t for t in sc["turns"] if t["role"] == "contact"][-1]
    return msg
