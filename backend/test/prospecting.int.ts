import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@fareja/database';
import type { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { loadConfig } from '../src/config/env';
import type { FakePlacesClient } from '../src/infra/google-places/fake-places.client';
import { PLACES_CLIENT } from '../src/infra/google-places/places.client';
import { JOBS_QUEUE, JobRegistry } from '../src/infra/queue/queue.module';
import { ProspectingService } from '../src/modules/prospecting/prospecting.service';
import { JobsProcessor } from '../src/worker.module';
import { bootApp, fakeServer, flushRedis, healthyAi, key, login, seedOrg } from './helpers';

/**
 * FR-PROS-001..006, FR-LEAD-001/005 (T-LEAD-005). Places sempre simulada (GOOGLE_PLACES_API_KEY vazia):
 * nenhuma chamada real ao Google. Cada cenário usa uma organização nova.
 */
let app: INestApplication;
let db: PrismaClient;
let server: any;
let ai: Awaited<ReturnType<typeof fakeServer>>;
let places: FakePlacesClient;
let processor: JobsProcessor;
type Client = Awaited<ReturnType<typeof login>>;

const BOA_MASSA = 'sim_padaria_boa_massa';
const PAO_QUENTE = 'sim_padaria_pao_quente';
const TRIGO = 'sim_panificadora_trigo_dourado';
const NAVALHA = 'sim_barbearia_navalha_de_ouro';
const NAVALHA_2 = 'sim_barbearia_navalha_de_ouro_2';

beforeAll(async () => {
  await flushRedis();
  ai = await fakeServer(healthyAi);
  ({ app, db, server } = await bootApp({
    AI_ENGINE_URL: ai.url,
    GOOGLE_PLACES_API_KEY: '',
    PROSPECTING_MAX_CALLS_PER_SEARCH: '21',
    PROSPECTING_DAILY_CALL_LIMIT: '100000',
  }));
  places = app.get(PLACES_CLIENT);
  processor = new JobsProcessor(app.get(JobRegistry));
});
afterAll(async () => {
  await app.close();
  await ai.close();
});

async function newOrg() {
  const o = await seedOrg(db);
  const [sales, viewer, admin] = await Promise.all([
    login(server, o.users.sales.email),
    login(server, o.users.viewer.email),
    login(server, o.users.admin.email),
  ]);
  return { ...o, sales, viewer, admin };
}
type Org = Awaited<ReturnType<typeof newOrg>>;

async function confirm(c: Client, segment: string, city: string, maxCalls = 21) {
  const est = await c.post('/v1/prospecting/estimates', { segment, city, radius_m: 5000, max_calls: maxCalls });
  expect(est.status).toBe(200);
  expect(est.body.simulated).toBe(true);
  const run = await c.post('/v1/prospecting/searches', { estimate_id: est.body.estimate_id }, key());
  expect(run.status).toBe(202);
  expect(run.body).toMatchObject({
    id: est.body.estimate_id,
    estimate_id: est.body.estimate_id,
    status: 'QUEUED',
    simulated: true,
  });
  return run.body.id as string;
}
const execute = (organizationId: string, runId: string) =>
  processor.process({ name: 'prospecting.run', data: { organizationId, runId } } as never) as Promise<any>;
async function search(o: Org, segment: string, city: string) {
  const runId = await confirm(o.sales, segment, city);
  const done = await execute(o.org.id, runId);
  expect(done.status).toBe('COMPLETED');
  return runId;
}
async function view(c: Client, runId: string, v: 'new' | 'previous' | 'uncertain' = 'new') {
  const res = await c.get(`/v1/prospecting/searches/${runId}/candidates?view=${v}`);
  expect(res.status).toBe(200);
  return res.body as { items: any[]; counts: any };
}
const ids = (page: { items: { place_id: string }[] }) => page.items.map((i) => i.place_id).sort();
const find = (page: { items: any[] }, placeId: string) => page.items.find((i) => i.place_id === placeId);
async function importPlaces(c: Client, runId: string, placeIds: string[]) {
  const res = await c.post(`/v1/prospecting/searches/${runId}/import`, { place_ids: placeIds }, key());
  expect(res.status).toBe(200);
  // `leads` (lead de cada empresa) é conferido no teste de dedup; aqui só as contagens.
  const { created, duplicates } = res.body as { created: number; duplicates: number };
  return { created, duplicates };
}
const leadOf = (organizationId: string, placeId: string) =>
  db.lead.findFirstOrThrow({ where: { organizationId, company: { placeId } } });

describe('estimativa e execução (FR-PROS-001/002)', () => {
  it('estimativa sem chamar o Google: chamadas planejadas, SKU, field mask, custo e orçamento', async () => {
    const o = await newOrg();
    const spy = vi.spyOn(places, 'searchText');
    const geo = vi.spyOn(places, 'geocode');
    const est = await o.sales.post('/v1/prospecting/estimates', {
      segment: 'padaria',
      city: 'Recife',
      radius_m: 5000,
      max_calls: 21,
    });
    expect(est.status).toBe(200);
    expect(est.body).toMatchObject({
      calls_planned: 21,
      sku: 'Text Search Pro',
      estimated_cost: null,
      daily_budget_remaining_calls: 100000,
      request: { segment: 'padaria', city: 'Recife', radius_m: 5000, max_calls: 21 },
    });
    expect(est.body.field_mask).toContain('places.id');
    expect(est.body.field_mask).not.toContain('places.websiteUri');
    expect(spy).not.toHaveBeenCalled();
    expect(geo).not.toHaveBeenCalled();
    spy.mockRestore();
    geo.mockRestore();

    await db.appSettings.update({
      where: { organizationId: o.org.id },
      data: {
        placesPriceTable: { currency: 'USD', per_1000: { 'Text Search Pro': 32 } },
        placesPriceTableVersion: 'tabela-teste-1',
        maxCallsPerSearch: 5,
      },
    });
    const priced = await o.sales.post('/v1/prospecting/estimates', {
      segment: 'padaria',
      city: 'Recife',
      radius_m: 5000,
      max_calls: 21,
    });
    expect(priced.body).toMatchObject({
      calls_planned: 5,
      estimated_cost: { amount: 0.16, currency: 'USD', price_table_version: 'tabela-teste-1' },
    });
  });

  it('validação, papel e estimativa inválida/expirada/reusada', async () => {
    const o = await newOrg();
    const bad = await o.sales.post('/v1/prospecting/estimates', {
      segment: 'x',
      city: 'Recife',
      radius_m: 100,
      max_calls: 30,
    });
    expect(bad.status).toBe(422);
    expect(
      (
        await o.viewer.post('/v1/prospecting/estimates', {
          segment: 'padaria',
          city: 'Recife',
          radius_m: 5000,
          max_calls: 3,
        })
      ).status,
    ).toBe(403);
    const est = await o.sales.post('/v1/prospecting/estimates', {
      segment: 'padaria',
      city: 'Recife',
      radius_m: 5000,
      max_calls: 3,
    });
    expect((await o.sales.post('/v1/prospecting/searches', { estimate_id: est.body.estimate_id })).status).toBe(400);
    // Estimativa não confirmada não aparece como execução.
    expect((await o.sales.get(`/v1/prospecting/searches/${est.body.estimate_id}`)).status).toBe(404);
    const k = key();
    const first = await o.sales.post('/v1/prospecting/searches', { estimate_id: est.body.estimate_id }, k);
    expect(first.status).toBe(202);
    const replay = await o.sales.post('/v1/prospecting/searches', { estimate_id: est.body.estimate_id }, k);
    expect(replay.status).toBe(202);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    const again = await o.sales.post('/v1/prospecting/searches', { estimate_id: est.body.estimate_id }, key());
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('ESTIMATE_ALREADY_USED');
    const old = await o.sales.post('/v1/prospecting/estimates', {
      segment: 'padaria',
      city: 'Recife',
      radius_m: 5000,
      max_calls: 3,
    });
    await db.searchRun.update({
      where: { id: old.body.estimate_id },
      data: { estimateExpiresAt: new Date(Date.now() - 1000) },
    });
    const expired = await o.sales.post('/v1/prospecting/searches', { estimate_id: old.body.estimate_id }, key());
    expect(expired.status).toBe(409);
    expect(expired.body.code).toBe('ESTIMATE_EXPIRED');
    const list = await o.viewer.get('/v1/prospecting/searches');
    expect(list.status).toBe(200);
    expect(list.body.items.map((r: { id: string }) => r.id)).toEqual([first.body.id]);
  });

  it('execução: grade, proveniência simulada, contagens e reexecução do job idempotente', async () => {
    const o = await newOrg();
    const runId = await confirm(o.sales, 'padaria', 'Recife');
    const done = await execute(o.org.id, runId);
    // Fake: 1 geocode + 7 pontos × 1 página; os 7 pontos devolvem as mesmas 3 empresas.
    expect(done).toMatchObject({
      status: 'COMPLETED',
      calls_made: 8,
      candidates_count: 3,
      new_count: 3,
      filtered_count: 0,
    });
    expect(await execute(o.org.id, runId)).toEqual({ skipped: true });
    const page = await view(o.viewer, runId);
    expect(ids(page)).toEqual([BOA_MASSA, TRIGO, PAO_QUENTE].sort());
    const c = find(page, BOA_MASSA);
    expect(c).toMatchObject({
      source: 'google_places',
      display_name: 'Padaria Boa Massa (fictícia)',
      details: null,
      signals: { has_website: null, website_is_social_only: null, has_phone: null, website_reachable: null },
      score: 0,
      score_is_provisional: true,
      simulated: true,
      rules_version: 'score-v1',
      prospecting_status: 'NEW',
      exclusion_reason: null,
      match: { method: 'NONE', confidence: 'NONE', matched_company_id: null },
    });
    expect(c.fields_requested).toContain('places.id');
    // Forma do contrato LeadCandidate: obrigatórios presentes e nenhuma propriedade extra.
    const schema = JSON.parse(
      readFileSync(join(__dirname, '../../docs/contracts/schemas/LeadCandidate.schema.json'), 'utf8'),
    ) as { required: string[]; properties: Record<string, unknown> };
    for (const k of schema.required) expect(c).toHaveProperty(k);
    expect(Object.keys(c).filter((k) => !(k in schema.properties))).toEqual([]);
    expect(page.counts).toEqual({ new: 3, previous: 0, uncertain: 0, previous_by_reason: {} });
    const sources = await db.leadSource.findMany({ where: { organizationId: o.org.id, searchRunId: runId } });
    expect(sources).toHaveLength(3);
    expect(sources.every((s) => s.source === 'simulated_places' && s.fieldsRequested.includes('places.id'))).toBe(true);
    const run = await o.viewer.get(`/v1/prospecting/searches/${runId}`);
    expect(run.body).toMatchObject({
      status: 'COMPLETED',
      new_count: 3,
      uncertain_count: 0,
      filtered_by_reason: {},
      simulated: true,
    });
    expect(run.body.finished_at).toBeTruthy();
    expect(done.simulated).toBe(true);
    // simulated vem do registro da confirmação (histórico), não da configuração atual: execução real antiga.
    const real = await db.searchRun.create({
      data: {
        organizationId: o.org.id,
        segment: 'padaria',
        city: 'Recife',
        radiusM: 5000,
        maxCalls: 1,
        callsPlanned: 1,
        sku: 'Text Search Pro',
        fieldMask: [],
        estimateExpiresAt: new Date(),
        status: 'COMPLETED',
        confirmedAt: new Date(),
      },
    });
    await db.auditLog.create({
      data: {
        organizationId: o.org.id,
        action: 'prospecting.search_confirmed',
        targetType: 'search_run',
        targetId: real.id,
        payload: { simulated: false },
      },
    });
    expect((await o.viewer.get(`/v1/prospecting/searches/${real.id}`)).body.simulated).toBe(false);
    const listed = (await o.viewer.get('/v1/prospecting/searches')).body.items as { id: string; simulated: boolean }[];
    expect(listed.find((r) => r.id === real.id)?.simulated).toBe(false);
    expect(listed.find((r) => r.id === runId)?.simulated).toBe(true);
  });

  it('teto diário atingido no meio do job → BUDGET_EXCEEDED com parciais; nova execução → 429', async () => {
    const o = await newOrg();
    await db.appSettings.update({ where: { organizationId: o.org.id }, data: { dailyCallLimit: 3 } });
    const runId = await confirm(o.sales, 'padaria', 'Recife');
    const done = await execute(o.org.id, runId);
    expect(done).toMatchObject({ status: 'BUDGET_EXCEEDED', calls_made: 3, candidates_count: 3 });
    const est = await o.sales.post('/v1/prospecting/estimates', {
      segment: 'padaria',
      city: 'Recife',
      radius_m: 5000,
      max_calls: 3,
    });
    expect(est.body.daily_budget_remaining_calls).toBe(0);
    const res = await o.sales.post('/v1/prospecting/searches', { estimate_id: est.body.estimate_id }, key());
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('BUDGET_EXCEEDED');
  });

  it('teto por busca: max_calls pequeno encerra sem erro', async () => {
    const o = await newOrg();
    const runId = await confirm(o.sales, 'padaria', 'Recife', 2);
    expect(await execute(o.org.id, runId)).toMatchObject({ status: 'COMPLETED', calls_made: 2, candidates_count: 3 });
  });
});

describe('deduplicação global (FR-LEAD-005, T-LEAD-005)', () => {
  it('1. busca repetida na mesma cidade: lead salvo sai da lista padrão; histórico preservado', async () => {
    const o = await newOrg();
    const r1 = await search(o, 'padaria', 'Recife');
    expect(await importPlaces(o.sales, r1, [BOA_MASSA])).toEqual({ created: 1, duplicates: 0 });
    const r2 = await search(o, 'padaria', 'Recife');
    const fresh = await view(o.viewer, r2);
    expect(ids(fresh)).toEqual([TRIGO, PAO_QUENTE].sort());
    // Só visto antes (não trabalhado) continua novo, agora reconhecido pelo place_id.
    expect(find(fresh, PAO_QUENTE).match).toMatchObject({ method: 'PLACE_ID', confidence: 'HIGH' });
    const prev = await view(o.viewer, r2, 'previous');
    expect(ids(prev)).toEqual([BOA_MASSA]);
    expect(find(prev, BOA_MASSA)).toMatchObject({
      exclusion_reason: 'ALREADY_LEAD',
      prospecting_status: 'LEAD_SAVED',
      duplicate_of_lead_id: (await leadOf(o.org.id, BOA_MASSA)).id,
    });
    expect(fresh.counts).toEqual({ new: 2, previous: 1, uncertain: 0, previous_by_reason: { ALREADY_LEAD: 1 } });
    // Execução antiga é um retrato do momento da busca, mas o item já mostra a situação atual da empresa.
    expect(find(await view(o.viewer, r1), BOA_MASSA)).toMatchObject({
      exclusion_reason: null,
      prospecting_status: 'LEAD_SAVED',
      duplicate_of_lead_id: (await leadOf(o.org.id, BOA_MASSA)).id,
    });
    const both = await o.sales.post(
      `/v1/prospecting/searches/${r2}/import`,
      { place_ids: [BOA_MASSA, PAO_QUENTE] },
      key(),
    );
    expect(both.body).toMatchObject({ created: 1, duplicates: 1 });
    // Lead de cada empresa (novo ou já existente): a seleção vai direto para uma campanha.
    expect(Object.fromEntries(both.body.leads.map((l: any) => [l.place_id, l.lead_id]))).toEqual({
      [BOA_MASSA]: (await leadOf(o.org.id, BOA_MASSA)).id,
      [PAO_QUENTE]: (await leadOf(o.org.id, PAO_QUENTE)).id,
    });
    expect(await db.company.count({ where: { organizationId: o.org.id, placeId: BOA_MASSA } })).toBe(1);
    expect(await db.lead.count({ where: { organizationId: o.org.id } })).toBe(2);
    expect(
      await db.searchRunResult.count({ where: { organizationId: o.org.id, company: { placeId: BOA_MASSA } } }),
    ).toBe(2);
  });

  it('2. busca em outro nicho: empresa abordada não volta como nova', async () => {
    const o = await newOrg();
    const r1 = await search(o, 'padaria', 'Recife');
    await importPlaces(o.sales, r1, [BOA_MASSA]);
    await db.lead.update({ where: { id: (await leadOf(o.org.id, BOA_MASSA)).id }, data: { status: 'CONTACTED' } });
    const r2 = await search(o, 'confeitaria', 'Recife');
    expect(ids(await view(o.viewer, r2))).toEqual(['sim_confeitaria_doce_mel']);
    expect(find(await view(o.viewer, r2, 'previous'), BOA_MASSA)).toMatchObject({
      exclusion_reason: 'ALREADY_CONTACTED',
      match: { method: 'PLACE_ID', confidence: 'HIGH' },
    });
  });

  it('3. busca em outra cidade: empresa em negociação não volta como nova', async () => {
    const o = await newOrg();
    const r1 = await search(o, 'padaria', 'Recife');
    await importPlaces(o.sales, r1, [BOA_MASSA]);
    await db.lead.update({ where: { id: (await leadOf(o.org.id, BOA_MASSA)).id }, data: { status: 'INTERESTED' } });
    const r2 = await search(o, 'padaria', 'Olinda');
    expect(ids(await view(o.viewer, r2))).toEqual(['sim_padaria_sol_de_olinda']);
    const prev = await view(o.viewer, r2, 'previous');
    expect(find(prev, BOA_MASSA).exclusion_reason).toBe('IN_NEGOTIATION');
    expect(prev.counts.previous_by_reason).toEqual({ IN_NEGOTIATION: 1 });
  });

  it('4. empresa LOST: proposta recusada e outro motivo; lead e histórico intactos', async () => {
    const o = await newOrg();
    const r1 = await search(o, 'padaria', 'Recife');
    await importPlaces(o.sales, r1, [BOA_MASSA, PAO_QUENTE]);
    const lost = await leadOf(o.org.id, BOA_MASSA);
    const t1 = await o.sales.post(`/v1/leads/${lost.id}/transitions`, {
      to: 'LOST',
      reason: 'recusou a proposta',
      lost_reason: 'PROPOSAL_REJECTED',
    });
    expect(t1.status).toBe(200);
    const other = await leadOf(o.org.id, PAO_QUENTE);
    expect(
      (
        await o.sales.post(`/v1/leads/${other.id}/transitions`, {
          to: 'LOST',
          reason: 'sem interesse',
          lost_reason: 'NO_INTEREST',
        })
      ).status,
    ).toBe(200);
    const before = await db.lead.findUniqueOrThrow({ where: { id: lost.id } });
    const r2 = await search(o, 'padaria', 'Recife');
    const prev = await view(o.viewer, r2, 'previous');
    expect(find(prev, BOA_MASSA)).toMatchObject({
      exclusion_reason: 'PROPOSAL_REJECTED',
      prospecting_status: 'PROPOSAL_REJECTED',
    });
    expect(find(prev, PAO_QUENTE).exclusion_reason).toBe('ALREADY_LEAD');
    expect(ids(await view(o.viewer, r2))).toEqual([TRIGO]);
    const after = await db.lead.findUniqueOrThrow({ where: { id: lost.id } });
    expect(after).toEqual(before);
  });

  it('5. empresa convertida em cliente (WON): status comercial nunca é resetado pela nova busca', async () => {
    const o = await newOrg();
    const r1 = await search(o, 'padaria', 'Recife');
    await importPlaces(o.sales, r1, [BOA_MASSA]);
    const lead = await leadOf(o.org.id, BOA_MASSA);
    await db.lead.update({ where: { id: lead.id }, data: { status: 'PROPOSAL' } });
    expect((await o.sales.post(`/v1/leads/${lead.id}/transitions`, { to: 'WON' })).status).toBe(200);
    const company = await db.company.findFirstOrThrow({ where: { organizationId: o.org.id, placeId: BOA_MASSA } });
    expect(company.prospectingStatus).toBe('CLIENT');
    const r2 = await search(o, 'confeitaria', 'Recife');
    expect(find(await view(o.viewer, r2, 'previous'), BOA_MASSA)).toMatchObject({
      exclusion_reason: 'CLIENT',
      prospecting_status: 'CLIENT',
    });
    const after = await db.company.findUniqueOrThrow({ where: { id: company.id } });
    expect(after.prospectingStatus).toBe('CLIENT');
    expect(after.fetchedAt!.getTime()).toBeGreaterThanOrEqual(company.fetchedAt!.getTime());
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('WON');
  });

  it('6. opt-out: não contato bloqueia buscas e importação futuras enquanto a supressão estiver ativa', async () => {
    const o = await newOrg();
    const r1 = await search(o, 'padaria', 'Recife');
    await importPlaces(o.sales, r1, [BOA_MASSA]);
    const lead = await leadOf(o.org.id, BOA_MASSA);
    expect(
      (await o.sales.post(`/v1/leads/${lead.id}/transitions`, { to: 'OPTED_OUT', reason: 'pediu para sair' })).status,
    ).toBe(200);
    // Supressão da empresa inteira sem lead (pedido de não contato direto).
    const trigo = await db.company.findFirstOrThrow({ where: { organizationId: o.org.id, placeId: TRIGO } });
    expect(
      (await o.sales.post('/v1/compliance/suppressions', { company_id: trigo.id, reason: 'não contatar' })).status,
    ).toBe(201);
    const suppressions = await db.contactSuppression.count({ where: { organizationId: o.org.id, revokedAt: null } });
    const r2 = await search(o, 'padaria', 'Recife');
    const prev = await view(o.viewer, r2, 'previous');
    expect(find(prev, BOA_MASSA).exclusion_reason).toBe('DO_NOT_CONTACT');
    expect(find(prev, TRIGO)).toMatchObject({
      exclusion_reason: 'DO_NOT_CONTACT',
      prospecting_status: 'DO_NOT_CONTACT',
    });
    expect(prev.counts.previous_by_reason).toEqual({ DO_NOT_CONTACT: 2 });
    expect(await importPlaces(o.sales, r2, [TRIGO])).toEqual({ created: 0, duplicates: 1 });
    expect(await db.lead.count({ where: { organizationId: o.org.id, companyId: trigo.id } })).toBe(0);
    expect(await db.contactSuppression.count({ where: { organizationId: o.org.id, revokedAt: null } })).toBe(
      suppressions,
    );
  });

  it('7. duas buscas simultâneas: uma empresa por place_id e contagens corretas', async () => {
    const o = await newOrg();
    const r0 = await search(o, 'padaria', 'Recife');
    await importPlaces(o.sales, r0, [PAO_QUENTE]);
    const [a, b] = await Promise.all([confirm(o.sales, 'padaria', 'Recife'), confirm(o.sales, 'padaria', 'Recife')]);
    const [ra, rb] = await Promise.all([execute(o.org.id, a), execute(o.org.id, b)]);
    for (const r of [ra, rb]) {
      expect(r).toMatchObject({
        status: 'COMPLETED',
        candidates_count: 3,
        new_count: 2,
        filtered_count: 1,
        uncertain_count: 0,
      });
      expect(r.filtered_by_reason).toEqual({ ALREADY_LEAD: 1 });
    }
    for (const p of [BOA_MASSA, PAO_QUENTE, TRIGO])
      expect(await db.company.count({ where: { organizationId: o.org.id, placeId: p } })).toBe(1);
    expect(await db.company.count({ where: { organizationId: o.org.id } })).toBe(3);
    expect(await db.lead.count({ where: { organizationId: o.org.id } })).toBe(1);
  });

  it('7b. simultâneas com identidade incerta: uma única revisão pendente', async () => {
    const o = await newOrg();
    await search(o, 'barbearia', 'Recife');
    const [a, b] = await Promise.all([
      confirm(o.sales, 'salão de beleza', 'Recife'),
      confirm(o.sales, 'salão de beleza', 'Recife'),
    ]);
    await Promise.all([execute(o.org.id, a), execute(o.org.id, b)]);
    expect(await db.companyMatchReview.count({ where: { organizationId: o.org.id } })).toBe(1);
    for (const r of [a, b]) expect(ids(await view(o.viewer, r, 'uncertain'))).toEqual([NAVALHA_2]);
  });

  it('8. identidade incerta (só nome+endereço): revisão, sem unificar e sem filtrar', async () => {
    const o = await newOrg();
    const r1 = await search(o, 'barbearia', 'Recife');
    await importPlaces(o.sales, r1, [NAVALHA]);
    const original = await db.company.findFirstOrThrow({ where: { organizationId: o.org.id, placeId: NAVALHA } });
    const r2 = await search(o, 'salão de beleza', 'Recife');
    const unc = await view(o.viewer, r2, 'uncertain');
    expect(ids(unc)).toEqual([NAVALHA_2]);
    expect(find(unc, NAVALHA_2)).toMatchObject({
      exclusion_reason: null,
      prospecting_status: 'NEW',
      match: { method: 'NAME_ADDRESS', confidence: 'LOW', matched_company_id: original.id },
    });
    expect(ids(await view(o.viewer, r2))).toEqual(['sim_salao_bela_flor']);
    expect((await view(o.viewer, r2, 'previous')).items).toEqual([]);
    expect(unc.counts).toMatchObject({ new: 1, previous: 0, uncertain: 1 });
    const dup = await db.company.findFirstOrThrow({ where: { organizationId: o.org.id, placeId: NAVALHA_2 } });
    expect(dup.id).not.toBe(original.id);
    const reviews = await db.companyMatchReview.findMany({ where: { organizationId: o.org.id } });
    expect(reviews).toHaveLength(1);
    expect(reviews[0]).toMatchObject({
      candidateCompanyId: dup.id,
      suspectedCompanyId: original.id,
      method: 'NAME_ADDRESS',
      confidence: 'LOW',
      status: 'PENDING',
      searchRunId: r2,
    });
    // Nada é unificado: o lead continua na empresa original e não há lead novo.
    expect(await db.lead.count({ where: { organizationId: o.org.id } })).toBe(1);
    expect((await leadOf(o.org.id, NAVALHA)).companyId).toBe(original.id);
    // Nova busca: continua incerta enquanto a revisão estiver pendente, sem revisão duplicada.
    const r3 = await search(o, 'salão de beleza', 'Recife');
    expect(find(await view(o.viewer, r3, 'uncertain'), NAVALHA_2).match).toMatchObject({
      method: 'NAME_ADDRESS',
      confidence: 'LOW',
    });
    expect(await db.companyMatchReview.count({ where: { organizationId: o.org.id } })).toBe(1);
  });

  it('9. organizações separadas: o mesmo place_id é novo para a organização B', async () => {
    const A = await newOrg();
    const B = await newOrg();
    const ra = await search(A, 'padaria', 'Recife');
    await importPlaces(A.sales, ra, [BOA_MASSA]);
    await db.lead.update({ where: { id: (await leadOf(A.org.id, BOA_MASSA)).id }, data: { status: 'WON' } });
    const rb = await search(B, 'padaria', 'Recife');
    const page = await view(B.viewer, rb);
    expect(ids(page)).toEqual([BOA_MASSA, TRIGO, PAO_QUENTE].sort());
    const c = find(page, BOA_MASSA);
    expect(c).toMatchObject({ exclusion_reason: null, prospecting_status: 'NEW', match: { method: 'NONE' } });
    const companyA = await db.company.findFirstOrThrow({ where: { organizationId: A.org.id, placeId: BOA_MASSA } });
    expect(c.company_id).not.toBe(companyA.id);
    // IDOR → 404.
    expect((await B.viewer.get(`/v1/prospecting/searches/${ra}`)).status).toBe(404);
    expect((await B.viewer.get(`/v1/prospecting/searches/${ra}/candidates`)).status).toBe(404);
    expect(
      (await B.sales.post(`/v1/prospecting/searches/${ra}/import`, { place_ids: [BOA_MASSA] }, key())).status,
    ).toBe(404);
    expect((await B.sales.get('/v1/prospecting/searches')).body.items.map((r: { id: string }) => r.id)).toEqual([rb]);
    expect(await importPlaces(B.sales, rb, [BOA_MASSA])).toEqual({ created: 1, duplicates: 0 });
  });
});

describe('Place Details sob demanda (FR-PROS-005)', () => {
  it('details + sinais + score recalculado; cache respeita details_expires_at; NEW → RESEARCHED', async () => {
    const o = await newOrg();
    const r1 = await search(o, 'padaria', 'Recife');
    await importPlaces(o.sales, r1, [BOA_MASSA]);
    const spy = vi.spyOn(places, 'details');
    const res = await o.sales.post(`/v1/prospecting/candidates/${BOA_MASSA}/details`, {}, key());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      details: {
        website_uri: null,
        national_phone_number: '(81) 3222-1100',
        rating: 4.6,
        user_rating_count: 120,
        photo_count: 5,
      },
      signals: { has_website: false, website_is_social_only: false, has_phone: true, website_reachable: null },
      score: 100,
      score_is_provisional: false,
      simulated: true,
      exclusion_reason: 'ALREADY_LEAD',
    });
    expect(res.body.fields_requested).toContain('websiteUri');
    expect((await leadOf(o.org.id, BOA_MASSA)).status).toBe('RESEARCHED');
    const company = await db.company.findFirstOrThrow({ where: { organizationId: o.org.id, placeId: BOA_MASSA } });
    expect(company).toMatchObject({ normalizedPhone: '+558132221100', score: 100, rulesVersion: 'score-v1' });
    // Segunda consulta dentro do prazo: sem nova chamada ao Google.
    expect((await o.sales.post(`/v1/prospecting/candidates/${BOA_MASSA}/details`, {}, key())).status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
    // Re-visto numa busca: score com details não é apagado.
    const r2 = await search(o, 'padaria', 'Recife');
    expect(find(await view(o.viewer, r2, 'previous'), BOA_MASSA).score).toBe(100);
    expect((await db.company.findUniqueOrThrow({ where: { id: company.id } })).score).toBe(100);
    spy.mockRestore();

    const social = await o.sales.post(`/v1/prospecting/candidates/${PAO_QUENTE}/details`, {}, key());
    expect(social.body.signals).toEqual({
      has_website: true,
      website_is_social_only: true,
      has_phone: true,
      website_reachable: null,
    });
    const site = await o.sales.post(`/v1/prospecting/candidates/${TRIGO}/details`, {}, key());
    expect(site.body.signals).toMatchObject({
      has_website: true,
      website_is_social_only: false,
      website_reachable: true,
    });
    expect((await o.sales.post('/v1/prospecting/candidates/sim_inexistente/details', {}, key())).status).toBe(404);
    expect((await o.sales.post('/v1/prospecting/candidates/..%2Fetc/details', {}, key())).status).toBe(404);
    expect((await o.viewer.post(`/v1/prospecting/candidates/${TRIGO}/details`, {}, key())).status).toBe(403);
  });

  it('domínio + telefone (confiança média): revisão e herda a exclusão do cliente', async () => {
    const o = await newOrg();
    const r1 = await search(o, 'pet shop', 'Recife');
    await importPlaces(o.sales, r1, ['sim_pet_feliz_boa_viagem']);
    const lead = await leadOf(o.org.id, 'sim_pet_feliz_boa_viagem');
    await db.lead.update({ where: { id: lead.id }, data: { status: 'WON' } });
    expect((await o.sales.post('/v1/prospecting/candidates/sim_pet_feliz_boa_viagem/details', {}, key())).status).toBe(
      200,
    );
    const res = await o.sales.post('/v1/prospecting/candidates/sim_pet_feliz_banho_e_tosa/details', {}, key());
    const main = await db.company.findFirstOrThrow({
      where: { organizationId: o.org.id, placeId: 'sim_pet_feliz_boa_viagem' },
    });
    expect(res.body).toMatchObject({
      exclusion_reason: 'CLIENT',
      duplicate_of_lead_id: lead.id,
      match: { method: 'DOMAIN_PHONE', confidence: 'MEDIUM', matched_company_id: main.id },
    });
    expect(
      await db.companyMatchReview.count({
        where: { organizationId: o.org.id, method: 'DOMAIN_PHONE', status: 'PENDING' },
      }),
    ).toBe(1);
    const r2 = await search(o, 'pet shop', 'Recife');
    expect(ids(await view(o.viewer, r2))).toEqual([]);
    const prev = await view(o.viewer, r2, 'previous');
    expect(find(prev, 'sim_pet_feliz_banho_e_tosa')).toMatchObject({
      exclusion_reason: 'CLIENT',
      match: { method: 'DOMAIN_PHONE' },
    });
    expect(await importPlaces(o.sales, r2, ['sim_pet_feliz_banho_e_tosa'])).toEqual({ created: 0, duplicates: 1 });
  });

  it('importação: place_id fora da execução → 422; mais de 200 → 422', async () => {
    const o = await newOrg();
    const r1 = await search(o, 'padaria', 'Recife');
    const res = await o.sales.post(
      `/v1/prospecting/searches/${r1}/import`,
      { place_ids: ['sim_restaurante_sabor_do_agreste'] },
      key(),
    );
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('CANDIDATE_NOT_IN_RUN');
    const many = Array.from({ length: 201 }, (_, i) => `sim_${i}`);
    expect((await o.sales.post(`/v1/prospecting/searches/${r1}/import`, { place_ids: many }, key())).status).toBe(422);
  });
});

describe('execuções presas (worker caiu ou job perdido)', () => {
  const svc = () => app.get(ProspectingService);
  const age = (runId: string) =>
    db.$executeRaw`UPDATE prospecting.search_runs SET updated_at = now() - interval '1 hour' WHERE id = ${runId}::uuid`;

  it('job ainda na fila não é tocado; RUNNING/QUEUED sem job → FAILED com as contagens gravadas, sem nova chamada', async () => {
    const o = await newOrg();
    // Confirmada pela API: o job está "waiting" na fila de teste (nenhum worker consome).
    const queued = await confirm(o.sales, 'padaria', 'Recife');
    await age(queued);
    await svc().recoverStuckRuns(0);
    expect((await db.searchRun.findUniqueOrThrow({ where: { id: queued } })).status).toBe('QUEUED');

    // Execução concluída que "volta" a RUNNING sem job vivo (ex.: job falhou por stall): encerra com as contagens.
    const done = await search(o, 'padaria', 'Recife');
    await db.searchRun.update({ where: { id: done }, data: { status: 'RUNNING', candidatesCount: 0, newCount: 0 } });
    const lost = await db.searchRun.create({
      data: {
        organizationId: o.org.id,
        segment: 'padaria',
        city: 'Recife',
        radiusM: 5000,
        maxCalls: 3,
        callsPlanned: 3,
        sku: 'Text Search Pro',
        fieldMask: [],
        estimateExpiresAt: new Date(),
        status: 'QUEUED',
        confirmedAt: new Date(),
      },
    });
    // O job de `done` ficou "waiting" na fila (os testes executam o handler direto): remove para simular perda.
    await (await app.get<Queue>(getQueueToken(JOBS_QUEUE)).getJob(done))?.remove();
    await Promise.all([age(done), age(lost.id)]);
    const spy = vi.spyOn(places, 'searchText');
    expect(await svc().recoverStuckRuns(0)).toBeGreaterThanOrEqual(2);
    expect(await db.searchRun.findUniqueOrThrow({ where: { id: done } })).toMatchObject({
      status: 'FAILED',
      candidatesCount: 3,
      newCount: 3,
    });
    expect((await db.searchRun.findUniqueOrThrow({ where: { id: lost.id } })).error).toMatch(/interrompida/);
    // Job reentregue depois disso não roda nem gasta chamadas.
    expect(await execute(o.org.id, lost.id)).toEqual({ skipped: true });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('execução encerrada pela varredura enquanto ainda roda (falso stall) para de reservar chamadas', async () => {
    const o = await newOrg();
    const runId = await confirm(o.sales, 'padaria', 'Recife');
    const geo = vi.spyOn(places, 'geocode').mockImplementationOnce(async () => {
      await db.searchRun.update({ where: { id: runId }, data: { status: 'FAILED' } });
      return { lat: -8.05, lng: -34.9 };
    });
    const search = vi.spyOn(places, 'searchText');
    const res = await execute(o.org.id, runId);
    expect(search).not.toHaveBeenCalled();
    expect(res).toMatchObject({ status: 'FAILED', calls_made: 1 });
    geo.mockRestore();
    search.mockRestore();
  });

  it('reentrega de job com a execução já RUNNING (worker caiu no meio): FAILED sem repetir chamadas', async () => {
    const o = await newOrg();
    const runId = await confirm(o.sales, 'padaria', 'Recife');
    await db.searchRun.update({ where: { id: runId }, data: { status: 'RUNNING', callsMade: 4 } });
    const geo = vi.spyOn(places, 'geocode');
    const res = await execute(o.org.id, runId);
    expect(res).toMatchObject({ status: 'FAILED', calls_made: 4 });
    expect(res.error).toMatch(/interrompida/);
    expect(geo).not.toHaveBeenCalled();
    geo.mockRestore();
  });
});

describe('orçamento monetário diário (places_price_table.daily_budget)', () => {
  const table = (over: object = {}) => ({
    placesPriceTableVersion: 'gmp-2026-11',
    placesPriceTable: {
      currency: 'USD',
      per_1000: { 'Text Search Pro': 32, 'Place Details Enterprise': 20 },
      daily_budget: 0.1,
      ...over,
    },
  });

  it('busca para no orçamento (3 × 0,032 ≤ 0,10); details depois → 429; estimativa mostra o que cabe', async () => {
    const o = await newOrg();
    await db.appSettings.update({ where: { organizationId: o.org.id }, data: table() });
    const est = await o.sales.post('/v1/prospecting/estimates', {
      segment: 'padaria',
      city: 'Recife',
      radius_m: 5000,
      max_calls: 21,
    });
    expect(est.body).toMatchObject({
      daily_budget_remaining_calls: 3,
      estimated_cost: { amount: 0.672, currency: 'USD', price_table_version: 'gmp-2026-11' },
    });
    const runId = await confirm(o.sales, 'padaria', 'Recife');
    expect(await execute(o.org.id, runId)).toMatchObject({ status: 'BUDGET_EXCEEDED', calls_made: 3 });
    const det = await o.sales.post(`/v1/prospecting/candidates/${BOA_MASSA}/details`, {}, key());
    expect(det.status).toBe(429);
    expect(det.body.code).toBe('BUDGET_EXCEEDED');
  });

  it('orçamento sem preço de algum SKU → bloqueia (fail closed); sem daily_budget → só o teto de chamadas', async () => {
    const o = await newOrg();
    await db.appSettings.update({
      where: { organizationId: o.org.id },
      data: table({ per_1000: { 'Text Search Pro': 32 } }),
    });
    const est = await o.sales.post('/v1/prospecting/estimates', {
      segment: 'padaria',
      city: 'Recife',
      radius_m: 5000,
      max_calls: 2,
    });
    expect(est.body.daily_budget_remaining_calls).toBe(0);
    const res = await o.sales.post('/v1/prospecting/searches', { estimate_id: est.body.estimate_id }, key());
    expect(res.status).toBe(429);
    await db.appSettings.update({ where: { organizationId: o.org.id }, data: table({ daily_budget: undefined }) });
    await search(o, 'padaria', 'Recife');
  });
});

describe('política de dados da Places (retenção)', () => {
  const expireAll = (organizationId: string) =>
    db.$executeRaw`UPDATE prospecting.companies SET expires_at = now() - interval '1 minute',
      details_expires_at = CASE WHEN details_fetched_at IS NULL THEN NULL ELSE now() - interval '1 minute' END
      WHERE organization_id = ${organizationId}::uuid`;

  it('apaga só conteúdo vencido do Google; place_id, CRM, score e histórico ficam; dedup continua; refetch restaura', async () => {
    const o = await newOrg();
    const svc = app.get(ProspectingService);
    // A retenção é global: limpa sobras vencidas de outros arquivos (mesmo banco) antes de medir.
    await svc.purgeExpiredPlacesContent();
    const r1 = await search(o, 'padaria', 'Recife');
    const rb = await search(o, 'barbearia', 'Recife');
    await importPlaces(o.sales, rb, [NAVALHA]);
    await search(o, 'salão de beleza', 'Recife'); // revisão NAME_ADDRESS com nome/endereço do candidato
    await importPlaces(o.sales, r1, [BOA_MASSA]);
    const lead = await leadOf(o.org.id, BOA_MASSA);
    expect((await o.sales.patch(`/v1/leads/${lead.id}`, { note: 'ligar na segunda', tags: ['quente'] })).status).toBe(
      200,
    );
    for (const p of [BOA_MASSA, PAO_QUENTE])
      expect((await o.sales.post(`/v1/prospecting/candidates/${p}/details`, {}, key())).status).toBe(200);
    // Nada vencido: a retenção não mexe em conteúdo.
    expect((await svc.purgeExpiredPlacesContent()).search).toBe(0);
    // Chave nome+endereço legada em claro vira hash.
    const legacy = await db.company.findFirstOrThrow({ where: { organizationId: o.org.id, placeId: TRIGO } });
    await db.company.update({ where: { id: legacy.id }, data: { normalizedNameAddressKey: 'padaria x|rua y' } });

    await expireAll(o.org.id);
    const purged = await svc.purgeExpiredPlacesContent();
    expect(purged.search).toBeGreaterThanOrEqual(3);
    expect(purged.details).toBe(2);
    expect(purged.reviews).toBeGreaterThanOrEqual(1);
    expect(purged.keys).toBeGreaterThanOrEqual(1);

    const withLead = await db.company.findFirstOrThrow({ where: { organizationId: o.org.id, placeId: BOA_MASSA } });
    expect(withLead).toMatchObject({
      placeId: BOA_MASSA,
      displayName: null,
      formattedAddress: null,
      latitude: null,
      longitude: null,
      types: [],
      businessStatus: null,
      websiteUri: null,
      nationalPhoneNumber: null,
      rating: null,
      userRatingCount: null,
      photoCount: null,
      // Empresa com lead: telefone normalizado fica (opt-out, conversa, deduplicação de empresa trabalhada).
      normalizedPhone: '+558132221100',
      hasPhone: true,
      score: 100,
      rulesVersion: 'score-v1',
      prospectingStatus: 'LEAD_SAVED',
    });
    expect(withLead.detailsFetchedAt).not.toBeNull();
    const breakdown = withLead.scoreBreakdown as { reason: string; points: number }[];
    expect(breakdown.some((r) => /\d/.test(r.reason))).toBe(false);
    expect(breakdown.reduce((s, r) => s + r.points, 0)).toBe(100);
    const noLead = await db.company.findFirstOrThrow({ where: { organizationId: o.org.id, placeId: PAO_QUENTE } });
    expect(noLead).toMatchObject({ normalizedPhone: null, normalizedDomain: null, displayName: null });
    expect((await db.company.findUniqueOrThrow({ where: { id: legacy.id } })).normalizedNameAddressKey).toBe(
      createHash('sha256').update('padaria x|rua y').digest('hex'),
    );
    for (const r of await db.companyMatchReview.findMany({ where: { organizationId: o.org.id } }))
      expect(r.candidateData).not.toHaveProperty('display_name');
    // CRM intacto: lead, status, nota, tags e histórico.
    const detail = await o.viewer.get(`/v1/leads/${lead.id}`);
    expect(detail.body).toMatchObject({ status: 'RESEARCHED', tags: ['quente'], score: 100 });
    expect(detail.body.company).toMatchObject({ place_id: BOA_MASSA, display_name: null, national_phone_number: null });
    expect(detail.body.notes).toHaveLength(1);
    expect(detail.body.history.length).toBeGreaterThanOrEqual(2);
    // Idempotente.
    expect(await svc.purgeExpiredPlacesContent()).toEqual({ search: 0, details: 0, reviews: 0, keys: 0, contacts: 0 });

    // Nova busca: empresa trabalhada continua fora das novas (place_id) e o conteúdo volta pela busca.
    const r2 = await search(o, 'padaria', 'Recife');
    expect(ids(await view(o.viewer, r2))).not.toContain(BOA_MASSA);
    expect(find(await view(o.viewer, r2, 'previous'), BOA_MASSA)).toMatchObject({
      exclusion_reason: 'ALREADY_LEAD',
      display_name: 'Padaria Boa Massa (fictícia)',
      score_is_provisional: true,
    });
    // Duplicata incerta (nome+endereço) ainda é reconhecida pelo hash depois da retenção.
    const r3 = await search(o, 'salão de beleza', 'Recife');
    expect(ids(await view(o.viewer, r3, 'uncertain'))).toEqual([NAVALHA_2]);
    // Refetch sob demanda (Place Details) restaura details e conteúdo da busca com prazo novo.
    await expireAll(o.org.id);
    await svc.purgeExpiredPlacesContent();
    const again = await o.sales.post(`/v1/prospecting/candidates/${BOA_MASSA}/details`, {}, key());
    expect(again.body).toMatchObject({
      display_name: 'Padaria Boa Massa (fictícia)',
      score_is_provisional: false,
      details: { national_phone_number: '(81) 3222-1100' },
    });
    expect(again.body.location).not.toBeNull();
    expect(new Date(again.body.expires_at).getTime()).toBeGreaterThan(Date.now());
  });

  it('prazo do conteúdo vem de PLACES_CONTENT_TTL_HOURS (padrão 24 h, nunca mais que 30 dias)', async () => {
    const o = await newOrg();
    const r1 = await search(o, 'padaria', 'Recife');
    const c = await db.company.findFirstOrThrow({ where: { organizationId: o.org.id, placeId: BOA_MASSA } });
    expect((c.expiresAt!.getTime() - c.fetchedAt!.getTime()) / 3_600_000).toBeCloseTo(24, 3);
    const src = await db.leadSource.findFirstOrThrow({ where: { searchRunId: r1, companyId: c.id } });
    expect((src.expiresAt!.getTime() - src.fetchedAt.getTime()) / 3_600_000).toBeCloseTo(24, 3);
    expect(() => loadConfig({ ...process.env, PLACES_CONTENT_TTL_HOURS: '721' })).toThrow(/PLACES_CONTENT_TTL_HOURS/);
  });
});
