const brl = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  maximumFractionDigits: 0,
});
const num = new Intl.NumberFormat('pt-BR');
const pct = new Intl.NumberFormat('pt-BR', {
  style: 'percent',
  maximumFractionDigits: 0,
  signDisplay: 'exceptZero',
});
const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const time = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const rel = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' });

export const formatBRL = (value: number) => brl.format(value);
export const formatNumber = (value: number) => num.format(value);
/** Recebe variação em pontos percentuais (ex.: 24 → "+24%"). */
export const formatDeltaPct = (value: number) => pct.format(value / 100);
/** Data ausente ou inválida vira "—" em vez de derrubar a tela (Intl lança RangeError). */
const NO_DATE = '—';
const toTime = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : NaN);

export const formatDateTime = (iso: string | null | undefined) => {
  const t = toTime(iso);
  return Number.isFinite(t) ? dateTime.format(t) : NO_DATE;
};
export const formatTime = (iso: string | null | undefined) => {
  const t = toTime(iso);
  return Number.isFinite(t) ? time.format(t) : NO_DATE;
};

export function formatRelative(iso: string | null | undefined, now = Date.now()): string {
  const t = toTime(iso);
  if (!Number.isFinite(t)) return NO_DATE;
  const diffMin = Math.round((t - now) / 60000);
  if (Math.abs(diffMin) < 60) return rel.format(diffMin, 'minute');
  const diffH = Math.round(diffMin / 60);
  if (Math.abs(diffH) < 24) return rel.format(diffH, 'hour');
  return rel.format(Math.round(diffH / 24), 'day');
}

export function initials(name: string): string {
  // ignora "(fictícia)" e outros sufixos que não começam por letra/dígito
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((p) => /^[\p{L}\p{N}]/u.test(p));
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return (first + last).toUpperCase() || name.trim().slice(0, 1);
}
