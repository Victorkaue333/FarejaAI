import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@fareja/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, fakeServer, flushRedis, healthyAi, login, seedLead, seedOrg } from './helpers';

/** T-ANALYTICS-001: séries, funil e distribuições agregados no SQL, por organização, fuso America/Sao_Paulo. */
let app: INestApplication;
let db: PrismaClient;
let server: any;
let ai: Awaited<ReturnType<typeof fakeServer>>;
let A: Awaited<ReturnType<typeof seedOrg>>;
let B: Awaited<ReturnType<typeof seedOrg>>;
type Client = Awaited<ReturnType<typeof login>>;
let viewerA: Client;

const at = (iso: string) => new Date(iso);
const custom = (from: string, to: string) => `period=custom&from=${from}&to=${to}`;

async function leadAt(organizationId: string, createdAt: string, status: any = 'NEW') {
  const { lead, company } = await seedLead(db, organizationId, { status });
  await db.lead.update({ where: { id: lead.id }, data: { createdAt: at(createdAt) } });
  return { lead, company };
}
const history = (organizationId: string, leadId: string, toValue: string, createdAt: string, opportunityId?: string) =>
  db.stageHistory.create({
    data: {
      organizationId,
      leadId,
      opportunityId: opportunityId ?? null,
      kind: opportunityId ? 'OPPORTUNITY_STAGE' : 'LEAD_STATUS',
      toValue,
      createdAt: at(createdAt),
    },
  });

beforeAll(async () => {
  await flushRedis();
  ai = await fakeServer(healthyAi);
  ({ app, db, server } = await bootApp({ AI_ENGINE_URL: ai.url }));
  A = await seedOrg(db, ['owner', 'viewer']);
  B = await seedOrg(db, ['owner']);
  viewerA = await login(server, A.users.viewer.email);
});
afterAll(async () => {
  await app.close();
  await ai.close();
});

describe('GET /v1/analytics/timeseries', () => {
  it('conta por dia no fuso de São Paulo, zera dias vazios e isola a organização', async () => {
    await leadAt(A.org.id, '2026-03-02T15:00:00Z'); // 02/03 12:00 SP
    await leadAt(A.org.id, '2026-03-02T02:30:00Z'); // 01/03 23:30 SP (ainda dia 1)
    await leadAt(A.org.id, '2026-03-08T02:30:00Z'); // 07/03 23:30 SP (último dia, entra)
    await leadAt(A.org.id, '2026-03-08T03:30:00Z'); // 08/03 00:30 SP (fora)
    await leadAt(B.org.id, '2026-03-02T15:00:00Z'); // outra organização
    const { lead } = await leadAt(A.org.id, '2026-02-01T12:00:00Z', 'PROPOSAL');
    await db.conversation.create({
      data: {
        organizationId: A.org.id,
        leadId: lead.id,
        channel: 'SIMULATED',
        isSimulated: true,
        createdAt: at('2026-03-03T15:00:00Z'),
      },
    });
    const opp = (
      stage: any,
      expectedValue: number | null,
      closedAt: string,
      organizationId = A.org.id,
      leadId = lead.id,
    ) =>
      db.opportunity.create({
        data: { organizationId, leadId, title: 'Oportunidade', stage, expectedValue, closedAt: at(closedAt) },
      });
    await opp('WON', 1500.5, '2026-03-05T15:00:00Z');
    await opp('WON', null, '2026-03-05T18:00:00Z');
    await opp('LOST', 900, '2026-03-05T15:00:00Z');
    const { lead: leadB } = await leadAt(B.org.id, '2026-02-01T12:00:00Z', 'PROPOSAL');
    await opp('WON', 7000, '2026-03-05T15:00:00Z', B.org.id, leadB.id);

    const res = await viewerA.get(`/v1/analytics/timeseries?${custom('2026-03-01', '2026-03-07')}`);
    expect(res.status).toBe(200);
    expect(res.body.period).toEqual({
      period: 'custom',
      from: '2026-03-01',
      to: '2026-03-07',
      timezone: 'America/Sao_Paulo',
    });
    const counts = (k: string) => res.body.series[k].map((p: { count: number }) => p.count);
    expect(res.body.series.leads_created.map((p: { date: string }) => p.date)).toEqual([
      '2026-03-01',
      '2026-03-02',
      '2026-03-03',
      '2026-03-04',
      '2026-03-05',
      '2026-03-06',
      '2026-03-07',
    ]);
    expect(counts('leads_created')).toEqual([1, 1, 0, 0, 0, 0, 1]);
    expect(counts('conversations_started')).toEqual([0, 0, 1, 0, 0, 0, 0]);
    expect(res.body.series.deals_won[4]).toEqual({ date: '2026-03-05', count: 2, value: 1500.5 });
    expect(counts('deals_won')).toEqual([0, 0, 0, 0, 2, 0, 0]);
    expect(res.body.series.deals_won[0].value).toBe(0);
  });

  it('padrão 7d termina hoje (São Paulo) com 7 pontos; hoje = 1 ponto', async () => {
    const week = await viewerA.get('/v1/analytics/timeseries');
    expect(week.status).toBe(200);
    expect(week.body.period.period).toBe('7d');
    expect(week.body.series.leads_created).toHaveLength(7);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    expect(week.body.period.to).toBe(today);
    const t = await viewerA.get('/v1/analytics/timeseries?period=today');
    expect(t.body.series.deals_won).toHaveLength(1);
    expect((await viewerA.get('/v1/analytics/timeseries?period=30d')).body.series.leads_created).toHaveLength(30);
  });

  it('valida o período: custom sem datas, invertido, > 366 dias ou period desconhecido → 422', async () => {
    for (const qs of [
      'period=custom',
      'period=custom&from=2026-03-01',
      custom('2026-03-10', '2026-03-01'),
      custom('2025-01-01', '2026-01-02'),
      custom('2026-02-30', '2026-03-01'),
      'period=ontem',
    ]) {
      for (const route of ['timeseries', 'funnel', 'breakdowns']) {
        const res = await viewerA.get(`/v1/analytics/${route}?${qs}`);
        expect(res.status, `${route}?${qs}`).toBe(422);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      }
    }
    expect((await viewerA.get(`/v1/analytics/timeseries?${custom('2025-01-01', '2026-01-01')}`)).status).toBe(200);
  });
});

describe('GET /v1/analytics/funnel', () => {
  it('estoque atual independe do período; conversões vêm só do stage_history LEAD_STATUS no período', async () => {
    const F = await seedOrg(db, ['owner', 'viewer']);
    const viewerF = await login(server, F.users.viewer.email);
    const { lead: x } = await seedLead(db, F.org.id, { status: 'QUALIFIED' });
    const { lead: y } = await seedLead(db, F.org.id, { status: 'RESEARCHED' });
    const { lead: z } = await seedLead(db, F.org.id, { status: 'NEW' });
    await history(F.org.id, x.id, 'NEW', '2026-04-02T12:00:00Z');
    await history(F.org.id, x.id, 'RESEARCHED', '2026-04-03T12:00:00Z');
    await history(F.org.id, x.id, 'QUALIFIED', '2026-04-04T12:00:00Z');
    await history(F.org.id, y.id, 'NEW', '2026-03-25T12:00:00Z'); // antes do período
    await history(F.org.id, y.id, 'RESEARCHED', '2026-04-02T12:00:00Z');
    await history(F.org.id, z.id, 'NEW', '2026-04-05T12:00:00Z');
    // Estágio de oportunidade reaproveita valores (INTERESTED) e não pode contar no funil de leads.
    const o = await db.opportunity.create({ data: { organizationId: F.org.id, leadId: x.id, title: 'Oportunidade' } });
    await history(F.org.id, x.id, 'INTERESTED', '2026-04-05T12:00:00Z', o.id);
    // Outra organização com o mesmo caminho: não pode vazar.
    const { lead: b } = await seedLead(db, B.org.id);
    await history(B.org.id, b.id, 'NEW', '2026-04-02T12:00:00Z');
    await history(B.org.id, b.id, 'RESEARCHED', '2026-04-03T12:00:00Z');

    const res = await viewerF.get(`/v1/analytics/funnel?${custom('2026-04-01', '2026-04-10')}`);
    expect(res.status).toBe(200);
    expect(res.body.current_stock).toHaveLength(11);
    expect(res.body.current_stock.slice(0, 4)).toEqual([
      { status: 'NEW', count: 1 },
      { status: 'RESEARCHED', count: 1 },
      { status: 'QUALIFIED', count: 1 },
      { status: 'CONTACT_ALLOWED', count: 0 },
    ]);
    const conv = res.body.conversions as {
      from_status: string;
      to_status: string;
      entered: number;
      advanced: number;
      rate: number | null;
    }[];
    expect(conv.map((c) => `${c.from_status}>${c.to_status}`)).toEqual([
      'NEW>RESEARCHED',
      'RESEARCHED>QUALIFIED',
      'QUALIFIED>CONTACT_ALLOWED',
      'CONTACT_ALLOWED>CONTACTED',
      'CONTACTED>REPLIED',
      'REPLIED>INTERESTED',
      'INTERESTED>PROPOSAL',
      'PROPOSAL>WON',
    ]);
    expect(conv[0]).toMatchObject({ entered: 2, advanced: 1, rate: 0.5 });
    expect(conv[1]).toMatchObject({ entered: 2, advanced: 1, rate: 0.5 });
    expect(conv[2]).toMatchObject({ entered: 1, advanced: 0, rate: 0 });
    expect(conv[3]).toMatchObject({ entered: 0, advanced: 0, rate: null });
    expect(conv[6]).toMatchObject({ entered: 0, advanced: 0, rate: null });

    // Período sem histórico: o estoque continua igual; conversões zeradas com taxa null.
    const empty = await viewerF.get(`/v1/analytics/funnel?${custom('2026-01-01', '2026-01-31')}`);
    expect(empty.body.current_stock).toEqual(res.body.current_stock);
    expect(
      empty.body.conversions.every((c: { entered: number; rate: null }) => c.entered === 0 && c.rate === null),
    ).toBe(true);
  });
});

describe('GET /v1/analytics/breakdowns', () => {
  it('nicho (segmento da busca → tipo da Google no prazo → null), valor da última proposta por etapa', async () => {
    const F = await seedOrg(db, ['owner', 'viewer']);
    const viewerF = await login(server, F.users.viewer.email);
    const owner = F.users.owner.id;
    const run = await db.searchRun.create({
      data: {
        organizationId: F.org.id,
        segment: 'Padarias',
        city: 'Cidade Fictícia',
        radiusM: 1000,
        maxCalls: 1,
        callsPlanned: 1,
        sku: 'test',
        fieldMask: [],
        estimateExpiresAt: new Date(),
      },
    });
    const { lead: l1 } = await seedLead(db, F.org.id, { status: 'PROPOSAL' });
    await db.lead.update({ where: { id: l1.id }, data: { importedFromRunId: run.id } });
    const { lead: l2, company: c2 } = await seedLead(db, F.org.id, { status: 'INTERESTED' });
    await db.company.update({ where: { id: c2.id }, data: { types: ['point_of_interest', 'restaurant'] } });
    const { lead: l3, company: c3 } = await seedLead(db, F.org.id, { status: 'INTERESTED' });
    await db.company.update({
      where: { id: c3.id },
      data: { types: ['bakery'], expiresAt: new Date(Date.now() - 1000) }, // conteúdo da Google vencido
    });
    const opp = (leadId: string, stage: any, createdAt: string) =>
      db.opportunity.create({
        data: { organizationId: F.org.id, leadId, title: 'Oportunidade', stage, createdAt: at(createdAt) },
      });
    const o1 = await opp(l1.id, 'PROPOSAL', '2026-05-10T12:00:00Z');
    const o2 = await opp(l2.id, 'INTERESTED', '2026-05-11T12:00:00Z');
    await opp(l3.id, 'INTERESTED', '2026-05-12T12:00:00Z');
    await opp(l3.id, 'INTERESTED', '2026-04-01T12:00:00Z'); // fora do período
    const proposal = (opportunityId: string, amount: number, createdAt: string, status: any = 'SENT') =>
      db.proposal.create({
        data: {
          organizationId: F.org.id,
          opportunityId,
          title: 'Proposta',
          amount,
          status,
          createdByUserId: owner,
          createdAt: at(createdAt),
        },
      });
    await proposal(o1.id, 1000, '2026-05-10T13:00:00Z');
    await proposal(o1.id, 2000, '2026-05-15T13:00:00Z'); // a última vale
    await proposal(o2.id, 500, '2026-05-12T13:00:00Z', 'REJECTED');
    await proposal(o2.id, 800, '2026-04-02T13:00:00Z'); // fora do período

    const res = await viewerF.get(`/v1/analytics/breakdowns?${custom('2026-05-01', '2026-05-31')}`);
    expect(res.status).toBe(200);
    expect(res.body.period.from).toBe('2026-05-01');
    expect(res.body.leads_by_status).toHaveLength(11);
    expect(res.body.leads_by_status.find((r: { status: string }) => r.status === 'INTERESTED').count).toBe(2);
    expect(res.body.opportunities_by_niche).toEqual(
      expect.arrayContaining([
        { niche: 'Padarias', count: 1 },
        { niche: 'restaurant', count: 1 },
        { niche: null, count: 1 },
      ]),
    );
    expect(res.body.opportunities_by_niche).toHaveLength(3);
    expect(res.body.proposal_value_by_stage).toEqual([{ stage: 'PROPOSAL', amount: 2000, currency: 'BRL' }]);

    // Isolamento: a outra organização não enxerga nada disso.
    const salesB = await login(server, B.users.owner.email);
    const other = await salesB.get(`/v1/analytics/breakdowns?${custom('2026-05-01', '2026-05-31')}`);
    expect(other.body.opportunities_by_niche).toEqual([]);
    expect(other.body.proposal_value_by_stage).toEqual([]);
  });
});
