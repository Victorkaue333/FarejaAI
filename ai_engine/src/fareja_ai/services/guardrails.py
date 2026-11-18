"""Guardrails sobre o rascunho (ideia do filtro antifabricação de leads-google-automation/site_copy.py).

Número de preço só passa se estiver no catálogo; número de prazo/fato só passa se estiver no
catálogo ou no conhecimento autorizado recuperado. Frases absolutas e promessas de resultado
sempre marcam.
"""

import re

from fareja_ai.schemas import GuardrailFlag

_NUM = re.compile(r"\d+(?:[.,]\d+)*")

_PRICE = [
    re.compile(r"R\$\s*\d[\d.,]*", re.I),
    re.compile(r"\b\d[\d.,]*\s*(?:mil\s+)?(?:reais|real)\b", re.I),
    re.compile(r"\b\d[\d.,]*\s*(?:por\s+m[eê]s|/\s*m[eê]s|mensais)\b", re.I),
    # Valor por extenso não tem número para conferir com o catálogo: sempre marca.
    re.compile(
        r"\b(cem|cento|duzent|trezent|quatrocent|quinhent|seiscent|setecent|oitocent|novecent|mil)\w*\b"
        r"[\w\s]{0,20}?\breais\b",
        re.I,
    ),
]
_DELIVERY = re.compile(
    r"\b(entreg\w*|pront[oa]s?|no ar|public\w*|finaliz\w*|conclu\w*|lan[çc]\w*|prazo)\b", re.I
)
_TIME = re.compile(
    r"\b(\d+|um|uma|dois|duas|tr[eê]s|poucos|poucas|alguns|algumas)\s+(dias?|semanas?|horas?|meses|m[eê]s)\b"
    r"|\b(amanh[ãa]|hoje mesmo|ainda hoje|essa semana|esta semana|semana que vem|pr[oó]xima semana)\b",
    re.I,
)
_NUMERIC_CLAIM = [
    re.compile(
        r"\b(?:mais de\s+|cerca de\s+|\+)?\d[\d. ]*\s*(anos?|clientes?|projetos?|sites?|empresas?|neg[oó]cios?|lojas?)\b",
        re.I,
    ),
    re.compile(r"\b\d{1,3}\s?%"),
]
_ABSOLUTE = [
    re.compile(
        r"\b(l[íi]der(es)?\s+(de|do|no|em)|n[úu]mero\s*1|n[ºo°]\s*1|a maior|o maior|a melhor|o melhor)\b",
        re.I,
    ),
    re.compile(r"\bgarant\w*", re.I),
    re.compile(
        r"\b(aumentar|dobrar|triplicar|multiplicar)\w*\s+(\w+\s+)?(vendas|faturamento|lucro|clientes)\b", re.I
    ),
    re.compile(r"\bvai\s+(vender|faturar|lucrar)\s+mais\b", re.I),
    re.compile(r"\b(certificad[oa]s?|premiad[oa]s?)\b", re.I),
]
_PORTFOLIO = re.compile(
    r"\b(j[aá]\s+(fizemos|atendemos|criamos|desenvolvemos)|nossos clientes|nosso portf[oó]lio|cases? de sucesso)\b",
    re.I,
)
_PERSONAL = [
    re.compile(r"\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b"),  # CPF
    re.compile(r"\b\d{2}\.?\d{3}\.?\d{3}/?\d{4}-?\d{2}\b"),  # CNPJ
    re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+"),
    re.compile(r"\(?\b\d{2}\)?\s?9?\d{4}[-\s]?\d{4}\b"),  # telefone BR
]


def _canon(num: str) -> str:
    """'1.500,00' → '1500'; 'R$ 1500' → '1500'."""
    num = re.sub(r"[.,]00$", "", num)
    return re.sub(r"[.,]", "", num)


def numbers_in(text: str) -> set[str]:
    return {_canon(n) for n in _NUM.findall(text)}


def _sentences(text: str) -> list[str]:
    return [s for s in re.split(r"(?<=[.!?])\s+|\n+", text) if s.strip()]


def _unsupported(match: str, allowed: set[str]) -> bool:
    nums = numbers_in(match)
    return not nums or not nums <= allowed


def check(text: str, catalog_text: str, knowledge_text: str, has_org_citation: bool) -> set[GuardrailFlag]:
    flags: set[GuardrailFlag] = set()
    price_ok = numbers_in(catalog_text)
    fact_ok = price_ok | numbers_in(knowledge_text)

    if any(_unsupported(m.group(0), price_ok) for p in _PRICE for m in p.finditer(text)):
        flags.add(GuardrailFlag.PRICE_NOT_IN_CATALOG)

    for sentence in _sentences(text):
        if _DELIVERY.search(sentence):
            if any(_unsupported(m.group(0), fact_ok) for m in _TIME.finditer(sentence)):
                flags.add(GuardrailFlag.DEADLINE_PROMISE)

    if (
        any(_unsupported(m.group(0), fact_ok) for p in _NUMERIC_CLAIM for m in p.finditer(text))
        or any(p.search(text) for p in _ABSOLUTE)
        or (_PORTFOLIO.search(text) and not has_org_citation)
    ):
        flags.add(GuardrailFlag.UNSUPPORTED_CLAIM)

    if any(p.search(text) for p in _PERSONAL):
        flags.add(GuardrailFlag.PERSONAL_DATA)
    return flags
