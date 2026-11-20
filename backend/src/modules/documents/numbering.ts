import type { Tx } from '../../infra/infra.module';

export type DocKind = 'PROP' | 'CONT';

export const formatDocNumber = (kind: DocKind, year: number, n: number) =>
  `${kind}-${year}-${String(n).padStart(4, '0')}`;

/** Ano da numeração no fuso da organização (padrão do produto: America/Sao_Paulo). */
export const yearIn = (date: Date, timeZone = 'America/Sao_Paulo') =>
  Number(new Intl.DateTimeFormat('en', { year: 'numeric', timeZone }).format(date));

/**
 * Próximo número da organização (PROP-2026-0001). Upsert atômico: transações concorrentes serializam na
 * linha do contador e nunca recebem o mesmo valor; rollback da transação devolve o número.
 */
export async function nextDocNumber(tx: Tx, organizationId: string, kind: DocKind, year: number) {
  const rows = await tx.$queryRaw<{ last_value: number }[]>`
    INSERT INTO crm.document_sequences (organization_id, kind, year, last_value)
    VALUES (${organizationId}::uuid, ${kind}, ${year}, 1)
    ON CONFLICT (organization_id, kind, year) DO UPDATE SET last_value = crm.document_sequences.last_value + 1
    RETURNING last_value`;
  return formatDocNumber(kind, year, rows[0]!.last_value);
}
