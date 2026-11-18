"""Saída estruturada do modelo: JSON schema no `format` do Ollama, validação Pydantic, uma nova tentativa."""

import logging
from typing import Any

from pydantic import BaseModel, ValidationError

from fareja_ai.adapters.ollama import LLM, InvalidModelOutput, ModelUnavailable, OllamaUnavailable
from fareja_ai.errors import AIEngineError, unavailable

log = logging.getLogger("fareja_ai.llm")


def structured[T: BaseModel](
    llm: LLM, system: str, user: str, schema: dict[str, Any], model: type[T], temperature: float
) -> T:
    # Só saída inválida é repetida; timeout/conexão viram 503 direto (repetir só dobraria a espera).
    for attempt in (1, 2):
        try:
            return model.model_validate(llm.chat_json(system, user, schema, temperature))
        except OllamaUnavailable:
            raise unavailable("AI_UNAVAILABLE", "Ollama não respondeu.") from None
        except ModelUnavailable:
            raise unavailable(
                "MODEL_UNAVAILABLE", "Modelo configurado não está instalado no Ollama."
            ) from None
        except (InvalidModelOutput, ValidationError):
            log.warning("invalid model output", extra={"attempt": attempt})
    raise AIEngineError(
        503, "AI_INVALID_OUTPUT", "Resposta da IA inválida", "Saída fora do schema após 2 tentativas."
    )


def delimit(label: str, text: str) -> str:
    """Bloco de DADO NÃO CONFIÁVEL. Os delimitadores são neutralizados dentro do texto para não haver fuga."""
    safe = text.replace("<<<", "‹‹‹").replace(">>>", "›››")
    return f"<<<DADOS {label}>>>\n{safe}\n<<<FIM DADOS>>>"
