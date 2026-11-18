import { LEAD_STATUSES } from '@/lib/api/contracts';
import { mockLeads, mockOpportunities } from '@/features/crm/mocks/leads';
import { opportunityStageOf } from '@/features/crm/lib/crm-params';
import { type Period, periodBounds, periodDays } from '../lib/period';
import type { Breakdowns, Funnel, Timeseries } from '../api/analytics';

/**
 * Dados FICTÍCIOS no formato de /v1/analytics/* (modo mock). Estoque e distribuições derivam dos
 * mesmos leads/oportunidades fictícios do CRM, para os números baterem entre as telas; séries e
 * conversões são determinísticas por data (mesmo dia → mesmo valor em qualquer período).
 */
// FNV-1a: datas vizinhas dão valores bem diferentes (sem tendência artificial)
const hash = (s: string) =>
  [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
const noise = (day: string, salt: string, max: number) => hash(day + salt) % (max + 1);

const range = (p: Period) => ({
  period: p.period,
  ...periodBounds(p),
  timezone: 'America/Sao_Paulo',
});

export function mockTimeseries(p: Period): Timeseries {
  const days = periodDays(p);
  return {
    period: range(p),
    series: {
      leads_created: days.map((date) => ({ date, count: 6 + noise(date, 'l', 14) })),
      conversations_started: days.map((date) => ({ date, count: 1 + noise(date, 'c', 6) })),
      deals_won: days.map((date) => {
        const count = noise(date, 'w', 9) > 6 ? 1 : 0;
        return { date, count, value: count ? 2500 + noise(date, 'v', 10) * 500 : 0 };
      }),
    },
  };
}

const stock = () =>
  LEAD_STATUSES.map((status) => ({
    status,
    count: mockLeads.filter((l) => l.status === status).length,
  }));

const FUNNEL = LEAD_STATUSES.slice(0, LEAD_STATUSES.indexOf('WON') + 1);

export function mockFunnel(p: Period): Funnel {
  const n = periodDays(p).length;
  return {
    period: range(p),
    current_stock: stock(),
    conversions: FUNNEL.slice(0, -1).map((from, i) => {
      // entradas caem ao longo do funil; hoje pode não ter nenhuma (taxa null)
      const e = p.period === 'today' && i > 3 ? 0 : Math.round((n * 1.6) / (1 + i * 0.5));
      const advanced = Math.round(e * (0.35 + (hash(from) % 40) / 100));
      return {
        from_status: from,
        to_status: FUNNEL[i + 1]!,
        entered: e,
        advanced,
        rate: e === 0 ? null : advanced / e,
      };
    }),
  };
}

export function mockBreakdowns(p: Period): Breakdowns {
  const niches = new Map<string | null, number>();
  for (const o of mockOpportunities) {
    const key = o.lead.niche === 'Sem categoria' ? null : o.lead.niche;
    niches.set(key, (niches.get(key) ?? 0) + 1);
  }
  const byStage = new Map<string, number>();
  for (const o of mockOpportunities) {
    if (!o.value_amount) continue;
    const stage = opportunityStageOf(o);
    byStage.set(stage, (byStage.get(stage) ?? 0) + o.value_amount);
  }
  return {
    period: range(p),
    leads_by_status: stock(),
    opportunities_by_niche: [...niches]
      .map(([niche, count]) => ({ niche, count }))
      .sort((a, b) => b.count - a.count),
    proposal_value_by_stage: [...byStage].map(([stage, amount]) => ({
      stage,
      amount,
      currency: 'BRL',
    })),
  };
}
