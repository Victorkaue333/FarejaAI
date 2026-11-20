import { describe, expect, it } from 'vitest';
import { brl, installments, parseReais, paymentLabel, totals } from './documentos-lib';

describe('prévia da proposta (mesmo cálculo do backend)', () => {
  it('total sem a mensalidade, desconto só no projeto', () => {
    expect(
      totals(
        [
          { quantity: 1, unit_price_cents: 149_700 },
          { quantity: 1, unit_price_cents: 8_900, recurring: true },
        ],
        10,
      ),
    ).toEqual({
      subtotal_cents: 149_700,
      discount_cents: 14_970,
      total_cents: 134_730,
      monthly_cents: 8_900,
    });
  });

  it('parcelas somam exatamente o total', () => {
    const parts = installments(100_000, { method: 'PARCELADO', installments: 3 });
    expect(parts.map((p) => p.amount_cents)).toEqual([33_334, 33_333, 33_333]);
    expect(paymentLabel(149_700, { method: 'PARCELADO', installments: 3 })).toBe('3x de R$ 499,00');
    expect(paymentLabel(149_700, { method: 'ENTRADA_SALDO', entry_percent: 30 })).toBe(
      '30% de entrada e 70% na entrega',
    );
    expect(brl(149_700)).toBe('R$ 1.497,00');
  });

  it('lê reais digitados', () => {
    expect(parseReais('1.497,50')).toBe(149_750);
    expect(parseReais('R$ 897')).toBe(89_700);
    expect(parseReais('89.9')).toBe(8_990);
    expect(parseReais('abc')).toBeNull();
    expect(parseReais('')).toBeNull();
  });
});
