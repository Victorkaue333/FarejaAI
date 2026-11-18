import pytest

from fareja_ai.schemas import GuardrailFlag as F
from fareja_ai.services.guardrails import check

CATALOG = "- Site institucional: R$ 1.500,00\n- Catálogo digital: sem preço cadastrado"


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
    ],
)
def test_flags(text: str, expected: set[F]) -> None:
    assert check(text, CATALOG, "", has_org_citation=False) == expected


def test_deadline_allowed_when_in_authorized_knowledge() -> None:
    assert (
        check("O site fica pronto em 15 dias.", CATALOG, "Prazo padrão de entrega: 15 dias úteis.", True)
        == set()
    )


def test_portfolio_claim_needs_org_citation() -> None:
    assert check("Nosso portfólio tem padarias.", CATALOG, "", has_org_citation=False) == {
        F.UNSUPPORTED_CLAIM
    }
    assert check("Nosso portfólio tem padarias.", CATALOG, "", has_org_citation=True) == set()
