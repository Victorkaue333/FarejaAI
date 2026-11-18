import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { MembershipRole, PrismaClient } from '@fareja/database';
import Redis from 'ioredis';
import request from 'supertest';
import { inject } from 'vitest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PRISMA } from '../src/infra/infra.module';
import { hashPassword } from '../src/modules/auth/auth.service';
import { ensureDefaultTemplates } from '../src/modules/studio/default-templates';

export const WEB_ORIGIN = 'http://localhost:3000';
export const PASSWORD = 'senha-de-teste-123';
export const AI_TOKEN = 'ai-internal-token-for-tests-000000000000';

// --- servidor HTTP falso (AI Engine, gateway) ---

export interface FakeRequest {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: any;
}
export type FakeHandler = (
  req: FakeRequest,
) => { status: number; body?: unknown } | Promise<{ status: number; body?: unknown }>;

export async function fakeServer(handler: FakeHandler) {
  const calls: FakeRequest[] = [];
  let current = handler;
  const server: Server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => (raw += c.toString('utf8')));
    req.on('end', () => {
      const r: FakeRequest = {
        method: req.method ?? 'GET',
        path: req.url ?? '/',
        headers: req.headers,
        body: raw ? JSON.parse(raw) : undefined,
      };
      calls.push(r);
      void Promise.resolve(current(r)).then(({ status, body }) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(body === undefined ? '' : JSON.stringify(body));
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    set(h: FakeHandler) {
      current = h;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export const classification = (over: Record<string, unknown> = {}, signals: Record<string, boolean> = {}) => ({
  schema_version: '1',
  run_id: randomUUID(),
  model: 'fake-model',
  intent: 'QUESTION_SERVICE',
  intent_confidence: 0.92,
  objections: [],
  signals: { requests_human: false, opt_out: false, purchase_intent: false, ...signals },
  recommended_action: 'RESPOND',
  language: 'pt-BR',
  ...over,
});
export const suggestion = (over: Record<string, unknown> = {}) => ({
  schema_version: '1',
  run_id: randomUUID(),
  text: 'Olá! Posso explicar como funciona o site.',
  recommended_action: 'RESPOND',
  confidence: 0.9,
  citations: [],
  guardrail_flags: [],
  requires_human_review: false,
  ...over,
});

/** AI Engine falso "saudável": classifica, sugere, health ok. */
export const healthyAi: FakeHandler = (r) => {
  if (r.path === '/health') return { status: 200, body: { status: 'ok', ollama: 'reachable', index: 'loaded' } };
  if (r.path === '/v1/providers/check')
    return { status: 200, body: { reachable: true, model_available: true, model: 'qwen3:8b', models: ['qwen3:8b'] } };
  if (r.path === '/v1/classify') return { status: 200, body: classification() };
  if (r.path === '/v1/suggest-reply') return { status: 200, body: suggestion() };
  if (r.path === '/v1/knowledge/index') return { status: 202, body: { indexed: 1, index_version: 'idx-1' } };
  return { status: 404, body: { code: 'NOT_FOUND' } };
};

// --- aplicação ---

export async function bootApp(env: Record<string, string> = {}) {
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: inject('databaseUrl'),
    REDIS_URL: inject('redisUrl'),
    AI_INTERNAL_TOKEN: AI_TOKEN,
    SESSION_SECRET: 'session-secret-for-tests-0000000000000000',
    WEB_ORIGIN,
    MESSAGING_PROVIDER: 'simulated',
    ...env,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app: INestApplication = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
  const db = app.get<PrismaClient>(PRISMA);
  return { app, db, server: app.getHttpServer() };
}

export async function flushRedis() {
  const r = new Redis(inject('redisUrl'));
  await r.flushdb();
  await r.quit();
}

// --- dados fictícios ---

/** Catálogo válido mínimo: sem ele o validador comercial falha fechado em toda menção a serviço (S4). */
export const TEST_CATALOG = [{ service_id: 'site', name: 'Site institucional', aliases: ['site'], price_text: null }];

let seq = 0;
export async function seedOrg(db: PrismaClient, roles: MembershipRole[] = ['owner', 'admin', 'sales', 'viewer']) {
  const tag = `${Date.now()}${++seq}`;
  const org = await db.organization.create({ data: { name: `Org Teste ${tag} (fictícia)` } });
  await db.appSettings.create({ data: { organizationId: org.id, serviceCatalog: TEST_CATALOG } });
  await db.$transaction((tx) => ensureDefaultTemplates(tx, org.id));
  const passwordHash = await hashPassword(PASSWORD);
  const users: Record<string, { id: string; email: string }> = {};
  for (const role of roles) {
    const email = `${role}.${tag}@exemplo.test`;
    const u = await db.user.create({ data: { email, displayName: `${role} teste`, passwordHash } });
    await db.membership.create({ data: { organizationId: org.id, userId: u.id, role } });
    users[role] = { id: u.id, email };
  }
  return { org, users: users as Record<MembershipRole, { id: string; email: string }> };
}

export async function seedLead(
  db: PrismaClient,
  organizationId: string,
  over: { status?: any; phone?: string; score?: number | null } = {},
) {
  const company = await db.company.create({
    data: {
      organizationId,
      placeId: `test-place-${randomUUID()}`,
      displayName: 'Padaria Fictícia',
      normalizedPhone: over.phone ?? `+55119${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
      fetchedAt: new Date(),
      expiresAt: new Date(Date.now() + 86_400_000),
      score: over.score === undefined ? 60 : over.score,
      rulesVersion: over.score === null ? null : 'score-v1',
      scoreBreakdown: [{ rule: 'HAS_PHONE', points: 20, reason: 'telefone presente' }],
    },
  });
  const status = over.status ?? 'NEW';
  const lead = await db.lead.create({
    data: { organizationId, companyId: company.id, status, ...(status === 'LOST' ? { lostReason: 'OTHER' } : {}) },
  });
  return { company, lead };
}

/** Cliente HTTP com cookie de sessão e Origin do frontend (CSRF). */
export async function login(server: unknown, email: string, password = PASSWORD) {
  const agent = request.agent(server as Parameters<typeof request.agent>[0]);
  const res = await agent.post('/v1/auth/login').set('Origin', WEB_ORIGIN).send({ email, password });
  if (res.status !== 204) throw new Error(`login falhou: ${res.status} ${JSON.stringify(res.body)}`);
  const withOrigin = (t: request.Test) => t.set('Origin', WEB_ORIGIN);
  return {
    agent,
    get: (url: string) => agent.get(url),
    post: (url: string, body?: object, key?: string) => {
      const t = withOrigin(agent.post(url));
      if (key) t.set('Idempotency-Key', key);
      return t.send(body ?? {});
    },
    patch: (url: string, body: object) => withOrigin(agent.patch(url)).send(body),
    put: (url: string, body: unknown) => withOrigin(agent.put(url)).send(body as object),
  };
}

export const key = () => `test-${randomUUID()}`;
