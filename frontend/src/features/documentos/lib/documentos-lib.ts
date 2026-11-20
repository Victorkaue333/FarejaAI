/**
 * Cálculo da prévia da proposta no navegador — espelho de backend/src/modules/documents/money.ts.
 * O backend recalcula e é a fonte da verdade; aqui só mostramos o total enquanto a pessoa monta.
 */

export type Payment =
  | { method: 'A_VISTA' }
  | { method: 'ENTRADA_SALDO'; entry_percent: number }
  | { method: 'PARCELADO'; installments: number };

export interface PriceLine {
  quantity: number;
  unit_price_cents: number;
  recurring?: boolean;
}

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const brl = (cents: number) => BRL.format(cents / 100).replace(/\s/g, ' ');

export function totals(lines: PriceLine[], discountPercent: number) {
  const sum = (xs: PriceLine[]) => xs.reduce((s, l) => s + l.quantity * l.unit_price_cents, 0);
  const subtotal = sum(lines.filter((l) => !l.recurring));
  const discount = Math.round((subtotal * discountPercent) / 100);
  return {
    subtotal_cents: subtotal,
    discount_cents: discount,
    total_cents: subtotal - discount,
    monthly_cents: sum(lines.filter((l) => l.recurring)),
  };
}

export function installments(totalCents: number, p: Payment) {
  if (p.method === 'A_VISTA') return [{ label: 'À vista', amount_cents: totalCents }];
  if (p.method === 'ENTRADA_SALDO') {
    const entry = Math.round((totalCents * p.entry_percent) / 100);
    return [
      { label: `Entrada (${p.entry_percent}%) na assinatura`, amount_cents: entry },
      { label: `Saldo (${100 - p.entry_percent}%) na entrega`, amount_cents: totalCents - entry },
    ];
  }
  const base = Math.floor(totalCents / p.installments);
  const rest = totalCents - base * p.installments;
  return Array.from({ length: p.installments }, (_, i) => ({
    label: `Parcela ${i + 1} de ${p.installments}`,
    amount_cents: base + (i === 0 ? rest : 0),
  }));
}

export function paymentLabel(totalCents: number, p: Payment) {
  if (p.method === 'A_VISTA') return `À vista: ${brl(totalCents)}`;
  if (p.method === 'ENTRADA_SALDO')
    return `${p.entry_percent}% de entrada e ${100 - p.entry_percent}% na entrega`;
  const parts = installments(totalCents, p);
  const same = parts.every((x) => x.amount_cents === parts[0]!.amount_cents);
  return same
    ? `${p.installments}x de ${brl(parts[0]!.amount_cents)}`
    : `${p.installments}x (1ª de ${brl(parts[0]!.amount_cents)} e demais de ${brl(parts[1]!.amount_cents)})`;
}

/** Reais digitados ("1.497,50" ou "1497.5") → centavos; inválido → null. */
export function parseReais(raw: string): number | null {
  const t = raw.trim().replace(/^R\$\s*/, '');
  if (!t) return null;
  const n = Number(/,/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

export const PROPOSAL_STATUS_LABEL = {
  DRAFT: 'Rascunho',
  SENT: 'Enviada',
  ACCEPTED: 'Aceita',
  REJECTED: 'Recusada',
} as const;
export const CONTRACT_STATUS_LABEL = {
  DRAFT: 'Rascunho',
  ISSUED: 'Emitido',
  SIGNED: 'Assinado',
  CANCELLED: 'Cancelado',
} as const;
export type ProposalStatus = keyof typeof PROPOSAL_STATUS_LABEL;
export type ContractStatus = keyof typeof CONTRACT_STATUS_LABEL;

export const statusTone = (s: string) =>
  s === 'ACCEPTED' || s === 'SIGNED'
    ? ('success' as const)
    : s === 'SENT' || s === 'ISSUED'
      ? ('info' as const)
      : s === 'REJECTED' || s === 'CANCELLED'
        ? ('danger' as const)
        : ('muted' as const);

export const CONTRACT_DISCLAIMER = 'MODELO — revisar com advogado antes de usar';
