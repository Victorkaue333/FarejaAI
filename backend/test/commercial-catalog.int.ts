import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@fareja/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, fakeServer, flushRedis, healthyAi, login, seedOrg, TEST_CATALOG } from './helpers';

/** T-ADMIN-001 (FR-ADMIN-001, Fase 1.4): GET/PUT /v1/settings/commercial-catalog. */
let app: INestApplication;
let db: PrismaClient;
let server: any;
let ai: Awaited<ReturnType<typeof fakeServer>>;
let A: Awaited<ReturnType<typeof seedOrg>>;
let B: Awaited<ReturnType<typeof seedOrg>>;

const URL = '/v1/settings/commercial-catalog';
const CATALOG = {
  version: 2,
  services: [
    {
      service_id: 'site',
      name: ' Site institucional ',
      aliases: ['site'],
      price_text: 'R$ 1.500',
      lead_time_text: '15 dias úteis',
    },
  ],
  discount_policy: { max_percent: 10, condition: 'pagamento à vista' },
  free_offers: [{ description: 'primeira visita técnica' }],
};

beforeAll(async () => {
  await flushRedis();
  ai = await fakeServer(healthyAi);
  ({ app, db, server } = await bootApp({ AI_ENGINE_URL: ai.url }));
  A = await seedOrg(db);
  B = await seedOrg(db);
});
afterAll(async () => {
  await app.close();
  await ai.close();
});

describe('catálogo comercial (settings)', () => {
  it('GET para qualquer papel: legado vira v2 com revision 0', async () => {
    const viewer = await login(server, A.users.viewer.email);
    const res = await viewer.get(URL);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ version: 2, revision: 0, services: TEST_CATALOG });
  });

  it('PUT só owner/admin; sales e viewer → 403 sem mudar nada', async () => {
    for (const role of ['sales', 'viewer'] as const) {
      const c = await login(server, A.users[role].email);
      expect((await c.put(URL, CATALOG)).status).toBe(403);
    }
    expect((await db.appSettings.findUniqueOrThrow({ where: { organizationId: A.org.id } })).serviceCatalog).toEqual(
      TEST_CATALOG,
    );
  });

  it('PUT grava normalizado, incrementa revision (a enviada precisa ser a atual) e audita sem conteúdo livre', async () => {
    const admin = await login(server, A.users.admin.email);
    const stale = await admin.put(URL, { ...CATALOG, revision: 99 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('CATALOG_REVISION_CONFLICT');
    expect((await admin.get(URL)).body.revision).toBe(0);
    const first = await admin.put(URL, { ...CATALOG, revision: 0 });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ version: 2, revision: 1, services: [{ name: 'Site institucional' }] });
    const owner = await login(server, A.users.owner.email);
    expect((await owner.put(URL, CATALOG)).body.revision).toBe(2);
    expect((await admin.get(URL)).body).toEqual({
      ...CATALOG,
      revision: 2,
      services: [{ ...CATALOG.services[0], name: 'Site institucional' }],
    });

    const audits = await db.auditLog.findMany({
      where: { organizationId: A.org.id, action: 'commercial_catalog.updated' },
      orderBy: { createdAt: 'asc' },
    });
    expect(audits.map((a) => a.payload)).toEqual([
      { revision: 1, services: 1, discount_policy: true, free_offers: 1 },
      { revision: 2, services: 1, discount_policy: true, free_offers: 1 },
    ]);
    expect(JSON.stringify(audits)).not.toMatch(/Site institucional|1\.500|à vista|visita/);
  });

  it('PUTs simultâneos nunca repetem revision', async () => {
    const admin = await login(server, A.users.admin.email);
    const res = await Promise.all([admin.put(URL, CATALOG), admin.put(URL, CATALOG), admin.put(URL, CATALOG)]);
    expect(res.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(res.map((r) => r.body.revision as number).sort()).toEqual([3, 4, 5]);
  });

  it.each([
    ['campo desconhecido', { ...CATALOG, allow_any_discount: true }],
    ['array legado (escrita só v2)', TEST_CATALOG],
    ['desconto sem condição', { ...CATALOG, discount_policy: { max_percent: 10 } }],
    ['service_id duplicado', { version: 2, services: [CATALOG.services[0], CATALOG.services[0]] }],
    ['gratuidade com campo extra', { ...CATALOG, free_offers: [{ description: 'visita', service_id: 'site' }] }],
  ])('PUT inválido (%s) → 422 e nada muda', async (_name, body) => {
    const admin = await login(server, A.users.admin.email);
    const before = (await admin.get(URL)).body;
    const res = await admin.put(URL, body);
    expect(res.status).toBe(422);
    expect((await admin.get(URL)).body).toEqual(before);
  });

  it('isolado por organização', async () => {
    const otherAdmin = await login(server, B.users.admin.email);
    expect((await otherAdmin.get(URL)).body).toEqual({ version: 2, revision: 0, services: TEST_CATALOG });
  });
});
