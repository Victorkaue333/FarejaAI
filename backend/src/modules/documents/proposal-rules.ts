import type { CommercialCatalog } from '../conversations/commercial-guardrails';
import { parsePriceText } from './money';

/**
 * FR-CRM-004: item de catálogo usa o preço do catálogo (quando o texto tem um valor); item sem serviço é
 * valor digitado por humano. Desconto só até o teto da política do catálogo; sem política = sem desconto.
 */
export function checkProposalLines(
  catalog: CommercialCatalog,
  lines: { service_id: string | null; unit_price_cents: number }[],
  discountPercent: number,
): { code: string; detail: string } | null {
  for (const l of lines) {
    if (!l.service_id) continue;
    const s = catalog.services.find((x) => x.service_id === l.service_id);
    if (!s) return { code: 'CATALOG_SERVICE_UNKNOWN', detail: `Serviço ${l.service_id} não está no catálogo.` };
    const price = parsePriceText(s.price_text);
    if (price !== null && price !== l.unit_price_cents)
      return {
        code: 'PRICE_NOT_IN_CATALOG',
        detail: `O preço de "${s.name}" no catálogo é ${s.price_text}; para outro valor, use desconto dentro da política ou um item livre.`,
      };
  }
  const policy = catalog.discount_policy ?? null;
  if (discountPercent > 0 && (!policy || discountPercent > policy.max_percent))
    return {
      code: 'DISCOUNT_NOT_ALLOWED',
      detail: policy
        ? `Desconto máximo do catálogo: ${policy.max_percent}% (${policy.condition}).`
        : 'O catálogo não tem política de desconto.',
    };
  return null;
}
