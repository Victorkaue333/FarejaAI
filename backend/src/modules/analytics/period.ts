import { z } from 'zod';

export const TIMEZONE = 'America/Sao_Paulo';
const MAX_CUSTOM_DAYS = 366;
const DAY = 86_400_000;

const isoDate = z.iso.date();

/** Parâmetros Period/From/To do contrato (FR-ANALYTICS-001). Erro de validação vira 422 no filtro. */
export const PeriodQuery = z
  .object({
    period: z.enum(['today', '7d', '30d', 'custom']).default('7d'),
    from: isoDate.optional(),
    to: isoDate.optional(),
  })
  .superRefine((q, ctx) => {
    if (q.period !== 'custom') return;
    if (!q.from || !q.to) {
      ctx.addIssue({ code: 'custom', path: ['from'], message: 'from e to são obrigatórios com period=custom' });
      return;
    }
    const days = daysBetween(q.from, q.to) + 1;
    if (days < 1) ctx.addIssue({ code: 'custom', path: ['to'], message: 'to deve ser igual ou posterior a from' });
    else if (days > MAX_CUSTOM_DAYS)
      ctx.addIssue({ code: 'custom', path: ['to'], message: `período máximo de ${MAX_CUSTOM_DAYS} dias` });
  });
export type PeriodParams = z.infer<typeof PeriodQuery>;

export interface PeriodRange {
  period: PeriodParams['period'];
  from: string;
  to: string;
  timezone: typeof TIMEZONE;
}

const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY;
const shift = (date: string, days: number) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);

/** Data de hoje no fuso de São Paulo (YYYY-MM-DD). */
export const todayInSaoPaulo = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE }).format(now);

/** Intervalo de dias inclusivo; os limites em timestamptz são calculados no SQL com o mesmo fuso. */
export function resolvePeriod(q: PeriodParams, now = new Date()): PeriodRange {
  const today = todayInSaoPaulo(now);
  const back = { today: 0, '7d': 6, '30d': 29 } as const;
  const [from, to] = q.period === 'custom' ? [q.from!, q.to!] : [shift(today, -back[q.period]), today];
  return { period: q.period, from, to, timezone: TIMEZONE };
}
