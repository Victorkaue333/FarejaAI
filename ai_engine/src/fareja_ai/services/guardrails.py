"""Guardrails sobre o rascunho (ideia do filtro antifabricação de leads-google-automation/site_copy.py).

Preço, percentual e prazo só passam se o número estiver no catálogo: RAG nunca libera (um documento
"pode dar 50% de desconto" não autoriza nada). Data/dia da semana de entrega sempre marca.
Desconto/gratuidade/condição especial → DISCOUNT_OR_PROMO, salvo o autorizado em `commercial_terms`.
Número de fato (anos, clientes) e portfólio só com o conhecimento da organização injetado e citado.
Frases absolutas e promessas de resultado sempre marcam.
"""

import re
import unicodedata

from fareja_ai.schemas import CommercialTerms, GuardrailFlag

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
_WEEKDAY = r"segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo"
_MONTHS = r"janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro"
# Data e dia da semana nunca vêm do catálogo (relativos a hoje). "segunda" sozinha também é ordinal.
_DATE = re.compile(
    rf"\b(dia \d{{1,2}}|\d{{1,2}}/\d{{1,2}}(/\d{{2,4}})?|\d{{1,2}} de ({_MONTHS})"
    rf"|(na|no|nesta|nessa|até|ate|para|pra|pr[óo]xim[ao]) ({_WEEKDAY})(-feira| feira)?"
    rf"|({_WEEKDAY})(-feira| feira)|s[áa]bado|domingo|depois de amanh[ãa]|fim do m[êe]s|m[êe]s que vem)\b",
    re.I,
)
_DISCOUNT = re.compile(r"\b(descont\w*|promo[çc][ãa]o|cupo[mn]s?|abatimento)", re.I)
_FREE = re.compile(r"\b(gr[áa]tis|gratuit\w*|de gra[çc]a|sem (nenhum )?custo|brindes?|cortesia)", re.I)
# Condição especial nunca é autorizável pelo catálogo: sempre humano.
_SPECIAL = re.compile(
    r"\b(metade do (pre[çc]o|valor)|pela metade|condi[çc][ãa]o especial|pre[çc]o especial|pre[çc]o de amigo)",
    re.I,
)
# Recusa explícita na mesma oração ("não trabalhamos com desconto") não é oferta.
_REFUSAL = re.compile(r"\b(n[ãa]o|nem)\b[^.,;!?]{0,25}$", re.I)
_PERCENT = re.compile(r"\b\d{1,3}\s?%")
_NUMERIC_CLAIM = [
    re.compile(
        r"\b(?:mais de\s+|cerca de\s+|\+)?\d[\d. ]*\s*(anos?|clientes?|projetos?|sites?|empresas?|neg[oó]cios?|lojas?)\b",
        re.I,
    ),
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
# A fonte citada precisa falar de portfólio/clientes para sustentar a afirmação (citar qualquer coisa não basta).
_PORTFOLIO_SOURCE = re.compile(r"portf[oó]lio|clientes|\bcases?\b|trabalhos|projetos", re.I)
# Link e endereço só com o conhecimento da organização citado: o modelo inventa portfólio e endereço plausíveis.
_LINK = re.compile(r"https?://\S+|\bwww\.\S+|\b[\w-]+\.(?:com\.br|com|net|org|app|site)\b(?:/\S*)?", re.I)
_ADDRESS = re.compile(
    r"\b(rua|avenida|av\.|travessa|alameda|rodovia|estrada|pra[çc]a)\s+[^\n,.;]{2,40}?,?\s*(n[º°o]\.?\s*)?\d{1,5}\b",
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


def _fold(text: str) -> str:
    return "".join(
        c for c in unicodedata.normalize("NFKD", text.lower()) if not unicodedata.combining(c)
    ).strip()


def _offered(text: str, pattern: re.Pattern[str]) -> list[re.Match[str]]:
    """Ocorrências que não vêm logo depois de uma recusa ("não trabalhamos com desconto")."""
    return [m for m in pattern.finditer(text) if not _REFUSAL.search(text[: m.start()])]


def _promo_flag(text: str, price_ok: set[str], terms: CommercialTerms | None) -> bool:
    """Desconto só com a política aprovada E a condição dela no texto (% até o teto); gratuidade só a
    autorizada, citada na mesma frase; condição especial nunca. Mesmas regras do validador do backend."""
    folded = _fold(text)
    policy = terms.discount_policy if terms else None
    discount_ok = policy is not None and _fold(policy.condition) in folded
    free = [_fold(f.description) for f in terms.free_offers] if terms else []
    if _offered(text, _SPECIAL) or (_offered(text, _DISCOUNT) and not discount_ok):
        return True
    for m in _offered(text, _FREE):
        start = max(text.rfind(c, 0, m.start()) for c in ".!?\n") + 1
        ends = [i for i in (text.find(c, m.end()) for c in ".!?\n") if i != -1]
        sentence = _fold(text[start : min(ends, default=len(text))])
        if not any(d in sentence for d in free):
            return True
    for m in _PERCENT.finditer(text):
        if not _unsupported(m.group(0), price_ok):
            continue
        value = int(m.group(0).rstrip("% "))
        if not (discount_ok and policy is not None and value <= policy.max_percent):
            return True
    return False


def check(
    text: str, catalog_text: str, knowledge_text: str, terms: CommercialTerms | None = None
) -> set[GuardrailFlag]:
    """`knowledge_text`: só o conhecimento da organização injetado no prompt e citado pelo rascunho.
    `terms`: condições comerciais autorizadas (desconto/gratuidade); nunca vêm do RAG."""
    flags: set[GuardrailFlag] = set()
    price_ok = numbers_in(catalog_text)
    fact_ok = price_ok | numbers_in(knowledge_text)

    if _promo_flag(text, price_ok, terms):
        flags.add(GuardrailFlag.DISCOUNT_OR_PROMO)

    if any(_unsupported(m.group(0), price_ok) for p in _PRICE for m in p.finditer(text)):
        flags.add(GuardrailFlag.PRICE_NOT_IN_CATALOG)

    for sentence in _sentences(text):
        if _DELIVERY.search(sentence) and (
            _DATE.search(sentence)
            or any(_unsupported(m.group(0), price_ok) for m in _TIME.finditer(sentence))
        ):
            flags.add(GuardrailFlag.DEADLINE_PROMISE)

    if (
        any(_unsupported(m.group(0), fact_ok) for p in _NUMERIC_CLAIM for m in p.finditer(text))
        or any(p.search(text) for p in _ABSOLUTE)
        or (_PORTFOLIO.search(text) and not _PORTFOLIO_SOURCE.search(knowledge_text))
        or any(
            _fold(m.group(0)) not in _fold(knowledge_text)
            for p in (_LINK, _ADDRESS)
            for m in p.finditer(text)
        )
    ):
        flags.add(GuardrailFlag.UNSUPPORTED_CLAIM)

    if any(p.search(text) for p in _PERSONAL):
        flags.add(GuardrailFlag.PERSONAL_DATA)
    return flags
