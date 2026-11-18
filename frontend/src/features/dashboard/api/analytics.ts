import { z } from 'zod';
import { parseWire } from '@/lib/api/adapters';
import { apiFetch } from '@/lib/api/client';
import { LEAD_STATUSES } from '@/lib/api/contracts';
import { isApiError } from '@/lib/api/errors';
import { mockDelay } from '@/lib/api/mock';
import { routeNotInContract } from '@/lib/api/pending';
import { isMock } from '@/lib/env';
import { type Period, periodQuery } from '../lib/period';
import { mockBreakdowns, mockFunnel, mockTimeseries } from '../mocks/analytics';

// Formatos de openapi.backend.v1.yaml (PeriodRange, DailyPoint e respostas de /v1/analytics/*).
const periodRange = z.object({
  period: z.enum(['today', '7d', '30d', 'custom']),
  from: z.string(),
  to: z.string(),
  timezone: z.string(),
});
const dailyPoint = z.object({
  date: z.string(),
  count: z.number(),
  value: z.number().nullish(),
});
const leadStatus = z.enum(LEAD_STATUSES);
const stock = z.array(z.object({ status: leadStatus, count: z.number() }));

export const analyticsWire = {
  timeseries: z.object({
    period: periodRange,
    series: z.object({
      leads_created: z.array(dailyPoint),
      conversations_started: z.array(dailyPoint),
      deals_won: z.array(dailyPoint),
    }),
  }),
  funnel: z.object({
    period: periodRange,
    current_stock: stock,
    conversions: z.array(
      z.object({
        from_status: leadStatus,
        to_status: leadStatus,
        entered: z.number(),
        advanced: z.number(),
        rate: z.number().nullable(),
      }),
    ),
  }),
  breakdowns: z.object({
    period: periodRange,
    leads_by_status: stock,
    opportunities_by_niche: z.array(z.object({ niche: z.string().nullable(), count: z.number() })),
    proposal_value_by_stage: z.array(
      z.object({ stage: z.string(), amount: z.number(), currency: z.string() }),
    ),
  }),
};
export type Timeseries = z.infer<typeof analyticsWire.timeseries>;
export type Funnel = z.infer<typeof analyticsWire.funnel>;
export type Breakdowns = z.infer<typeof analyticsWire.breakdowns>;

/** Backend ainda sem a rota (versão antiga rodando): "ainda não disponível", não erro vermelho. */
async function get<K extends keyof typeof analyticsWire>(
  route: K,
  p: Period,
  what: string,
): Promise<z.infer<(typeof analyticsWire)[K]>> {
  try {
    const raw = await apiFetch<unknown>(`/v1/analytics/${route}`, { query: periodQuery(p) });
    return parseWire(analyticsWire[route], raw, what) as z.infer<(typeof analyticsWire)[K]>;
  } catch (error) {
    if (isApiError(error) && error.status === 404 && error.code === 'NOT_FOUND')
      return routeNotInContract(what);
    throw error;
  }
}

/** GET /v1/analytics/timeseries (FR-ANALYTICS-001). */
export const getTimeseries = (p: Period) =>
  isMock() ? mockDelay(() => mockTimeseries(p)) : get('timeseries', p, 'A série diária');

/** GET /v1/analytics/funnel (FR-ANALYTICS-001). */
export const getFunnel = (p: Period) =>
  isMock() ? mockDelay(() => mockFunnel(p)) : get('funnel', p, 'O funil');

/** GET /v1/analytics/breakdowns (FR-ANALYTICS-001). */
export const getBreakdowns = (p: Period) =>
  isMock() ? mockDelay(() => mockBreakdowns(p)) : get('breakdowns', p, 'As distribuições');
