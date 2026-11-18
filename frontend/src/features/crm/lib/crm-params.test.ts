import { describe, expect, it } from 'vitest';
import {
  customDays,
  inPeriod,
  parsePeriod,
  periodBounds,
  periodDays,
} from '@/features/dashboard/lib/period';
import { crmHref, parseCrmParams } from './crm-params';

const q = (s: string) => new URLSearchParams(s);

describe('período na URL (Dashboard e CRM)', () => {
  const now = new Date('2026-11-18T01:30:00Z'); // 17/11 22:30 em São Paulo

  it('lê presets e custom válido; inválido vira null (quem chama aplica o padrão)', () => {
    expect(parsePeriod(q('period=30d'))).toEqual({ period: '30d' });
    expect(parsePeriod(q('period=custom&from=2026-03-01&to=2026-03-07'))).toEqual({
      period: 'custom',
      from: '2026-03-01',
      to: '2026-03-07',
    });
    expect(parsePeriod(q('period=custom&from=2026-03-07&to=2026-03-01'))).toBeNull();
    expect(parsePeriod(q('period=ontem'))).toBeNull();
    expect(parsePeriod(q(''))).toBeNull();
    expect(customDays('2025-01-01', '2026-01-01')).toBe(366);
    expect(customDays('2025-01-01', '2026-01-02')).toBeNull();
  });

  it('limites no fuso de São Paulo, como o backend', () => {
    expect(periodBounds({ period: 'today' }, now)).toEqual({
      from: '2026-11-17',
      to: '2026-11-17',
    });
    expect(periodDays({ period: '7d' }, now)).toHaveLength(7);
    expect(inPeriod('2026-11-18T02:59:00Z', { period: 'today' }, now)).toBe(true); // 23:59 SP
    expect(inPeriod('2026-11-17T02:59:00Z', { period: 'today' }, now)).toBe(false); // 16/11 SP
  });
});

describe('parâmetros do CRM', () => {
  it('stage sem view abre oportunidades; valores desconhecidos são ignorados', () => {
    expect(parseCrmParams(q('stage=WON&period=7d'))).toMatchObject({
      view: 'opportunities',
      stage: 'WON',
      period: { period: '7d' },
    });
    expect(parseCrmParams(q('status=NEW&view=table&tag=vip'))).toMatchObject({
      view: 'table',
      status: 'NEW',
      tag: 'vip',
      stage: null,
    });
    expect(parseCrmParams(q('status=XYZ&view=pizza&stage=nope'))).toMatchObject({
      view: 'kanban',
      status: null,
      stage: null,
    });
  });

  it('links do Dashboard e ida e volta URL → filtros → URL', () => {
    expect(crmHref({ view: 'opportunities', stage: 'open' })).toBe(
      '/crm?view=opportunities&stage=open',
    );
    expect(crmHref({ stage: 'WON', period: { period: '30d' } })).toBe('/crm?stage=WON&period=30d');
    expect(crmHref({ status: 'NEW' })).toBe('/crm?status=NEW');
    expect(crmHref({ view: 'kanban' })).toBe('/crm');
    for (const s of [
      'view=opportunities&stage=open',
      'view=table&status=WON&tag=vip&period=custom&from=2026-03-01&to=2026-03-07&lead=abc',
      'view=kanban&stage=WON',
    ])
      expect(crmHref(parseCrmParams(q(s)))).toBe(`/crm?${s}`);
  });
});
