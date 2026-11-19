/**
 * Configurações (FR-USER-001, FR-ADMIN-003, FR-INT-003): perfil, site da organização e conexão da sessão
 * WhatsApp por QR/código contra um gateway FALSO. Nenhum teste fala com o WhatsApp nem envia mensagem.
 */
import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@fareja/database';
import Redis from 'ioredis';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { inject } from 'vitest';

import { APP_CONFIG, type AppConfig } from '../src/config/env';
import { bootApp, fakeServer, flushRedis, healthyAi, key, login, seedOrg } from './helpers';

const GW_TOKEN = 'gateway-internal-token-for-tests-00000000';
const SESSION = 'cfg-teste-01';
const QR = 'QR-SECRETO-CFG@ref,noise,identity,adv';
const CODE = 'WXYZ-9876';

let app: INestApplication;
let db: PrismaClient;
let server: any;
let config: AppConfig;
let ai: Awaited<ReturnType<typeof fakeServer>>;
let gw: Awaited<ReturnType<typeof fakeServer>>;
let A: Awaited<ReturnType<typeof seedOrg>>;
let B: Awaited<ReturnType<typeof seedOrg>>;
type Client = Awaited<ReturnType<typeof login>>;
let owner: Client, admin: Client, sales: Client, viewer: Client, otherOwner: Client;

/** Gateway falso com a máquina de estados mínima do contrato interno (§4). */
const gwState = { mode: 'baileys' as 'baileys' | 'simulated', state: 'idle', down: false };
const gatewayHandler = (r: { method: string; path: string; headers: any; body: any }) => {
  if (r.headers.authorization !== `Bearer ${GW_TOKEN}`) return { status: 401, body: { code: 'UNAUTHENTICATED' } };
  if (gwState.down) return { status: 500, body: { code: 'INTERNAL_ERROR' } };
  const base = `/internal/v1/sessions/${SESSION}`;
  const snap = () => ({
    session_id: SESSION,
    organization_id: 'x',
    mode: gwState.mode,
    state: gwState.state,
    qr: gwState.state === 'qr_pending' ? QR : null,
    pairing_code: gwState.state === 'pairing_code_pending' ? CODE : null,
    pairing_expires_at: ['qr_pending', 'pairing_code_pending'].includes(gwState.state)
      ? new Date(Date.now() + 20_000).toISOString()
      : null,
    reconnect_attempt: 0,
    last_disconnect_reason: null,
    updated_at: new Date().toISOString(),
  });
  if (r.method === 'GET' && r.path === `${base}/status`) return { status: 200, body: snap() };
  if (r.method === 'POST' && r.path === `${base}/pairing`) {
    if (gwState.mode !== 'baileys') return { status: 409, body: { code: 'PAIRING_NOT_ALLOWED' } };
    if (gwState.state === 'open') return { status: 409, body: { code: 'SESSION_BUSY' } };
    gwState.state = r.body.method === 'qr' ? 'qr_pending' : 'pairing_code_pending';
    return { status: 202, body: snap() };
  }
  if (r.method === 'POST' && r.path === `${base}/logout`) {
    if (r.body?.confirm_session_id !== SESSION) return { status: 422, body: { code: 'CONFIRMATION_REQUIRED' } };
    gwState.state = 'logged_out';
    return { status: 200, body: snap() };
  }
  return { status: 404, body: { code: 'NOT_FOUND' } };
};

beforeAll(async () => {
  await flushRedis();
  ai = await fakeServer(healthyAi);
  gw = await fakeServer(gatewayHandler);
  ({ app, db, server } = await bootApp({
    AI_ENGINE_URL: ai.url,
    MESSAGING_PROVIDER: 'whatsapp_gateway',
    GATEWAY_URL: gw.url,
    GATEWAY_INTERNAL_TOKEN: GW_TOKEN,
    GATEWAY_SEND_SIGNING_SECRET: 'gateway-signing-secret-for-tests-0000000',
    GATEWAY_SESSION_ID: SESSION,
    GATEWAY_ORGANIZATION_ID: randomUUID(),
    BACKEND_CALLBACK_TOKEN: 'backend-callback-token-for-tests-0000000',
  }));
  A = await seedOrg(db);
  B = await seedOrg(db, ['owner']);
  config = app.get<AppConfig>(APP_CONFIG);
  config.GATEWAY_ORGANIZATION_ID = A.org.id; // org só existe depois do boot
  [owner, admin, sales, viewer, otherOwner] = await Promise.all([
    login(server, A.users.owner.email),
    login(server, A.users.admin.email),
    login(server, A.users.sales.email),
    login(server, A.users.viewer.email),
    login(server, B.users.owner.email),
  ]);
});
afterAll(async () => {
  await app.close();
  await Promise.all([ai.close(), gw.close()]);
  for (const k of Object.keys(process.env).filter((k) => k.startsWith('GATEWAY_') || k === 'BACKEND_CALLBACK_TOKEN'))
    delete process.env[k];
  process.env.MESSAGING_PROVIDER = 'simulated';
});

describe('PATCH /v1/users/me (FR-USER-001)', () => {
  it('qualquer papel altera só o próprio nome; tamanho validado; campo extra recusado; auditoria sem o nome', async () => {
    const res = await viewer.patch('/v1/users/me', { display_name: '  Victor Leitura  ' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: A.users.viewer.id, email: A.users.viewer.email, display_name: 'Victor Leitura' });
    expect((await viewer.get('/v1/auth/session')).body.user.display_name).toBe('Victor Leitura');
    expect((await db.user.findUniqueOrThrow({ where: { id: A.users.owner.id } })).displayName).toBe('owner teste');

    for (const body of [
      { display_name: 'x' },
      { display_name: 'a'.repeat(121) },
      { display_name: 'Ok Nome', email: 'x@y.z' },
    ])
      expect((await viewer.patch('/v1/users/me', body)).status).toBe(422);

    const log = await db.auditLog.findFirstOrThrow({
      where: { action: 'user.profile_updated', actorUserId: A.users.viewer.id },
    });
    expect(JSON.stringify(log.payload)).not.toContain('Victor');
  });
});

describe('/v1/organizations/current (FR-ADMIN-003)', () => {
  it('todos leem; só owner/admin gravam o site; só http/https; null apaga; auditoria sem o valor', async () => {
    expect((await viewer.get('/v1/organizations/current')).body).toMatchObject({ id: A.org.id, website: null });
    for (const c of [sales, viewer])
      expect((await c.patch('/v1/organizations/current', { website: 'https://x.test' })).status).toBe(403);

    const ok = await admin.patch('/v1/organizations/current', { website: 'https://padaria-ficticia.test/' });
    expect(ok.status).toBe(200);
    expect(ok.body.website).toBe('https://padaria-ficticia.test/');
    expect((await otherOwner.get('/v1/organizations/current')).body).toMatchObject({ id: B.org.id, website: null });

    for (const website of ['javascript:alert(1)', 'ftp://x.test', 'padaria.test', `https://x.test/${'a'.repeat(2050)}`])
      expect((await owner.patch('/v1/organizations/current', { website })).status).toBe(422);
    expect((await owner.patch('/v1/organizations/current', { name: 'Outro' })).status).toBe(422);

    expect((await owner.patch('/v1/organizations/current', { website: null })).body.website).toBeNull();
    const logs = await db.auditLog.findMany({ where: { organizationId: A.org.id, action: 'organization.updated' } });
    expect(logs).toHaveLength(2);
    expect(JSON.stringify(logs.map((l) => l.payload))).not.toContain('padaria');
  });
});

describe('conexão WhatsApp (FR-INT-003)', () => {
  it('sales e viewer: 403 nas três rotas; outra organização: 404', async () => {
    for (const c of [sales, viewer]) {
      expect((await c.get('/v1/messaging/whatsapp/pairing')).status).toBe(403);
      expect((await c.post('/v1/messaging/whatsapp/pairing', { method: 'qr' }, key())).status).toBe(403);
      expect((await c.post('/v1/messaging/whatsapp/logout', {}, key())).status).toBe(403);
    }
    expect((await otherOwner.get('/v1/messaging/whatsapp/pairing')).status).toBe(404);
    expect((await otherOwner.post('/v1/messaging/whatsapp/pairing', { method: 'qr' }, key())).status).toBe(404);
    expect((await otherOwner.post('/v1/messaging/whatsapp/logout', {}, key())).status).toBe(404);
    expect(gw.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });

  it('QR: POST sem segredo (idempotente), GET com QR e no-store, status nunca traz QR; nada vaza em log/Redis/auditoria', async () => {
    const out: string[] = [];
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation((c: string | Uint8Array) => {
      out.push(String(c));
      return true;
    });
    try {
      gwState.state = 'idle';
      const k = key();
      const start = await owner.post('/v1/messaging/whatsapp/pairing', { method: 'qr' }, k);
      expect(start.status).toBe(202);
      expect(start.body).toEqual({ status: 'PAIRING_STARTED', method: 'qr' });
      expect(start.headers['cache-control']).toBe('no-store');
      // Repetição com a mesma chave: mesma resposta, sem novo efeito no gateway.
      const posts = () => gw.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/pairing')).length;
      const before = posts();
      expect((await owner.post('/v1/messaging/whatsapp/pairing', { method: 'qr' }, k)).body).toEqual(start.body);
      expect(posts()).toBe(before);

      const cur = await admin.get('/v1/messaging/whatsapp/pairing');
      expect(cur.status).toBe(200);
      expect(cur.headers['cache-control']).toBe('no-store');
      expect(cur.body).toMatchObject({
        gateway_mode: 'baileys',
        connection: 'pairing',
        method: 'qr',
        qr: QR,
        pairing_code: null,
      });
      expect(Date.parse(cur.body.expires_at)).toBeGreaterThan(Date.now());

      const status = await sales.get('/v1/messaging/status');
      expect(status.body.connection).toBe('pairing');
      expect(JSON.stringify(status.body)).not.toMatch(/SECRETO|qr|pairing_code/);

      const redis = new Redis(inject('redisUrl'));
      const keys = await redis.keys('*');
      const values = await Promise.all(
        keys.map((k2) => redis.type(k2).then((t) => (t === 'string' ? redis.get(k2) : ''))),
      );
      await redis.quit();
      expect(values.join('\n')).not.toContain('SECRETO');

      const logs = await db.auditLog.findMany({ where: { organizationId: A.org.id, targetType: 'whatsapp_session' } });
      expect(logs.map((l) => l.action)).toContain('whatsapp.pairing_started');
      expect(logs.filter((l) => l.action === 'whatsapp.pairing_viewed')).toHaveLength(1); // GET auditado, sem repetir
      expect(JSON.stringify(logs)).not.toMatch(/SECRETO|WXYZ/);
    } finally {
      spy.mockRestore();
    }
    expect(out.join('')).not.toMatch(/SECRETO|WXYZ/);
  });

  it('código: E.164 validado, gateway recebe só dígitos, código exibido; desconectar; gateway fora → 503', async () => {
    expect(
      (await owner.post('/v1/messaging/whatsapp/pairing', { method: 'code', phone_e164: '11987654321' }, key())).status,
    ).toBe(422);
    const start = await owner.post(
      '/v1/messaging/whatsapp/pairing',
      { method: 'code', phone_e164: '+5511987654321' },
      key(),
    );
    expect(start.status).toBe(202);
    expect(JSON.stringify(start.body)).not.toContain('5511987654321');
    expect(gw.calls.at(-1)!.body).toEqual({ method: 'code', phone: '5511987654321' });
    expect((await owner.get('/v1/messaging/whatsapp/pairing')).body).toMatchObject({
      method: 'code',
      pairing_code: CODE,
      qr: null,
    });
    const logs = await db.auditLog.findMany({
      where: { organizationId: A.org.id, action: 'whatsapp.pairing_started' },
    });
    expect(JSON.stringify(logs)).not.toContain('987654321');

    gwState.state = 'open';
    const busy = await owner.post('/v1/messaging/whatsapp/pairing', { method: 'qr' }, key());
    expect(busy.status).toBe(409);
    expect(busy.body.code).toBe('SESSION_BUSY');

    const out = await admin.post('/v1/messaging/whatsapp/logout', {}, key());
    expect(out.status).toBe(200);
    expect(out.body).toEqual({ status: 'LOGGED_OUT', connection: 'logged_out' });
    expect(gw.calls.at(-1)!.body).toEqual({ confirm_session_id: SESSION });

    gwState.down = true;
    try {
      const down = await owner.get('/v1/messaging/whatsapp/pairing');
      expect(down.status).toBe(503);
      expect(down.body.code).toBe('GATEWAY_UNAVAILABLE');
    } finally {
      gwState.down = false;
    }
  });

  it('modo simulado (gateway ou servidor) recusa conexão real com 409 explicativo e não envia nada', async () => {
    gwState.mode = 'simulated';
    gwState.state = 'open';
    try {
      const r = await owner.post('/v1/messaging/whatsapp/pairing', { method: 'qr' }, key());
      expect(r.status).toBe(409);
      expect(r.body.code).toBe('REAL_SESSION_DISABLED');
      expect(r.body.detail).toMatch(/MESSAGING_MODE/);
      const lo = await owner.post('/v1/messaging/whatsapp/logout', {}, key());
      expect(lo.status).toBe(409);
      expect(gw.calls.some((c) => c.path.endsWith('/messages'))).toBe(false);
    } finally {
      gwState.mode = 'baileys';
    }

    config.MESSAGING_PROVIDER = 'simulated';
    try {
      const calls = gw.calls.length;
      const r = await owner.get('/v1/messaging/whatsapp/pairing');
      expect(r.status).toBe(409);
      expect(r.body.detail).toMatch(/MESSAGING_PROVIDER/);
      expect(gw.calls.length).toBe(calls);
    } finally {
      config.MESSAGING_PROVIDER = 'whatsapp_gateway';
    }
  });
});
