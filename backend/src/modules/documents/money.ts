/**
 * Valores das propostas e contratos (FR-CRM-004/005) sempre em centavos inteiros: parcelas somam
 * exatamente o total. Preço vem do catálogo (price_text) ou é digitado por humano; nunca da IA.
 */

export type Payment =
  | { method: 'A_VISTA' }
  | { method: 'ENTRADA_SALDO'; entry_percent: number }
  | { method: 'PARCELADO'; installments: number };

export interface Line {
  quantity: number;
  unit_price_cents: number;
  /** Mensalidade (ex.: manutenção): fora do total do projeto, cobrada por mês. */
  recurring?: boolean;
}

/**
 * "R$ 89 por mês", "R$ 89/mês", "mensal", "mensalidade" → cobrança mensal. Palavra inteira: "semestre" e "mesmo"
 * não contam; "sem mensalidade" diz que NÃO é mensal.
 */
export const isRecurringPrice = (text: string | null | undefined) =>
  Boolean(
    text &&
    !/(?<!\p{L})sem\s+mensalidade/iu.test(text) &&
    /(?<!\p{L})((por|ao)\s+m[eê]s|\/\s*m[eê]s|mensa(l|is|lidade))(?!\p{L})/iu.test(text),
  );

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const formatBRL = (cents: number) => BRL.format(cents / 100).replace(/\s/g, ' ');

/**
 * Preço de catálogo em centavos quando o texto tem exatamente um valor em reais ("R$ 1.497",
 * "R$ 89 por mês"); com mais de um valor ("R$ 1.500 ou 12x de R$ 125") ou nenhum → null (humano digita).
 */
export function parsePriceText(text: string | null | undefined): number | null {
  if (!text) return null;
  const found = [...text.matchAll(/R\$\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{2}))?/g)];
  if (found.length !== 1) return null;
  const [, int, dec] = found[0]!;
  return Number(int!.replace(/\./g, '')) * 100 + Number(dec ?? 0);
}

/** Total do projeto (itens únicos, com desconto) e mensalidade à parte (sem desconto). */
export function totals(lines: Line[], discountPercent: number) {
  const sum = (xs: Line[]) => xs.reduce((s, l) => s + l.quantity * l.unit_price_cents, 0);
  const subtotal = sum(lines.filter((l) => !l.recurring));
  const discount = Math.round((subtotal * discountPercent) / 100);
  return {
    subtotal_cents: subtotal,
    discount_cents: discount,
    total_cents: subtotal - discount,
    monthly_cents: sum(lines.filter((l) => l.recurring)),
  };
}

/** Parcelas do pagamento; a sobra de centavos vai para a primeira para a soma bater com o total. */
export function installments(totalCents: number, p: Payment): { label: string; amount_cents: number }[] {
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

export function paymentLabel(totalCents: number, p: Payment): string {
  if (p.method === 'A_VISTA') return `À vista: ${formatBRL(totalCents)}`;
  if (p.method === 'ENTRADA_SALDO') return `${p.entry_percent}% de entrada e ${100 - p.entry_percent}% na entrega`;
  const parts = installments(totalCents, p);
  const same = parts.every((x) => x.amount_cents === parts[0]!.amount_cents);
  return same
    ? `${p.installments}x de ${formatBRL(parts[0]!.amount_cents)}`
    : `${p.installments}x (1ª de ${formatBRL(parts[0]!.amount_cents)} e demais de ${formatBRL(parts[1]!.amount_cents)})`;
}
