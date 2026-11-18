import { describe, expect, it } from 'vitest';

import { PeriodQuery, resolvePeriod, todayInSaoPaulo } from './period';

describe('período do analytics (FR-ANALYTICS-001)', () => {
  // 2026-11-18 01:30Z = 2026-11-17 22:30 em São Paulo (UTC-3)
  const now = new Date('2026-11-18T01:30:00Z');

  it('"hoje" segue o fuso America/Sao_Paulo, não UTC', () => {
    expect(todayInSaoPaulo(now)).toBe('2026-11-17');
    expect(resolvePeriod(PeriodQuery.parse({ period: 'today' }), now)).toEqual({
      period: 'today',
      from: '2026-11-17',
      to: '2026-11-17',
      timezone: 'America/Sao_Paulo',
    });
  });

  it('7d (padrão) e 30d incluem hoje', () => {
    expect(resolvePeriod(PeriodQuery.parse({}), now)).toMatchObject({
      period: '7d',
      from: '2026-11-11',
      to: '2026-11-17',
    });
    expect(resolvePeriod(PeriodQuery.parse({ period: '30d' }), now)).toMatchObject({ from: '2026-10-19' });
  });

  it('custom exige from/to, ordem válida e no máximo 366 dias', () => {
    expect(PeriodQuery.safeParse({ period: 'custom' }).success).toBe(false);
    expect(PeriodQuery.safeParse({ period: 'custom', from: '2026-02-30', to: '2026-03-01' }).success).toBe(false);
    expect(PeriodQuery.safeParse({ period: 'custom', from: '2026-11-10', to: '2026-11-09' }).success).toBe(false);
    expect(PeriodQuery.safeParse({ period: 'custom', from: '2025-01-01', to: '2026-01-01' }).success).toBe(true); // 366
    expect(PeriodQuery.safeParse({ period: 'custom', from: '2025-01-01', to: '2026-01-02' }).success).toBe(false); // 367
    expect(PeriodQuery.safeParse({ period: 'ontem' }).success).toBe(false);
    const custom = PeriodQuery.parse({ period: 'custom', from: '2026-11-01', to: '2026-11-05' });
    expect(resolvePeriod(custom, now)).toMatchObject({ from: '2026-11-01', to: '2026-11-05' });
  });
});
