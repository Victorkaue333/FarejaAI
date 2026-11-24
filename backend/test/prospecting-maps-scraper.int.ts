import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@fareja/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PLACES_CLIENT } from '../src/infra/google-places/places.client';
import { MapsScraperClient } from '../src/infra/maps-scraper/maps-scraper.client';
import { JobRegistry } from '../src/infra/queue/queue.module';
import { ProspectingService } from '../src/modules/prospecting/prospecting.service';
import { JobsProcessor } from '../src/worker.module';
import { bootApp, fakeServer, type FakeRequest, flushRedis, healthyAi, key, login, seedOrg } from './helpers';

/**
 * PLACES_PROVIDER=maps_scraper (FR-PROS-008) contra um serviço FALSO (nada de scraping real): job com
 * progresso por etapas, linhas parciais, proveniência, score-site-v1, cota (1 por vez, intervalo, teto
 * diário), bloqueio após captcha, detalhes sem consulta avulsa e retenção igual à do conteúdo Google.
 */
const TOKEN = 'maps-scraper-token-for-tests-000000000000';
let app: INestApplication;
let db: PrismaClient;
let server: any;
let ai: Awaited<ReturnType<typeof fakeServer>>;
let scraper: Awaited<ReturnType<typeof fakeServer>>;
let processor: JobsProcessor;
const contract = (name: string) =>
  JSON.parse(readFileSync(join(__dirname, `../../docs/contracts/schemas/${name}.schema.json`), 'utf8')) as {
    required?: string[];
    properties?: Record<string, unknown>;
    $defs?: Record<string, { properties: Record<string, unknown> }>;
  };
const extraKeys = (body: object, props: Record<string, unknown>) => Object.keys(body).filter((k) => !(k in props));

const row = (n: number, extra: Record<string, string> = {}) => ({
  title: `Clínica Sorriso ${n}`,
  category: 'Dentista',
  address: `Rua ${n}, 10 - Contagem - MG`,
  phone: `(31) 3333-000${n}`,
  website: n === 2 ? 'https://instagram.com/sorriso2' : '',
  review_count: '64',
  review_rating: '4.8',
  latitude: '-19.93',
  longitude: '-44.05',
  place_id: `ChIJ_scraper_${n}`,
  link: `https://www.google.com/maps/search/?api=1&query=x&query_place_id=ChIJ_scraper_${n}`,
  open_hours: '',
  status: 'Aberto',
  emails: n === 1 ? 'contato@sorriso1.com.br' : '',
  instagram: n === 2 ? 'https://instagram.com/sorriso2' : '',
  ...extra,
});

/** Roteiro por job: cada GET do job avança um passo; o download devolve as linhas do passo atual. */
type Step = { Status: string; Error?: string; Progress: Record<string, unknown>; rows?: unknown[] };
let script: Step[] = [];
const jobs = new Map<string, { step: number; body: any }>();
const created: any[] = [];
function scraperHandler(r: FakeRequest) {
  if (r.headers['x-api-key'] !== TOKEN)
    return { status: 401, body: { code: 401, message: 'missing or wrong X-API-Key' } };
  const m = /^\/api\/v1\/jobs(?:\/([0-9a-f-]{36})(\/download)?)?/.exec(r.path);
  if (!m) return { status: 404, body: { code: 404, message: 'not found' } };
  if (r.method === 'POST') {
    const id = randomUUID();
    jobs.set(id, { step: -1, body: r.body });
    created.push(r.body);
    return { status: 201, body: { id } };
  }
  const job = jobs.get(m[1] ?? '');
  if (!job) return { status: 404, body: { code: 404, message: 'job not found' } };
  if (r.method === 'DELETE') {
    jobs.delete(m[1]!);
    return { status: 200, body: { message: 'deleted' } };
  }
  if (m[2]) {
    const s = script[Math.max(0, job.step)]!;
    return s.rows ? { status: 200, body: s.rows } : { status: 404, body: { code: 404, message: 'no results' } };
  }
  job.step = Math.min(job.step + 1, script.length - 1);
  const s = script[job.step]!;
  return { status: 200, body: { ID: m[1], Name: 'x', Status: s.Status, Error: s.Error ?? '', Progress: s.Progress } };
}

beforeAll(async () => {
  await flushRedis();
  ai = await fakeServer(healthyAi);
  scraper = await fakeServer(scraperHandler);
  ({ app, db, server } = await bootApp({
    AI_ENGINE_URL: ai.url,
    PLACES_PROVIDER: 'maps_scraper',
    GOOGLE_PLACES_API_KEY: 'AIza-chave-falsa-ignorada',
    MAPS_SCRAPER_URL: scraper.url,
    MAPS_SCRAPER_TOKEN: TOKEN,
    MAPS_SCRAPER_POLL_MS: '200',
    MAPS_SCRAPER_DAILY_SEARCHES: '2',
    MAPS_SCRAPER_MIN_INTERVAL_MINUTES: '5',
    MAPS_SCRAPER_BLOCK_COOLDOWN_HOURS: '6',
  }));
  expect(app.get(PLACES_CLIENT)).toBeInstanceOf(MapsScraperClient);
  processor = new JobsProcessor(app.get(JobRegistry));
});
afterAll(async () => {
  await app.close();
  await ai.close();
  await scraper.close();
});

const runJob = (organizationId: string, runId: string) =>
  processor.process({ name: 'prospecting.run', data: { organizationId, runId } } as never) as Promise<any>;

describe('prospecção com maps_scraper (serviço falso)', () => {
  it('busca completa, cota, bloqueio após captcha, detalhes e retenção', async () => {
    const o = await seedOrg(db);
    const sales = await login(server, o.users.sales.email);
    const req = { segment: 'Clínica odontológica', city: 'Contagem - MG', radius_m: 5000, max_calls: 7 };

    const src = await sales.get('/v1/prospecting/source');
    expect(src.status).toBe(200);
    expect(src.body).toMatchObject({
      source: 'maps_scraper',
      simulated: false,
      scraper_quota: {
        searches_per_day: 2,
        searches_left_today: 2,
        busy: false,
        blocked_until: null,
        neighborhood_mode_enabled: false,
      },
    });

    const off = await sales.post('/v1/prospecting/estimates', { ...req, mode: 'neighborhoods' });
    expect([off.status, off.body.code]).toEqual([422, 'NEIGHBORHOOD_MODE_DISABLED']);

    const est = await sales.post('/v1/prospecting/estimates', { ...req, enrich_contacts: true });
    expect(est.status).toBe(200);
    expect(est.body).toMatchObject({
      source: 'maps_scraper',
      calls_planned: 1,
      estimated_cost: { amount: 0 },
      request: { mode: 'city', enrich_contacts: true, read_reviews: false },
      scraper_quota: { searches_left_today: 2 },
    });
    const ps = contract('ProspectingSearch');
    expect(extraKeys(est.body, ps.$defs!.estimate!.properties)).toEqual([]);
    expect(extraKeys(est.body.request, ps.$defs!.request!.properties)).toEqual([]);

    const run = await sales.post('/v1/prospecting/searches', { estimate_id: est.body.estimate_id }, key());
    expect(run.status).toBe(202);
    expect(run.body).toMatchObject({ source: 'maps_scraper', status: 'QUEUED', progress: null });
    expect(extraKeys(run.body, ps.$defs!.run!.properties)).toEqual([]);

    // 1 por vez: outra busca enquanto esta está na fila.
    const busy = await sales.post('/v1/prospecting/estimates', req);
    expect([busy.status, busy.body.code]).toEqual([409, 'SCRAPER_BUSY']);

    script = [
      { Status: 'pending', Progress: { stage: 'queued', places: 0 } },
      { Status: 'working', Progress: { stage: 'search', percent: 0, places: 1 }, rows: [row(1)] },
      {
        Status: 'working',
        Progress: { stage: 'websites', percent: 100, places: 3 },
        rows: [row(1), row(2), row(3, { place_id: '0x1:0x3' })],
      },
      { Status: 'ok', Progress: { stage: 'done', places: 2 }, rows: [row(1), row(2)] },
    ];
    const done = await runJob(o.org.id, run.body.id);
    expect(done).toMatchObject({ status: 'COMPLETED', source: 'maps_scraper', candidates_count: 2, calls_made: 1 });
    expect(done.progress).toMatchObject({ stage: 'done', percent: 100, places: 2 });
    expect(done.progress.log.map((l: any) => l.stage)).toEqual(
      expect.arrayContaining(['queued', 'map', 'websites', 'done']),
    );
    expect(created[0]).toMatchObject({
      keywords: ['Clínica odontológica em Contagem - MG'],
      email: true,
      socials: true,
      reviews_max: 0,
      depth: 2,
    });
    expect(jobs.size).toBe(0); // job apagado no serviço depois de ingerido

    const page = await sales.get(`/v1/prospecting/searches/${run.body.id}/candidates?view=new`);
    expect(page.status).toBe(200);
    const c1 = page.body.items.find((c: any) => c.place_id === 'ChIJ_scraper_1');
    expect(c1).toMatchObject({
      source: 'maps_scraper',
      display_name: 'Clínica Sorriso 1',
      details: { national_phone_number: '(31) 3333-0001', rating: 4.8, user_rating_count: 64, website_uri: null },
      signals: { has_website: false, has_phone: true },
      rules_version: 'score-site-v1',
      score: 100,
      temperature: 'hot',
      extras: { category: 'Dentista', emails: ['contato@sorriso1.com.br'] },
      score_is_provisional: false,
    });
    expect(c1.score_breakdown.map((r: any) => r.rule)).toContain('NO_WEBSITE');
    const c2 = page.body.items.find((c: any) => c.place_id === 'ChIJ_scraper_2');
    expect(c2).toMatchObject({
      signals: { website_is_social_only: true },
      extras: { socials: { instagram: 'https://instagram.com/sorriso2' } },
    });
    const lc = contract('LeadCandidate');
    for (const k of lc.required!) expect(c1).toHaveProperty(k);
    expect(extraKeys(c1, lc.properties!)).toEqual([]);
    const source = await db.leadSource.findFirstOrThrow({
      where: { organizationId: o.org.id, placeId: 'ChIJ_scraper_1' },
    });
    expect(source).toMatchObject({ source: 'maps_scraper' });
    expect(source.expiresAt).not.toBeNull();

    const got = await sales.get(`/v1/prospecting/searches/${run.body.id}`);
    expect(got.body).toMatchObject({
      request: { segment: 'Clínica odontológica', enrich_contacts: true },
      progress: { stage: 'done' },
    });

    // Intervalo mínimo (global).
    const soon = await sales.post('/v1/prospecting/estimates', req);
    expect([soon.status, soon.body.code]).toEqual([429, 'SCRAPER_INTERVAL']);
    // Pular o intervalo: só admin+, gravado na estimativa (para a confirmação e a auditoria) e fora da resposta.
    const salesSkip = await sales.post('/v1/prospecting/estimates', { ...req, skip_interval: true });
    expect([salesSkip.status, salesSkip.body.code]).toEqual([403, 'FORBIDDEN']);
    const admin = await login(server, o.users.admin.email);
    const skip = await admin.post('/v1/prospecting/estimates', { ...req, skip_interval: true });
    expect(skip.status).toBe(200);
    expect(skip.body.request).not.toHaveProperty('skip_interval');
    const skipRun = await db.searchRun.findUniqueOrThrow({ where: { id: skip.body.estimate_id } });
    expect(skipRun.options).toMatchObject({ skip_interval: true });
    await db.$executeRaw`UPDATE prospecting.search_runs SET confirmed_at = now() - interval '10 minutes' WHERE id = ${run.body.id}::uuid`;

    // Segunda busca: Google mostra captcha → para, guarda o que veio, bloqueia novas buscas.
    const est2 = await sales.post('/v1/prospecting/estimates', req);
    expect(est2.status).toBe(200);
    const run2 = await sales.post('/v1/prospecting/searches', { estimate_id: est2.body.estimate_id }, key());
    script = [
      { Status: 'working', Progress: { stage: 'search', places: 1 }, rows: [row(1)] },
      {
        Status: 'ok',
        Error:
          'Google answered with its unusual-traffic page: this IP is rate-limited for now. Wait, or add proxies. The rows found before that are kept',
        Progress: { stage: 'done', places: 1, blocked: true },
        rows: [row(1)],
      },
    ];
    const blocked = await runJob(o.org.id, run2.body.id);
    expect(blocked).toMatchObject({ status: 'FAILED', progress: { stage: 'blocked' } });
    expect(blocked.error).toMatch(/^Bloqueio do Google/);
    // Dedup por place_id: a mesma empresa nas duas buscas é uma linha só.
    expect(await db.company.count({ where: { organizationId: o.org.id, placeId: 'ChIJ_scraper_1' } })).toBe(1);
    const audit = await db.auditLog.findFirst({
      where: { action: 'prospecting.scraper_blocked', targetId: run2.body.id },
    });
    expect(audit).not.toBeNull();

    await db.$executeRaw`UPDATE prospecting.search_runs SET confirmed_at = now() - interval '10 minutes' WHERE id = ${run2.body.id}::uuid`;
    const stop = await sales.post('/v1/prospecting/estimates', req);
    expect([stop.status, stop.body.code]).toEqual([503, 'SCRAPER_BLOCKED']);
    const q = await sales.get('/v1/prospecting/source');
    expect(q.body.scraper_quota.blocked_until).not.toBeNull();

    // Passado o bloqueio: o teto diário (2) já foi usado.
    await db.$executeRaw`UPDATE prospecting.search_runs SET finished_at = now() - interval '7 hours' WHERE id = ${run2.body.id}::uuid`;
    const cap = await sales.post('/v1/prospecting/estimates', req);
    expect([cap.status, cap.body.code]).toEqual([429, 'SCRAPER_DAILY_LIMIT']);

    // Detalhes: no prazo, sem consulta; vencido, só refazendo a busca.
    const before = scraper.calls.length;
    const det = await sales.post(`/v1/prospecting/candidates/ChIJ_scraper_2/details`, {}, key());
    expect(det.status).toBe(200);
    expect(det.body).toMatchObject({ source: 'maps_scraper', temperature: 'hot' });
    expect(scraper.calls.length).toBe(before);

    // Retenção: conteúdo do Google Maps segue a política do conteúdo Google; place_id fica.
    await db.$executeRaw`UPDATE prospecting.companies SET expires_at = now() - interval '1 minute',
      details_expires_at = now() - interval '1 minute' WHERE organization_id = ${o.org.id}::uuid`;
    await app.get(ProspectingService).purgeExpiredPlacesContent();
    const purged = await db.company.findFirstOrThrow({
      where: { organizationId: o.org.id, placeId: 'ChIJ_scraper_1' },
    });
    expect(purged).toMatchObject({
      displayName: null,
      formattedAddress: null,
      websiteUri: null,
      nationalPhoneNumber: null,
      rating: null,
      scrapedExtras: null,
      placeId: 'ChIJ_scraper_1',
      rulesVersion: 'score-site-v1',
    });
    const expired = await sales.post(`/v1/prospecting/candidates/ChIJ_scraper_1/details`, {}, key());
    expect([expired.status, expired.body.code]).toEqual([409, 'SCRAPER_REFETCH_REQUIRED']);
    const after = await sales.get(`/v1/prospecting/searches/${run.body.id}/candidates?view=new`);
    const gone = after.body.items.find((c: any) => c.place_id === 'ChIJ_scraper_1');
    expect(gone).toMatchObject({ display_name: '', details: null, extras: null });
    expect(scraper.calls.some((c) => c.headers['x-api-key'] !== TOKEN)).toBe(false);
  });
});
