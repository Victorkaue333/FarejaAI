import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@fareja/database';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { hashPassword } from '../src/modules/auth/auth.service';
import { bootApp, fakeServer, flushRedis, healthyAi, login, PASSWORD, seedLead, seedOrg, WEB_ORIGIN } from './helpers';

let app: INestApplication;
let db: PrismaClient;
let server: any;
let ai: Awaited<ReturnType<typeof fakeServer>>;
let org: Awaited<ReturnType<typeof seedOrg>>;

beforeAll(async () => {
  await flushRedis();
  ai = await fakeServer(healthyAi);
  ({ app, db, server } = await bootApp({ AI_ENGINE_URL: ai.url }));
  org = await seedOrg(db);
});
afterAll(async () => {
  await app.close();
  await ai.close();
});

describe('health (/v1/health)', () => {
  it('200 ok com banco, Redis e IA de pé; ecoa X-Request-ID', async () => {
    const res = await request(server).get('/v1/health').set('X-Request-ID', 'req-test-0001');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', checks: { db: 'up', redis: 'up', ai_engine: 'up' } });
    expect(res.headers['x-request-id']).toBe('req-test-0001');
  });
  it('200 degraded com o AI Engine fora (não 503)', async () => {
    ai.set(() => ({ status: 503, body: { code: 'AI_UNAVAILABLE' } }));
    const res = await request(server).get('/v1/health');
    ai.set(healthyAi);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'degraded', checks: { db: 'up', ai_engine: 'down' } });
  });
});

describe('sessão (FR-AUTH-001, T-AUTH-001)', () => {
  it('login, sessão e logout com cookie httpOnly SameSite=Lax; hash do token no banco', async () => {
    const c = await login(server, org.users.sales.email);
    const s = await c.get('/v1/auth/session');
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({
      user: { email: org.users.sales.email },
      role: 'sales',
      organization: { id: org.org.id },
    });
    const sessions = await db.session.findMany({ where: { userId: org.users.sales.id } });
    expect(sessions[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);

    const out = await c.post('/v1/auth/logout');
    expect(out.status).toBe(204);
    expect((await c.get('/v1/auth/session')).status).toBe(401);
    expect((await db.session.findUniqueOrThrow({ where: { id: sessions[0]!.id } })).revokedAt).not.toBeNull();
  });

  it('cookie de sessão com atributos seguros (Secure só fora de localhost)', async () => {
    const res = await request(server)
      .post('/v1/auth/login')
      .set('Origin', WEB_ORIGIN)
      .send({ email: org.users.viewer.email, password: PASSWORD });
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/fareja_session=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).not.toMatch(/Secure/);
  });

  it('credencial inválida → 401 ProblemDetails com requestId; sem sessão → 401', async () => {
    const res = await request(server)
      .post('/v1/auth/login')
      .set('Origin', WEB_ORIGIN)
      .send({ email: org.users.admin.email, password: 'errada-123456' });
    expect(res.status).toBe(401);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body).toMatchObject({
      status: 401,
      code: 'INVALID_CREDENTIALS',
      requestId: res.headers['x-request-id'],
    });
    expect((await request(server).get('/v1/leads')).body.code).toBe('UNAUTHENTICATED');
  });

  it('login sem senha de desenvolvimento não existe fora de NODE_ENV=development → 404, sem cookie', async () => {
    const res = await request(server).post('/v1/auth/dev-login').set('Origin', WEB_ORIGIN);
    expect(res.status).toBe(404);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('limite de tentativas de login → 429', async () => {
    const email = org.users.owner.email;
    let last = 0;
    for (let i = 0; i < 6; i++) {
      last = (
        await request(server)
          .post('/v1/auth/login')
          .set('Origin', WEB_ORIGIN)
          .send({ email, password: 'errada-000000' })
      ).status;
    }
    expect(last).toBe(429);
  });

  it('só falhas contam no limite: logins válidos repetidos do mesmo IP seguem passando', async () => {
    for (let i = 0; i < 22; i++) {
      const r = await request(server)
        .post('/v1/auth/login')
        .set('Origin', WEB_ORIGIN)
        .send({ email: org.users.viewer.email, password: PASSWORD });
      expect(r.status).toBe(204);
    }
  });

  it('CSRF: comando sem Origin/Referer/X-Requested-With ou com Origin estranha → 403', async () => {
    const c = await login(server, org.users.admin.email);
    const noOrigin = await c.agent
      .post('/v1/organizations/current/members')
      .send({ email: 'x@exemplo.test', role: 'viewer' });
    expect(noOrigin.body.code).toBe('CSRF_REJECTED');
    const evil = await c.agent
      .post('/v1/organizations/current/members')
      .set('Origin', 'https://evil.example')
      .send({ email: 'x@exemplo.test', role: 'viewer' });
    expect(evil.status).toBe(403);
    const cli = await c.agent
      .post('/v1/organizations/current/members')
      .set('X-Requested-With', 'fareja-cli')
      .send({ email: 'cli@exemplo.test', role: 'viewer' });
    expect(cli.status).toBe(201);
  });
});

describe('organização e membros (FR-AUTH-002/003)', () => {
  it('usuário sem organização: 403 ORGANIZATION_REQUIRED até criar a sua (vira owner)', async () => {
    await db.user.create({
      data: { email: 'novo.usuario@exemplo.test', displayName: 'Novo', passwordHash: await hashPassword(PASSWORD) },
    });
    const c = await login(server, 'novo.usuario@exemplo.test');
    expect((await c.get('/v1/leads')).body.code).toBe('ORGANIZATION_REQUIRED');
    const created = await c.post('/v1/organizations', { name: 'Agência Nova (fictícia)' });
    expect(created.status).toBe(201);
    expect(created.body.role).toBe('owner');
    expect((await c.get('/v1/leads')).status).toBe(200);
    expect((await c.get('/v1/studio/templates')).body.items.length).toBeGreaterThanOrEqual(3);
    expect((await c.post('/v1/organizations', { name: 'Outra' })).status).toBe(409);
  });

  it('convite: owner/admin convidam; sales/viewer 403; papel owner recusado; auditado', async () => {
    const admin = await login(server, org.users.admin.email);
    const inv = await admin.post('/v1/organizations/current/members', {
      email: 'Convidado@Exemplo.test',
      role: 'sales',
    });
    expect(inv.status).toBe(201);
    expect(inv.body).toMatchObject({ email: 'convidado@exemplo.test', role: 'sales', status: 'invited' });
    expect(
      (await admin.post('/v1/organizations/current/members', { email: 'convidado@exemplo.test', role: 'sales' }))
        .status,
    ).toBe(409);
    expect(
      (await admin.post('/v1/organizations/current/members', { email: 'dono@exemplo.test', role: 'owner' })).status,
    ).toBe(422);
    for (const role of ['sales', 'viewer'] as const) {
      const c = await login(server, org.users[role].email);
      expect(
        (await c.post('/v1/organizations/current/members', { email: `n.${role}@exemplo.test`, role: 'viewer' })).status,
      ).toBe(403);
      expect((await c.get('/v1/organizations/current/members')).status).toBe(200);
    }
    expect(
      await db.auditLog.count({ where: { organizationId: org.org.id, action: 'member.invited' } }),
    ).toBeGreaterThanOrEqual(1);
  });
});

describe('OpenAPI gerado × contrato (openapi.backend.v1.yaml)', () => {
  it('toda rota implementada existe no contrato; pendentes = só campaigns', async () => {
    const doc = (await request(server).get('/v1/docs-json')).body as { paths: Record<string, object> };
    const norm = (p: string) => p.replace(/\{[^}]+\}/g, '{}');
    const ours = new Set(
      Object.entries(doc.paths).flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m.toUpperCase()} ${norm(p)}`)),
    );
    const contract = parse(readFileSync(join(__dirname, '../../docs/contracts/openapi.backend.v1.yaml'), 'utf8')) as {
      paths: Record<string, Record<string, unknown>>;
    };
    const theirs = new Set(
      Object.entries(contract.paths).flatMap(([p, ops]) =>
        Object.keys(ops)
          .filter((m) => ['get', 'post', 'put', 'patch', 'delete'].includes(m))
          .map((m) => `${m.toUpperCase()} ${norm(p)}`),
      ),
    );
    const extra = [...ours].filter((r) => !theirs.has(r));
    const missing = [...theirs].filter((r) => !ours.has(r)).sort();
    // Toda rota implementada precisa estar no contrato.
    expect(extra.sort()).toEqual([]);
    expect(missing.every((r) => r.includes('/v1/campaigns'))).toBe(true);
    // Registro explícito do que falta (campanhas fora desta fase).
    expect(missing).toMatchInlineSnapshot(`
      [
        "GET /v1/campaigns",
        "POST /v1/campaigns",
        "POST /v1/campaigns/{}/approval",
        "POST /v1/campaigns/{}/drafts",
        "POST /v1/campaigns/{}/schedule",
      ]
    `);
  });
});

describe('rotas só de desenvolvimento', () => {
  it('simulated-inbound responde 404 em production (e docs-json não existe)', async () => {
    const { lead } = await seedLead(db, org.org.id);
    const conv = await db.conversation.create({
      data: { organizationId: org.org.id, leadId: lead.id, channel: 'SIMULATED', isSimulated: true },
    });
    const prod = await bootApp({ AI_ENGINE_URL: ai.url, NODE_ENV: 'production' });
    try {
      const c = await login(prod.server, org.users.sales.email);
      const res = await c.post(`/v1/conversations/${conv.id}/simulated-inbound`, { text: 'oi' }, 'test-key-prod-0001');
      expect(res.status).toBe(404);
      expect((await request(prod.server).get('/v1/docs-json')).status).toBe(404);
    } finally {
      await prod.app.close();
      process.env.NODE_ENV = 'test';
    }
  });
});
