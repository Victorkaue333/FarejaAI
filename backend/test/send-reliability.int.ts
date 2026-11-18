import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@fareja/database';
import Redis from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';

import { APP_CONFIG, type AppConfig } from '../src/config/env';
import { REDIS } from '../src/infra/infra.module';
import { AuditService } from '../src/modules/audit/audit.module';
import { sha256Hex } from '../src/modules/conversations/whatsapp/gateway-contract';
import { SendReconciliationService } from '../src/modules/conversations/whatsapp/send-reconciliation';
import { AUTH_GRACE_S, authConsumedKey, authKey } from '../src/modules/conversations/whatsapp/whatsapp-gateway.channel';
import { bootApp, flushRedis, key, login, seedLead, seedOrg } from './helpers';

/**
 * Fase 1.4 B1/B2: falhas no meio do envio WhatsApp. Gateway falso que segue o contrato (só envia depois do
 * ALLOWED do backend) e pode derrubar a conexão antes/depois do verify. Nenhum envio real.
 */
const GW_TOKEN = 'gateway-internal-token-for-tests-00000000';
const CALLBACK = 'backend-callback-token-for-tests-0000000';
const SESSION = 'org-reliability-01';

type Mode = 'ok' | 'hang' | 'drop' | 'allow-then-drop' | 'allow-then-502' | 'allow-then-garbage' | 'allow-then-200';
let mode: Mode = 'ok';
let sends = 0; // vezes em que o gateway falso "entregou ao provedor" (após ALLOWED)
let app: INestApplication;
let db: PrismaClient;
let server: any;
let redis: Redis;
let gw: ReturnType<typeof createServer>;
let A: Awaited<ReturnType<typeof seedOrg>>;
let sales: Awaited<ReturnType<typeof login>>;
let config: AppConfig;

const verify = async (authorizationId: string, body: object) =>
  (
    await request(server)
      .post(`/internal/v1/messaging/authorizations/${authorizationId}/verify`)
      .set('Authorization', `Bearer ${CALLBACK}`)
      .send(body)
  ).body as { decision: string; reason?: string };

/** Resultado por autorização, como o gateway real grava (backend-contract §3.4). */
const results = new Map<string, Record<string, string>>();
let lookupDown = false;

async function gateway(req: IncomingMessage, res: ServerResponse) {
  let raw = '';
  for await (const c of req) raw += c;
  const reply = (status: number, body: unknown) =>
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  const lookup = req.url?.match(/\/sends\/([^/]+)$/);
  if (req.method === 'GET' && lookup) {
    if (lookupDown) return reply(503, { code: 'RESULT_STORE_UNAVAILABLE' });
    return reply(200, { authorization_id: lookup[1], ...(results.get(lookup[1]!) ?? { state: 'unknown' }) });
  }
  const b = JSON.parse(raw);
  if (mode === 'hang') return; // nunca responde: o backend estoura o timeout de 15 s
  if (mode === 'drop') return req.socket.destroy();
  const v = await verify(b.authorization.authorization_id, {
    organization_id: b.organization_id,
    session_id: SESSION,
    conversation_id: b.conversation_id,
    recipient: b.recipient,
    text_sha256: sha256Hex(b.text),
    expires_at: b.authorization.expires_at,
  });
  if (v.decision !== 'ALLOWED') return reply(403, { code: `BLOCKED_${v.reason}` });
  sends++;
  // Caminhos "allow-then-*": o gateway não sabe se o provedor entregou (fica consumed).
  results.set(b.authorization.authorization_id, { state: 'consumed' });
  if (mode === 'allow-then-drop') return req.socket.destroy();
  if (mode === 'allow-then-502') return reply(502, { code: 'SEND_FAILED' });
  if (mode === 'allow-then-garbage') return reply(202, { ok: true });
  if (mode === 'allow-then-200') return reply(200, { ok: true });
  reply(202, {
    authorization_id: b.authorization.authorization_id,
    external_message_id: `wamid-${randomUUID()}`,
    remote_jid: `${b.recipient}@s.whatsapp.net`,
    status: 'SENT_TO_PROVIDER',
  });
}

beforeAll(async () => {
  await flushRedis();
  redis = new Redis(inject('redisUrl'));
  gw = createServer((req, res) => void gateway(req, res)).listen(0, '127.0.0.1');
  await once(gw, 'listening');
  ({ app, db, server } = await bootApp({
    AI_ENGINE_URL: 'http://127.0.0.1:1', // IA não participa destes testes
    MESSAGING_PROVIDER: 'whatsapp_gateway',
    GATEWAY_URL: `http://127.0.0.1:${(gw.address() as AddressInfo).port}`,
    GATEWAY_INTERNAL_TOKEN: GW_TOKEN,
    GATEWAY_SEND_SIGNING_SECRET: 'gateway-signing-secret-for-tests-0000000',
    GATEWAY_SESSION_ID: SESSION,
    GATEWAY_ORGANIZATION_ID: randomUUID(),
    BACKEND_CALLBACK_TOKEN: CALLBACK,
  }));
  A = await seedOrg(db);
  config = app.get<AppConfig>(APP_CONFIG);
  config.GATEWAY_ORGANIZATION_ID = A.org.id;
  sales = await login(server, A.users.sales.email);
});
afterAll(async () => {
  await app.close();
  await Promise.all([new Promise((r) => gw.close(r)), redis.quit()]);
  for (const k of Object.keys(process.env).filter((k) => k.startsWith('GATEWAY_') || k === 'BACKEND_CALLBACK_TOKEN'))
    delete process.env[k];
  process.env.MESSAGING_PROVIDER = 'simulated';
});
beforeEach(() => {
  mode = 'ok';
});

async function waConversation() {
  const { lead, company } = await seedLead(db, A.org.id, { status: 'CONTACT_ALLOWED' });
  await db.contactPermission.create({
    data: {
      organizationId: A.org.id,
      leadId: lead.id,
      channel: 'WHATSAPP',
      normalizedContact: company.normalizedPhone!,
      legalBasis: 'CONSENT',
      evidence: 'teste',
    },
  });
  const res = await sales.post('/v1/conversations', { lead_id: lead.id }, key());
  return { lead, company, conv: res.body as { id: string } };
}
const send = (convId: string, k = key()) =>
  sales.post(`/v1/conversations/${convId}/messages`, { text: 'Olá! Seguem os detalhes.' }, k);
const outboundOf = (conversationId: string) =>
  db.message.findMany({ where: { conversationId, direction: 'OUTBOUND' }, orderBy: { createdAt: 'asc' } });
const authKeys = async () => (await redis.keys('wa:sendauth:*')).filter((k) => !k.endsWith(':consumed')).length;
const audits = (messageId: string, action: string) =>
  db.auditLog.findMany({ where: { targetId: messageId, action }, orderBy: { createdAt: 'asc' } });
const issuedAuth = async (messageId: string) =>
  (await audits(messageId, 'messaging.send_authorization.issued'))[0]!.payload as {
    authorization_id: string;
    expires_at: string;
  };
const afterExpiry = () => new Date(Date.now() + (config.GATEWAY_AUTH_TTL_S + AUTH_GRACE_S + 5) * 1000);
/** Chaves do Redis cujas escritas falham (o resto do Redis segue de pé). */
function failRedisSet(match: (k: string) => boolean) {
  const client = app.get<Redis>(REDIS);
  const real = client.set.bind(client) as (...a: unknown[]) => Promise<unknown>;
  return vi
    .spyOn(client, 'set')
    .mockImplementation(((k: string, ...rest: unknown[]) =>
      match(k) ? Promise.reject(new Error('connect ECONNREFUSED')) : real(k, ...rest)) as never);
}

describe('B1: falha antes da requisição sair → 503 específico, nenhuma linha, nada no gateway', () => {
  it('Redis cai antes da autorização (leitura do estado da sessão)', async () => {
    const { conv } = await waConversation();
    const client = app.get<Redis>(REDIS);
    const get = vi.spyOn(client, 'get').mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    try {
      const r = await send(conv.id);
      expect([r.status, r.body.code]).toEqual([503, 'SEND_UNAVAILABLE']);
      expect(r.body.detail).toMatch(/não foi enviada/);
    } finally {
      get.mockRestore();
    }
    expect(await outboundOf(conv.id)).toHaveLength(0);
    expect(sends).toBe(0);
  });

  it('auditoria da autorização falha: transação desfeita, autorização apagada do Redis', async () => {
    const { conv } = await waConversation();
    const keysBefore = await authKeys();
    const audit = app.get(AuditService);
    const real = audit.record.bind(audit);
    const rec = vi
      .spyOn(audit, 'record')
      .mockImplementation(((tx: never, e: { action: string }) =>
        e.action === 'messaging.send_authorization.issued'
          ? Promise.reject(new Error('db down'))
          : real(tx, e as never)) as never);
    try {
      const r = await send(conv.id);
      expect([r.status, r.body.code]).toEqual([503, 'SEND_UNAVAILABLE']);
    } finally {
      rec.mockRestore();
    }
    expect(await outboundOf(conv.id)).toHaveLength(0);
    expect(await authKeys()).toBe(keysBefore);
    expect(sends).toBe(0);
  });
});

describe('B2: resultado do gateway', () => {
  it('conexão cai antes do verify: autorização queimada → FAILED (certamente não enviado), 503; autorização antiga recusada', async () => {
    const { conv } = await waConversation();
    mode = 'drop';
    const r = await send(conv.id);
    expect([r.status, r.body.code]).toEqual([503, 'GATEWAY_UNAVAILABLE']);
    const [m] = await outboundOf(conv.id);
    expect(m).toMatchObject({ status: 'FAILED', externalMessageId: null });
    expect((await audits(m!.id, 'messaging.send.not_sent')).map((a) => a.payload)).toEqual([
      expect.objectContaining({ stage: 'gateway_TypeError', code: 'AUTHORIZATION_REVOKED' }),
    ]);
    // O gateway que reapresentar a autorização depois não consegue ALLOWED.
    const auth = await issuedAuth(m!.id);
    expect(await redis.get(authConsumedKey(auth.authorization_id))).toBe('revoked');
    const rec = JSON.parse((await redis.get(authKey(auth.authorization_id)))!);
    const { kind: _k, message_id: _m, issued_by_user_id: _u, authorization_id, ...body } = rec;
    expect(await verify(authorization_id, body)).toEqual({ decision: 'BLOCKED', reason: 'AUTHORIZATION_CONSUMED' });
    expect(sends).toBe(0);
    // Nova tentativa liberada (nada pendente) e enviada uma vez.
    mode = 'ok';
    expect((await send(conv.id)).status).toBe(202);
    expect(sends).toBe(1);
    sends = 0;
  });

  it('timeout real (gateway não responde e não chamou o verify): queima vence → FAILED, 503', async () => {
    const { conv } = await waConversation();
    mode = 'hang';
    const r = await send(conv.id);
    expect([r.status, r.body.code]).toEqual([503, 'GATEWAY_UNAVAILABLE']);
    const [m] = await outboundOf(conv.id);
    expect(m!.status).toBe('FAILED');
    expect((await audits(m!.id, 'messaging.send.not_sent'))[0]!.payload).toMatchObject({
      stage: 'gateway_TimeoutError',
      code: 'AUTHORIZATION_REVOKED',
    });
    expect(sends).toBe(0);
  }, 25_000);

  it('autorização expirada não é reutilizada: verify recusa mesmo com política ok', async () => {
    const { conv, company } = await waConversation();
    const rec = {
      organization_id: A.org.id,
      session_id: SESSION,
      conversation_id: conv.id,
      recipient: company.normalizedPhone!.slice(1),
      text_sha256: sha256Hex('Olá!'),
      authorization_id: randomUUID(),
      expires_at: new Date(Date.now() - 1000).toISOString(),
      kind: 'HUMAN',
      message_id: randomUUID(),
      issued_by_user_id: null,
    };
    await redis.set(authKey(rec.authorization_id), JSON.stringify(rec), 'EX', 300);
    const { kind: _k, message_id: _m, issued_by_user_id: _u, authorization_id, ...body } = rec;
    expect(await verify(authorization_id, body)).toEqual({ decision: 'BLOCKED', reason: 'NOT_AUTHORIZED' });
  });

  for (const [m, label] of [
    ['allow-then-drop', 'resposta perdida depois do envio'],
    ['allow-then-502', '502 SEND_FAILED depois do ALLOWED'],
    ['allow-then-garbage', '202 com corpo ilegível'],
    ['allow-then-200', '2xx fora do contrato'],
  ] as const) {
    it(`${label}: resultado desconhecido → QUEUED, 502 SEND_OUTCOME_UNKNOWN, nunca FAILED`, async () => {
      const { conv } = await waConversation();
      mode = m;
      const r = await send(conv.id);
      expect([r.status, r.body.code]).toEqual([502, 'SEND_OUTCOME_UNKNOWN']);
      const [msg] = await outboundOf(conv.id);
      expect(msg).toMatchObject({ status: 'QUEUED', externalMessageId: null });
      expect(sends).toBe(1);
      sends = 0;
    });
  }

  it('resultado desconhecido + opt-out/handoff na pendência: sem segunda autorização; reconciliação pede revisão humana uma vez e não envia', async () => {
    const { conv, company } = await waConversation();
    const { conv: conv2 } = await waConversation();
    mode = 'allow-then-drop';
    const k = key();
    expect((await send(conv.id, k)).body.code).toBe('SEND_OUTCOME_UNKNOWN');
    expect((await send(conv2.id)).body.code).toBe('SEND_OUTCOME_UNKNOWN');
    const [m] = await outboundOf(conv.id);
    const [m2] = await outboundOf(conv2.id);
    mode = 'ok';
    sends = 0;

    // Retentativa (mesma chave ou nova) enquanto a autorização pode valer: 409, nenhuma autorização nova.
    const issuedBefore = await db.auditLog.count({ where: { action: 'messaging.send_authorization.issued' } });
    expect([(await send(conv.id, k)).status, (await send(conv.id)).body.code]).toEqual([409, 'SEND_OUTCOME_PENDING']);
    expect(await db.auditLog.count({ where: { action: 'messaging.send_authorization.issued' } })).toBe(issuedBefore);

    // Na pendência: (conv) opt-out; (conv2) handoff.
    expect(
      (await sales.post('/v1/compliance/suppressions', { channel: 'WHATSAPP', contact: company.normalizedPhone! }))
        .status,
    ).toBe(201);
    expect((await sales.post(`/v1/conversations/${conv2.id}/handoff`, {}, key())).status).toBeLessThan(300);

    const reconciler = app.get(SendReconciliationService);
    // Antes da expiração nada é decidido.
    await reconciler.reconcile(new Date());
    expect((await db.message.findUniqueOrThrow({ where: { id: m!.id } })).status).toBe('QUEUED');
    // Depois: ALLOWED no histórico → revisão humana; nunca FAILED, nunca reenvio.
    const later = afterExpiry();
    await reconciler.reconcile(later);
    await reconciler.reconcile(later);
    expect(sends).toBe(0);
    // Gateway responde `consumed` (passou do uso único sem resultado): continua desconhecido.
    for (const x of [m!, m2!]) {
      expect((await db.message.findUniqueOrThrow({ where: { id: x.id } })).status).toBe('OUTCOME_UNKNOWN');
      expect(await audits(x.id, 'messaging.send.outcome_unknown')).toHaveLength(1);
    }
    // A trava não tem prazo: só a revisão humana libera.
    expect((await send(conv2.id)).body.code).toBe('SEND_OUTCOME_PENDING');
    const [unknown] = await audits(m!.id, 'messaging.send.outcome_unknown');
    expect(unknown!.payload).toMatchObject({ resend_allowed: false, policy_code: 'CONTACT_SUPPRESSED' });
    const [unknown2] = await audits(m2!.id, 'messaging.send.outcome_unknown');
    expect(unknown2!.payload).toMatchObject({ conversation_state: 'HUMAN_PENDING' });
    // Notificação para owner/admin + autor, sem o texto da mensagem.
    const notes = await db.notification.findMany({ where: { resourceId: m!.id } });
    expect(new Set(notes.map((n) => n.userId))).toEqual(
      new Set([A.users.owner.id, A.users.admin.id, A.users.sales.id]),
    );
    expect(notes.every((n) => n.type === 'SEND_REVIEW')).toBe(true);
    expect(notes[0]!.payload).toMatchObject({ kind: 'whatsapp_send_outcome_unknown', message_id: m!.id });
    expect(JSON.stringify(notes.map((n) => n.payload))).not.toContain('Seguem os detalhes');
  });

  it('Redis cai depois da autorização (ao queimar): QUEUED; reconciliação só depois da expiração → FAILED e aviso ao autor; não envia', async () => {
    const { conv } = await waConversation();
    mode = 'drop';
    const set = failRedisSet((k) => k.endsWith(':consumed'));
    try {
      expect((await send(conv.id)).body.code).toBe('SEND_OUTCOME_UNKNOWN');
    } finally {
      set.mockRestore();
    }
    const [m] = await outboundOf(conv.id);
    expect(m!.status).toBe('QUEUED');
    const reconciler = app.get(SendReconciliationService);
    await reconciler.reconcile(new Date()); // autorização ainda válida: não decide
    expect((await db.message.findUniqueOrThrow({ where: { id: m!.id } })).status).toBe('QUEUED');
    await reconciler.reconcile(afterExpiry());
    expect((await db.message.findUniqueOrThrow({ where: { id: m!.id } })).status).toBe('FAILED');
    expect((await audits(m!.id, 'messaging.send.not_sent'))[0]!.payload).toMatchObject({
      stage: 'reconciliation',
      code: 'AUTHORIZATION_EXPIRED',
      resend_allowed: true,
    });
    const notes = await db.notification.findMany({ where: { resourceId: m!.id } });
    expect(notes.map((n) => [n.userId, (n.payload as { kind: string }).kind])).toEqual([
      [A.users.sales.id, 'whatsapp_send_not_sent'],
    ]);
    expect(sends).toBe(0);
  });

  /** Envio com ALLOWED e resposta perdida; devolve a mensagem e a autorização emitida. */
  async function lostAfterAllow(c = sales) {
    const { conv, lead } = await waConversation();
    mode = 'allow-then-drop';
    const r = await c.post(`/v1/conversations/${conv.id}/messages`, { text: 'Olá! Seguem os detalhes.' }, key());
    expect(r.body.code).toBe('SEND_OUTCOME_UNKNOWN');
    mode = 'ok';
    sends = 0;
    const [m] = await outboundOf(conv.id);
    return { conv, lead, m: m!, auth: (await issuedAuth(m!.id)).authorization_id };
  }

  it('consulta ao gateway: sent → SENT com id externo (lead CONTACTED); refused → FAILED; gateway fora → OUTCOME_UNKNOWN; nunca envia', async () => {
    const reconciler = app.get(SendReconciliationService);
    // Gateway fora na consulta: continua desconhecido (revisão humana).
    const down = await lostAfterAllow();
    lookupDown = true;
    try {
      await reconciler.reconcile(afterExpiry());
    } finally {
      lookupDown = false;
    }
    expect((await db.message.findUniqueOrThrow({ where: { id: down.m.id } })).status).toBe('OUTCOME_UNKNOWN');

    const sent2 = await lostAfterAllow();
    const refused2 = await lostAfterAllow();
    results.set(sent2.auth, { state: 'sent', external_message_id: 'wamid-confirmado-2' });
    results.set(refused2.auth, { state: 'refused', code: 'GATEWAY_RATE_LIMITED' });
    await reconciler.reconcile(afterExpiry());
    expect(await db.message.findUniqueOrThrow({ where: { id: sent2.m.id } })).toMatchObject({
      status: 'SENT',
      externalMessageId: 'wamid-confirmado-2',
    });
    expect((await db.lead.findUniqueOrThrow({ where: { id: sent2.lead.id } })).status).toBe('CONTACTED');
    expect((await db.message.findUniqueOrThrow({ where: { id: refused2.m.id } })).status).toBe('FAILED');
    expect((await audits(refused2.m.id, 'messaging.send.not_sent'))[0]!.payload).toMatchObject({
      code: 'GATEWAY_REFUSED',
    });
    expect(sends).toBe(0);
    // Conversa liberada pela confirmação: novo envio passa pela política e sai.
    expect((await send(sent2.conv.id)).status).toBe(202);
    sends = 0;
  });

  it('send-review: autor (sales) ou admin+; NOT_SENT libera a trava; SENT aceita id externo; nunca envia', async () => {
    const own = await lostAfterAllow();
    const ownerClient = await login(server, A.users.owner.email);
    const byOwner = await lostAfterAllow(ownerClient);
    await app.get(SendReconciliationService).reconcile(afterExpiry());
    const review = (c: typeof sales, id: string, body: object) => c.post(`/v1/messages/${id}/send-review`, body);

    // sales não revisa mensagem de outra pessoa; viewer nem chega à rota.
    expect((await review(sales, byOwner.m.id, { outcome: 'NOT_SENT' })).status).toBe(403);
    const viewer = await login(server, A.users.viewer.email);
    expect((await review(viewer, own.m.id, { outcome: 'NOT_SENT' })).status).toBe(403);
    expect((await review(sales, own.m.id, { outcome: 'TALVEZ' })).status).toBe(422);

    const r = await review(sales, own.m.id, { outcome: 'NOT_SENT', note: 'Conferi no aparelho: não saiu.' });
    expect([r.status, r.body.status]).toEqual([200, 'FAILED']);
    expect((await audits(own.m.id, 'messaging.send.review_resolved'))[0]!.payload).toMatchObject({
      outcome: 'NOT_SENT',
      previous_status: 'OUTCOME_UNKNOWN',
    });
    // Já resolvida: 409; e a trava da conversa saiu.
    expect((await review(sales, own.m.id, { outcome: 'SENT' })).body.code).toBe('SEND_REVIEW_NOT_APPLICABLE');
    expect(sends).toBe(0);
    expect((await send(own.conv.id)).status).toBe(202);
    sends = 0;

    const admin = await login(server, A.users.admin.email);
    const s = await review(admin, byOwner.m.id, { outcome: 'SENT', external_message_id: 'wamid-visto-no-aparelho' });
    expect(s.body).toMatchObject({ status: 'SENT' });
    expect(await db.message.findUniqueOrThrow({ where: { id: byOwner.m.id } })).toMatchObject({
      status: 'SENT',
      externalMessageId: 'wamid-visto-no-aparelho',
    });
    expect(sends).toBe(0);
  });

  it('send-review em QUEUED: antes da expiração 409; depois (worker fora) NOT_SENT libera a conversa', async () => {
    const { conv, m } = await lostAfterAllow();
    expect(m.status).toBe('QUEUED');
    const review = () => sales.post(`/v1/messages/${m.id}/send-review`, { outcome: 'NOT_SENT' });
    expect((await review()).body.code).toBe('SEND_REVIEW_NOT_APPLICABLE');
    expect((await send(conv.id)).body.code).toBe('SEND_OUTCOME_PENDING');
    // Sem reconciliação rodando: autorização expirada há tempo, a pessoa resolve direto.
    await db.message.update({
      where: { id: m.id },
      data: { createdAt: new Date(Date.now() - (config.GATEWAY_AUTH_TTL_S + AUTH_GRACE_S + 5) * 1000) },
    });
    const r = await review();
    expect([r.status, r.body.status]).toEqual([200, 'FAILED']);
    expect((await audits(m.id, 'messaging.send.review_resolved'))[0]!.payload).toMatchObject({
      previous_status: 'QUEUED',
    });
    expect((await send(conv.id)).status).toBe(202);
    sends = 0;
  });
});
