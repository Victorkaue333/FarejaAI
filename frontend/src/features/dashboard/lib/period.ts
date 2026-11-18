/**
 * Período global do Dashboard e do CRM, na URL: `?period=today|7d|30d|custom&from=AAAA-MM-DD&to=AAAA-MM-DD`
 * (mesmos parâmetros de GET /v1/analytics/*). Dias no fuso America/Sao_Paulo, como no backend.
 */
export const PERIODS = ['today', '7d', '30d', 'custom'] as const;
export type PeriodKey = (typeof PERIODS)[number];
export interface Period {
  period: PeriodKey;
  from?: string;
  to?: string;
}

export const DEFAULT_PERIOD: Period = { period: '7d' };
export const MAX_CUSTOM_DAYS = 366;
const DAY = 86_400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const periodLabels: Record<PeriodKey, string> = {
  today: 'Hoje',
  '7d': '7 dias',
  '30d': '30 dias',
  custom: 'Personalizado',
};

const validDate = (s: string | null | undefined): s is string =>
  !!s && DATE_RE.test(s) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

/** Dias inclusivos de um intervalo custom; null quando inválido (datas, ordem ou > 366 dias). */
export function customDays(from?: string, to?: string): number | null {
  if (!validDate(from) || !validDate(to)) return null;
  const days = (Date.parse(to) - Date.parse(from)) / DAY + 1;
  return days >= 1 && days <= MAX_CUSTOM_DAYS ? days : null;
}

/** Lê o período da URL; null quando ausente ou inválido (quem chama decide o padrão), nunca erro. */
export function parsePeriod(
  params: Pick<URLSearchParams, 'get'> | null | undefined,
): Period | null {
  const raw = params?.get('period');
  if (!raw) return null;
  if (raw === 'custom') {
    const from = params?.get('from') ?? undefined;
    const to = params?.get('to') ?? undefined;
    return customDays(from, to) ? { period: 'custom', from, to } : null;
  }
  return (PERIODS as readonly string[]).includes(raw) ? { period: raw as PeriodKey } : null;
}

/** Parâmetros de query do período (para a API e para links). */
export function periodQuery(p: Period): Record<string, string> {
  return p.period === 'custom' && p.from && p.to
    ? { period: 'custom', from: p.from, to: p.to }
    : { period: p.period };
}

export const periodSearch = (p: Period) => new URLSearchParams(periodQuery(p)).toString();

/** AAAA-MM-DD de um instante no fuso de São Paulo. */
export const spDate = (at: Date | string | number = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(at));

const shift = (date: string, days: number) =>
  new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);

/** Primeiro e último dia (inclusivos) do período, como o backend resolve. */
export function periodBounds(p: Period, now = new Date()): { from: string; to: string } {
  if (p.period === 'custom' && p.from && p.to) return { from: p.from, to: p.to };
  const today = spDate(now);
  const back = { today: 0, '7d': 6, '30d': 29, custom: 6 }[p.period];
  return { from: shift(today, -back), to: today };
}

/** Lista de dias AAAA-MM-DD do período. */
export function periodDays(p: Period, now = new Date()): string[] {
  const { from, to } = periodBounds(p, now);
  const out: string[] = [];
  for (let d = from; d <= to; d = shift(d, 1)) out.push(d);
  return out;
}

export function inPeriod(iso: string | null | undefined, p: Period, now = new Date()): boolean {
  if (!iso || !Number.isFinite(Date.parse(iso))) return false;
  const { from, to } = periodBounds(p, now);
  const day = spDate(iso);
  return day >= from && day <= to;
}

const short = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** Texto curto para títulos: "últimos 7 dias", "hoje", "01/03 a 07/03". */
export function describePeriod(p: Period): string {
  if (p.period === 'today') return 'hoje';
  if (p.period === '7d') return 'últimos 7 dias';
  if (p.period === '30d') return 'últimos 30 dias';
  return p.from && p.to ? `${short(p.from)} a ${short(p.to)}` : 'período personalizado';
}

export const shortDate = short;
