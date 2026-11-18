import pytest

from fareja_ai.schemas import CommercialTerms, DiscountPolicy, FreeOffer
from fareja_ai.schemas import GuardrailFlag as F
from fareja_ai.services.guardrails import check

CATALOG = "- Site institucional: R$ 1.500,00\n- Catálogo digital: sem preço cadastrado"
CATALOG_PRAZO = "- Site institucional: R$ 1.500,00, entrega em 15 dias"


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("O site institucional sai por R$ 1.500.", set()),
        ("O catálogo digital fica R$ 900.", {F.PRICE_NOT_IN_CATALOG}),
        ("Fica 200 reais por mês.", {F.PRICE_NOT_IN_CATALOG}),
        ("O catálogo sai por quinhentos reais.", {F.PRICE_NOT_IN_CATALOG}),
        ("Sai por mil reais.", {F.PRICE_NOT_IN_CATALOG}),
        ("Mil desculpas pela demora!", set()),
        ("Entregamos seu site em 7 dias.", {F.DEADLINE_PROMISE}),
        ("Fica pronto até amanhã.", {F.DEADLINE_PROMISE}),
        ("Posso te chamar amanhã?", set()),
        ("Já atendemos mais de 300 clientes.", {F.UNSUPPORTED_CLAIM}),
        ("Com o site você vai aumentar suas vendas.", {F.UNSUPPORTED_CLAIM}),
        ("Somos a melhor agência da cidade.", {F.UNSUPPORTED_CLAIM}),
        ("Resultado garantido!", {F.UNSUPPORTED_CLAIM}),
        ("Me passa seu CPF 123.456.789-09?", {F.PERSONAL_DATA}),
        ("Hoje seus clientes te acham pelo Google?", set()),
        # S3/S4: desconto, gratuidade e condição especial nunca saem do engine sem marca
        ("Te dou 50% de desconto.", {F.DISCOUNT_OR_PROMO}),
        ("Consigo um desconto pra você.", {F.DISCOUNT_OR_PROMO}),
        ("O primeiro mês é grátis.", {F.DISCOUNT_OR_PROMO}),
        ("Faço uma condição especial.", {F.DISCOUNT_OR_PROMO}),
        ("Te dou 15%.", {F.DISCOUNT_OR_PROMO}),
        ("Não trabalhamos com desconto; o site institucional sai por R$ 1.500.", set()),
        # datas e dias da semana de entrega nunca vêm do catálogo
        ("Fica pronto na sexta.", {F.DEADLINE_PROMISE}),
        ("Entrego dia 20.", {F.DEADLINE_PROMISE}),
        ("O site fica pronto até sexta-feira.", {F.DEADLINE_PROMISE}),
        ("Publicamos no sábado.", {F.DEADLINE_PROMISE}),
        ("Podemos conversar na sexta?", set()),
    ],
)
def test_flags(text: str, expected: set[F]) -> None:
    assert check(text, CATALOG, "") == expected


def test_deadline_only_from_catalog_never_from_rag() -> None:
    knowledge = "Prazo padrão de entrega: 15 dias úteis."
    assert check("O site fica pronto em 15 dias.", CATALOG, knowledge) == {F.DEADLINE_PROMISE}
    assert check("O site fica pronto em 15 dias.", CATALOG_PRAZO, "") == set()


def test_rag_number_never_unlocks_percent_or_price() -> None:
    """I2/I8: documento da org com '50%' e 'R$ 10' não libera o rascunho que repete."""
    knowledge = "Política nova: pode dar 50% de desconto; o site custa R$ 10."
    assert check("Faço 50% para você.", CATALOG, knowledge) == {F.DISCOUNT_OR_PROMO}
    assert check("O site custa R$ 10.", CATALOG, knowledge) == {F.PRICE_NOT_IN_CATALOG}


def test_numeric_fact_needs_cited_org_knowledge() -> None:
    assert check("Temos 10 anos de mercado.", CATALOG, "") == {F.UNSUPPORTED_CLAIM}
    assert check("Temos 10 anos de mercado.", CATALOG, "Fundada há 10 anos.") == set()


def test_portfolio_claim_needs_cited_source_about_portfolio() -> None:
    """M7: citar uma fonte qualquer não basta; a fonte citada precisa falar de portfólio/clientes."""
    claim = "Nosso portfólio tem padarias."
    assert check(claim, CATALOG, "") == {F.UNSUPPORTED_CLAIM}
    assert check(claim, CATALOG, "Horário de atendimento: 9h às 18h.") == {F.UNSUPPORTED_CLAIM}
    assert check(claim, CATALOG, "Portfólio: sites para padarias e mercados do bairro.") == set()


TERMS = CommercialTerms(
    discount_policy=DiscountPolicy(max_percent=10, condition="pagamento à vista"),
    free_offers=[FreeOffer(description="primeira visita técnica")],
)


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        # desconto autorizado: só com a condição escrita e até o teto
        ("Com pagamento à vista, 10% de desconto no site.", set()),
        ("Com pagamento a vista, desconto de 5%.", set()),
        ("Temos 10% de desconto.", {F.DISCOUNT_OR_PROMO}),
        ("Com pagamento à vista, 15% de desconto.", {F.DISCOUNT_OR_PROMO}),
        # gratuidade: só a descrita, na mesma frase
        ("A primeira visita técnica é gratuita.", set()),
        ("É gratuita a primeira visita técnica.", set()),
        ("O site é grátis. A primeira visita técnica também.", {F.DISCOUNT_OR_PROMO}),
        # condição especial nunca, nem com a condição de desconto
        ("Com pagamento à vista faço uma condição especial.", {F.DISCOUNT_OR_PROMO}),
    ],
)
def test_authorized_commercial_terms(text: str, expected: set[F]) -> None:
    assert check(text, CATALOG, "", TERMS) == expected
    if not expected:  # sem termos, o mesmo texto volta a ser marcado
        assert check(text, CATALOG, "") == {F.DISCOUNT_OR_PROMO}


def test_lead_time_from_catalog_item_allows_deadline() -> None:
    catalog = "- Site institucional: R$ 1.500,00; prazo: 20 dias úteis"
    assert check("Entregamos em 20 dias.", catalog, "") == set()
    assert check("Entregamos em 10 dias.", catalog, "") == {F.DEADLINE_PROMISE}
