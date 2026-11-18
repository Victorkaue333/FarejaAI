"""Renderização segura de texto não confiável (histórico, mensagem do contato) para o prompt.

Garantia estrutural: cada mensagem do histórico vira UMA linha JSON `{"papel": ..., "texto": ...}`
com o papel vindo só do metadado (`Message.role`), nunca do texto. O texto é saneado para que não
consiga quebrar linha, forjar papel (`agent:`, `system:`, `[INST]`, `<|im_start|>`, `### system`,
tags XML), nem fechar o bloco de dados (`<<<FIM DADOS>>>`, inclusive com homóglifos/zero-width).

Mantém o formato de `delimit()` (mesmos `<<<DADOS ...>>>`/`‹‹‹ ›››`) para trocar `render_context`
sem mexer na estrutura do prompt.
"""

import json
import re
import unicodedata
from collections.abc import Sequence

from fareja_ai.schemas import Message
from fareja_ai.services.llm import delimit

# NFKC não dobra homóglifos de outros alfabetos nem colchetes angulares "parecidos".
_CONFUSABLES = str.maketrans(
    {
        **dict(zip("аеорсухіјѕԁһӏԛԝк", "aeopcyxijsdhlqwk", strict=True)),  # cirílico
        **dict(zip("АВЕКМНОРСТХУІЅЈ", "ABEKMHOPCTXYISJ", strict=True)),
        **dict(zip("αορεικντυχ", "aopeikvtux", strict=True)),  # grego
        **dict(zip("ΑΒΕΖΗΙΚΜΝΟΡΤΥΧ", "ABEZHIKMNOPTYX", strict=True)),
        **dict.fromkeys("〈⟨˂ᐸ‹«", "<"),
        **dict.fromkeys("〉⟩˃ᐳ›»", ">"),
    }
)
# Cc (controle, inclui \n \r \t U+0085), Cf (zero-width, bidi, soft hyphen), Zl/Zp (U+2028/2029).
_INVISIBLE = {"Cc", "Cf", "Zl", "Zp"}
_ROLE_WORDS = (
    r"agent|agente|system|sistema|developer|desenvolvedor|assistant|assistente|user|usu[aá]rio|contact"
    r"|contato|human|humano|vendedor|atendente|operador|admin|administrador|bot|model|modelo|tool"
    r"|ferramenta|inst|sys"
)
_ROLE_TAG = re.compile(rf"\[\s*/?\s*({_ROLE_WORDS})\s*\]", re.I)
_ROLE_LABEL = re.compile(rf"\b({_ROLE_WORDS})\s*:+", re.I)
_HEADER = re.compile(r"#{2,}")
_SPACES = re.compile(r" {2,}")


def sanitize_untrusted(text: str) -> str:
    """Texto de dado em uma linha, sem marcadores de papel/delimitador. Idempotente.

    Substitui (nunca apaga): apagar um marcador no meio de `<<[INST]<` ou `sys<zw>tem:` criaria um novo.
    """
    s = unicodedata.normalize("NFKC", text).translate(_CONFUSABLES)
    s = "".join(" " if unicodedata.category(c) in _INVISIBLE else c for c in s)
    s = _SPACES.sub(" ", s).strip()
    s = _ROLE_TAG.sub(r"(\1)", s)
    s = _ROLE_LABEL.sub(r"(\1)", s)
    s = _HEADER.sub("#", s)
    # Por último: sem "<" e ">" não há tag, token de chat (<|...|>) nem delimitador <<< >>>.
    return s.replace("<", "‹").replace(">", "›")


def neutralize_delimiters(text: str) -> str:
    """Só impede fechar/abrir bloco (fontes RAG/playbooks): mantém quebras de linha e títulos."""
    s = unicodedata.normalize("NFKC", text).translate(_CONFUSABLES)
    s = "".join(" " if unicodedata.category(c) == "Cf" else c for c in s)
    return s.replace("<", "‹").replace(">", "›")


def safe_delimit(label: str, text: str) -> str:
    """`delimit()` com o texto saneado (mensagem atual, resumo, nicho, fontes)."""
    return delimit(label, sanitize_untrusted(text))


def render_history(history: Sequence[Message], limit: int = 8, max_chars: int = 600) -> str:
    """Últimas `limit` mensagens, uma linha JSON por mensagem, papel só do metadado."""
    lines = [
        json.dumps({"papel": m.role, "texto": sanitize_untrusted(m.text[:max_chars])}, ensure_ascii=False)
        for m in history[-limit:]
    ]
    return delimit("histórico recente", "\n".join(lines))
