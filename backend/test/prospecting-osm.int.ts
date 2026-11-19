import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@fareja/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PLACES_CLIENT } from '../src/infra/google-places/places.client';
import { OsmPlacesClient } from '../src/infra/osm/osm-places.client';
import { ProspectingService } from '../src/modules/prospecting/prospecting.service';
import { JobRegistry } from '../src/infra/queue/queue.module';
import { JobsProcessor } from '../src/worker.module';
import { bootApp, fakeServer, flushRedis, healthyAi, key, login, seedOrg } from './helpers';

/**
 * PLACES_PROVIDER=osm (fonte gratuita). Nominatim e Overpass mockados no fetch do cliente: nenhuma chamada
 * à internet. Cobre proveniência, custo zero, teto diário, detalhes fora do teto (rota com %2F) e retenção.
 */
let app: INestApplication;
let db: PrismaClient;
let server: any;
let ai: Awaited<ReturnType<typeof fakeServer>>;
let processor: JobsProcessor;
const requests: string[] = [];
const contract = (name: string) =>
  JSON.parse(readFileSync(join(__dirname, `../../docs/contracts/schemas/${name}.schema.json`), 'utf8')) as {
    required?: string[];
    properties?: Record<string, unknown>;
    $defs?: Record<string, { properties: Record<string, unknown> }>;
  };
/** Nenhuma propriedade fora do contrato (additionalProperties: false). */
const extraKeys = (body: object, props: Record<string, unknown>) => Object.keys(body).filter((k) => !(k in props));

const ELEMENTS = [
  {
    type: 'node',
    id: 101,
    lat: -19.921,
    lon: -43.94,
    tags: {
      name: 'Restaurante Aberto',
      amenity: 'restaurant',
      'addr:street': 'Rua da Bahia',
      'addr:housenumber': '10',
      'addr:city': 'Belo Horizonte',
      'addr:state': 'MG',
      'contact:instagram': 'restauranteaberto',
      phone: '+55 31 3333-0101',
    },
  },
  {
    type: 'way',
    id: 202,
    center: { lat: -19.93, lon: -43.95 },
    tags: { name: 'Cantina Livre', amenity: 'restaurant' },
  },
];

function osmFetch(url: string, init?: RequestInit) {
  requests.push(url);
  if (url.startsWith('https://nominatim.openstreetmap.org/'))
    return Promise.resolve(Response.json([{ lat: '-19.9227', lon: '-43.9451' }]));
  const q = decodeURIComponent(String(init?.body ?? ''));
  const byId = /(node|way|relation)\((\d+)\)/.exec(q);
  const elements = byId ? ELEMENTS.filter((e) => e.type === byId[1] && String(e.id) === byId[2]) : ELEMENTS;
  return Promise.resolve(Response.json({ elements }));
}

beforeAll(async () => {
  await flushRedis();
  ai = await fakeServer(healthyAi);
  ({ app, db, server } = await bootApp({
    AI_ENGINE_URL: ai.url,
    PLACES_PROVIDER: 'osm',
    GOOGLE_PLACES_API_KEY: 'AIza-chave-falsa-ignorada',
    PLACES_REAL_CALLS_ENABLED: 'true',
    PROSPECTING_DAILY_CALL_LIMIT: '3',
  }));
  const client = app.get(PLACES_CLIENT);
  expect(client).toBeInstanceOf(OsmPlacesClient);
  (client as unknown as { fetch: typeof fetch }).fetch = osmFetch as typeof fetch;
  processor = new JobsProcessor(app.get(JobRegistry));
});
afterAll(async () => {
  await app.close();
  await ai.close();
});

describe('prospecção com OpenStreetMap (PLACES_PROVIDER=osm)', () => {
  it('estimativa sem custo, execução com proveniência openstreetmap, detalhes fora do teto e sem retenção da Google', async () => {
    const o = await seedOrg(db);
    const sales = await login(server, o.users.sales.email);
    const est = await sales.post('/v1/prospecting/estimates', {
      segment: 'Restaurantes',
      city: 'Belo Horizonte - MG',
      radius_m: 1500,
      max_calls: 7,
    });
    expect(est.status).toBe(200);
    expect(est.body).toMatchObject({
      source: 'openstreetmap',
      simulated: false,
      estimated_cost: { amount: 0 },
      sku: 'OpenStreetMap Overpass (sem custo)',
    });
    const run = await sales.post('/v1/prospecting/searches', { estimate_id: est.body.estimate_id }, key());
    expect(run.status).toBe(202);
    expect(run.body).toMatchObject({ source: 'openstreetmap', simulated: false });
    const done = await processor.process({
      name: 'prospecting.run',
      data: { organizationId: o.org.id, runId: run.body.id },
    } as never);
    // 1 geocode + 1 Overpass no raio inteiro (sem os 6 pontos da grade da Google).
    expect(done).toMatchObject({ status: 'COMPLETED', calls_made: 2, candidates_count: 2, source: 'openstreetmap' });
    expect(requests.some((u) => u.includes('googleapis'))).toBe(false);

    const page = await sales.get(`/v1/prospecting/searches/${run.body.id}/candidates?view=new`);
    expect(page.status).toBe(200);
    const aberto = page.body.items.find((c: any) => c.place_id === 'osm:node/101');
    expect(aberto).toMatchObject({
      source: 'openstreetmap',
      simulated: false,
      display_name: 'Restaurante Aberto',
      formatted_address: 'Rua da Bahia, 10 - Belo Horizonte - MG',
    });
    const lc = contract('LeadCandidate');
    for (const k of lc.required!) expect(aberto).toHaveProperty(k);
    expect(extraKeys(aberto, lc.properties!)).toEqual([]);
    const ps = contract('ProspectingSearch');
    expect(extraKeys(est.body, ps.$defs!.estimate!.properties)).toEqual([]);
    expect(extraKeys(run.body, ps.$defs!.run!.properties)).toEqual([]);
    const src = await db.leadSource.findFirstOrThrow({ where: { organizationId: o.org.id, placeId: 'osm:node/101' } });
    expect(src.source).toBe('openstreetmap');

    // Teto diário (3) já tem 2 chamadas da busca; detalhes OSM não contam e passam mesmo repetidos.
    for (const id of ['osm:node/101', 'osm:way/202']) {
      const d = await sales.post(`/v1/prospecting/candidates/${encodeURIComponent(id)}/details`, {}, key());
      expect(d.status).toBe(200);
      expect(d.body.source).toBe('openstreetmap');
    }
    const det = await db.company.findFirstOrThrow({ where: { organizationId: o.org.id, placeId: 'osm:node/101' } });
    expect(det).toMatchObject({ websiteIsSocialOnly: true, hasPhone: true, rating: null, userRatingCount: null });

    // Vencido o marcador de revalidação, a retenção da Google não apaga conteúdo OSM.
    await db.$executeRaw`UPDATE prospecting.companies SET expires_at = now() - interval '1 minute',
      details_expires_at = now() - interval '1 minute' WHERE organization_id = ${o.org.id}::uuid`;
    await app.get(ProspectingService).purgeExpiredPlacesContent();
    const kept = await db.company.findFirstOrThrow({ where: { organizationId: o.org.id, placeId: 'osm:node/101' } });
    expect(kept).toMatchObject({ displayName: 'Restaurante Aberto', nationalPhoneNumber: '+55 31 3333-0101' });
    const again = await sales.get(`/v1/prospecting/searches/${run.body.id}/candidates?view=new`);
    expect(again.body.items.find((c: any) => c.place_id === 'osm:node/101').display_name).toBe('Restaurante Aberto');
  });
});
