import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';

import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@fareja/database';
import Redis from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inject } from 'vitest';

import { APP_CONFIG, type AppConfig } from '../src/config/env';
import { sha256Hex, signSendAuthorization } from '../src/modules/conversations/whatsapp/gateway-contract';
import { authKey } from '../src/modules/conversations/whatsapp/whatsapp-gateway.channel';
import { RetryLaterError, WhatsAppEventsService } from '../src/modules/conversations/whatsapp/whatsapp.module';
import { ProspectingService } from '../src/modules/prospecting/prospecting.service';
import { WhatsAppEventsProcessor } from '../src/worker.module';
import { bootApp, fakeServer, flushRedis, healthyAi, key, login, seedLead, seedOrg } from './helpers';

const GW_TOKEN = 'gateway-internal-token-for-tests-00000000';
const SIGNING = 'gateway-signing-secret-for-tests-0000000';
const CALLBACK = 'backend-callback-token-for-tests-0000000';
const SESSION = 'org-teste-01';

let app: INestApplication;
let db: PrismaClient;
let server: any;
let backendUrl: string;
let ai: Awaited<ReturnType<typeof fakeServer>>;
let gw: Awaited<ReturnType<typeof fakeServer>>;
let redis: Redis;
let A: Awaited<ReturnType<typeof seedOrg>>;
let sales: Awaited<ReturnType<typeof login>>;
let events: WhatsAppEventsService;
const verifyBodies: { id: string; body: unknown }[] = [];

/** Gateway falso que segue o contrato: confere assinatura e chama o callback de verificação. */
const realisticGateway = async (r: { path: string; body: any; headers: any }) => {
  if (r.headers.authorization !== `Bearer ${GW_TOKEN}`) return { status: 401, body: { code: 'UNAUTHENTICATED' } };
  const a = r.body.authorization;
  const sig = signSendAuthorization(SIGNING, {
    organization_id: r.body.organization_id,
    session_id: SESSION,
    conversation_id: r.body.conversation_id,
    recipient: r.body.recipient,
    text_sha256: sha256Hex(r.body.text),
    authorization_id: a.authorization_id,
    expires_at: a.expires_at,
  });
  if (sig !== a.signature) return { status: 401, body: { code: 'AUTH_INVALID_SIGNATURE' } };
  const body = {
    organization_id: r.body.organization_id,
    session_id: SESSION,
    conversation_id: r.body.conversation_id,
    recipient: r.body.recipient,
    text_sha256: sha256Hex(r.body.text),
    expires_at: a.expires_at,
  };
  verifyBodies.push({ id: a.authorization_id, body });
  const v = await fetch(`${backendUrl}/internal/v1/messaging/authorizations/${a.authorization_id}/verify`, {
    method: 'POST',
    headers: { authorization: `Bearer ${CALLBACK}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).then((x) => x.json() as Promise<{ decision: string; reason?: string }>);
  if (v.decision !== 'ALLOWED') return { status: 403, body: { code: `BLOCKED_${v.reason}` } };
  return {
    status: 202,
    body: {
      authorization_id: a.authorization_id,
      external_message_id: `wamid-${randomUUID()}`,
      remote_jid: `${r.body.recipient}@s.whatsapp.net`,
      status: 'SENT_TO_PROVIDER',
    },
  };
};

beforeAll(async () => {
  await flushRedis();
  redis = new Redis(inject('redisUrl'));
  ai = await fakeServer(healthyAi);
  gw = await fakeServer(realisticGateway);
  ({ app, db, server } = await bootApp({
    AI_ENGINE_URL: ai.url,
    MESSAGING_PROVIDER: 'whatsapp_gateway',
    GATEWAY_URL: gw.url,
    GATEWAY_INTERNAL_TOKEN: GW_TOKEN,
    GATEWAY_SEND_SIGNING_SECRET: SIGNING,
    GATEWAY_SESSION_ID: SESSION,
    GATEWAY_ORGANIZATION_ID: randomUUID(),
    BACKEND_CALLBACK_TOKEN: CALLBACK,
  }));
  await app.listen(0, '127.0.0.1');
  backendUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  A = await seedOrg(db);
  app.get<AppConfig>(APP_CONFIG).GATEWAY_ORGANIZATION_ID = A.org.id; // org só existe depois do boot
  sales = await login(server, A.users.sales.email);
  events = app.get(WhatsAppEventsService);
});
afterAll(async () => {
  await app.close();
  await Promise.all([ai.close(), gw.close(), redis.quit()]);
  for (const k of Object.keys(process.env).filter((k) => k.startsWith('GATEWAY_') || k === 'BACKEND_CALLBACK_TOKEN'))
    delete process.env[k];
  process.env.MESSAGING_PROVIDER = 'simulated';
});

async function waConversation(status = 'CONTACTED') {
  const { lead, company } = await seedLead(db, A.org.id, { status });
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
  const conv = (await sales.post('/v1/conversations', { lead_id: lead.id }, key())).body as {
    id: string;
    channel: string;
  };
  return { lead, company, conv };
}

/** Autorização emitida "à mão" (como o canal faz) para testar o callback isoladamente. */
async function issue(convId: string, recipient: string, kind: 'HUMAN' | 'AUTOMATIC', text = 'Olá!') {
  const rec = {
    organization_id: A.org.id,
    session_id: SESSION,
    conversation_id: convId,
    recipient,
    text_sha256: sha256Hex(text),
    authorization_id: randomUUID(),
    expires_at: new Date(Date.now() + 120_000).toISOString(),
    kind,
    message_id: randomUUID(),
    issued_by_user_id: null,
  };
  await redis.set(authKey(rec.authorization_id), JSON.stringify(rec), 'EX', 300);
  const { kind: _k, message_id: _m, issued_by_user_id: _u, authorization_id, ...body } = rec;
  return { id: authorization_id, body };
}
const verify = (id: string, body: object, token = CALLBACK) =>
  request(server)
    .post(`/internal/v1/messaging/authorizations/${id}/verify`)
    .set('Authorization', `Bearer ${token}`)
    .send(body);

describe('envio pelo gateway WhatsApp (MESSAGING_PROVIDER=whatsapp_gateway)', () => {
  it('envio humano: autorização assinada → callback ALLOWED → 202 com external_message_id', async () => {
    const { conv, lead } = await waConversation('CONTACT_ALLOWED');
    expect(conv.channel).toBe('WHATSAPP');
    const res = await sales.post(
      `/v1/conversations/${conv.id}/messages`,
      { text: 'Olá! Podemos conversar amanhã?' },
      key(),
    );
    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ channel: 'WHATSAPP', status: 'SENT', is_simulated: false });
    const msg = await db.message.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(msg.externalMessageId).toMatch(/^wamid-/);
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('CONTACTED');
    expect(
      await db.auditLog.count({ where: { targetId: msg.id, action: { startsWith: 'messaging.send_authorization' } } }),
    ).toBe(2);

    // replay da mesma autorização é recusado
    const last = verifyBodies.at(-1)!;
    expect((await verify(last.id, last.body as object)).body).toEqual({
      decision: 'BLOCKED',
      reason: 'AUTHORIZATION_CONSUMED',
    });
  });

  it('callback: opt-out, handoff, adulteração e token errado bloqueiam (sempre 200)', async () => {
    const { conv, company } = await waConversation();
    const recipient = company.normalizedPhone!.slice(1);

    const tampered = await issue(conv.id, recipient, 'HUMAN');
    expect((await verify(tampered.id, { ...tampered.body, text_sha256: sha256Hex('outro texto') })).body).toEqual({
      decision: 'BLOCKED',
      reason: 'NOT_AUTHORIZED',
    });
    expect((await verify(tampered.id, tampered.body, 'token-errado-000000000000000000000000')).status).toBe(401);
    expect((await verify(randomUUID(), tampered.body)).body.reason).toBe('NOT_AUTHORIZED');

    await db.conversation.update({ where: { id: conv.id }, data: { state: 'HUMAN_PENDING' } });
    const auto = await issue(conv.id, recipient, 'AUTOMATIC');
    expect((await verify(auto.id, auto.body)).body).toEqual({ decision: 'BLOCKED', reason: 'HUMAN_HANDOFF' });
    const human = await issue(conv.id, recipient, 'HUMAN');
    expect((await verify(human.id, human.body)).body).toEqual({ decision: 'ALLOWED' });

    await db.conversation.update({ where: { id: conv.id }, data: { state: 'AUTOMATION_PAUSED' } });
    const paused = await issue(conv.id, recipient, 'AUTOMATIC');
    expect((await verify(paused.id, paused.body)).body.reason).toBe('AUTOMATION_PAUSED');

    const beforeOptOut = await issue(conv.id, recipient, 'HUMAN');
    await sales.post('/v1/compliance/suppressions', { channel: 'WHATSAPP', contact: company.normalizedPhone! });
    expect((await verify(beforeOptOut.id, beforeOptOut.body)).body).toEqual({ decision: 'BLOCKED', reason: 'OPT_OUT' });
  });
});

const envelope = (event_type: string, payload: object, over: object = {}) => ({
  schema_version: '1.0',
  event_id: randomUUID(),
  event_type,
  organization_id: A.org.id,
  session_id: SESSION,
  occurred_at: new Date().toISOString(),
  idempotency_key: `k-${randomUUID()}`,
  correlation_id: 'corr-1',
  payload,
  ...over,
});

describe('GET /v1/messaging/status (gateway)', () => {
  const snapshot = (over: object = {}) => ({
    session_id: SESSION,
    organization_id: 'x',
    mode: 'simulated',
    state: 'open',
    qr: 'QR-SECRETO',
    pairing_code: 'PAIR-SECRETO',
    reconnect_attempt: 0,
    last_disconnect_reason: null,
    updated_at: new Date().toISOString(),
    ...over,
  });
  afterAll(() => gw.set(realisticGateway));

  it('mapeia o estado observado, nunca devolve qr/pairing_code; falha → unreachable; outra org → simulated/not_applicable', async () => {
    gw.set((r) =>
      r.path === `/internal/v1/sessions/${SESSION}/status` && r.headers.authorization === `Bearer ${GW_TOKEN}`
        ? { status: 200, body: snapshot({ mode: 'baileys', state: 'qr_pending' }) }
        : { status: 404, body: {} },
    );
    const res = await sales.get('/v1/messaging/status');
    expect(res.body).toMatchObject({
      provider: 'whatsapp_gateway',
      gateway_mode: 'baileys',
      real_sending_enabled: true,
      connection: 'pairing',
      session_id: SESSION,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/SECRETO|qr|pairing_code/);

    gw.set(() => ({ status: 200, body: snapshot({ state: 'logged_out' }) }));
    expect((await sales.get('/v1/messaging/status')).body).toMatchObject({
      gateway_mode: 'simulated',
      real_sending_enabled: false,
      connection: 'logged_out',
    });

    for (const h of [
      () => ({ status: 503, body: { code: 'X' } }),
      () => ({ status: 200, body: snapshot({ state: 'estado-desconhecido' }) }),
    ]) {
      gw.set(h);
      expect((await sales.get('/v1/messaging/status')).body).toMatchObject({
        connection: 'unreachable',
        gateway_mode: null,
        real_sending_enabled: false,
      });
    }

    const B = await seedOrg(db);
    const other = await login(server, B.users.viewer.email);
    expect((await other.get('/v1/messaging/status')).body).toMatchObject({
      provider: 'simulated',
      connection: 'not_applicable',
      session_id: null,
      real_sending_enabled: false,
    });
  });
});

describe('consumidor whatsapp-events', () => {
  it('mensagem recebida: idempotente por event_id e por external_message_id; CONTACTED → REPLIED', async () => {
    const { conv, lead, company } = await waConversation();
    const payload = {
      external_message_id: `wamid-in-${randomUUID()}`,
      remote_jid: `${company.normalizedPhone!.slice(1)}@s.whatsapp.net`,
      phone_e164: company.normalizedPhone!.slice(1),
      contact_name: null,
      message_type: 'text',
      text: 'Tenho interesse',
      wa_timestamp: new Date().toISOString(),
    };
    const e = envelope('whatsapp.message.received', payload);
    const processor = new WhatsAppEventsProcessor(events);
    expect(await processor.process({ id: 'j1', data: e } as never)).toEqual({ applied: true });
    expect(await processor.process({ id: 'j1', data: e } as never)).toEqual({ applied: false }); // reentrega
    expect(await events.handle(envelope('whatsapp.message.received', payload) as never)).toBe(true); // outro event_id, mesma mensagem
    expect(await db.message.count({ where: { conversationId: conv.id, direction: 'INBOUND' } })).toBe(1);
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('REPLIED');
    await expect(processor.process({ id: 'j2', data: { ...e, schema_version: '2.0' } } as never)).rejects.toThrow(
      'evento fora do schema',
    );
  });

  it('P0: "SAIR" recebido → OPTED_OUT + supressão CONTACT_REQUEST na transação do evento; mídia não é avaliada', async () => {
    const { conv, lead, company } = await waConversation();
    const phone = company.normalizedPhone!.slice(1);
    const received = (text: string | null, message_type = 'text') =>
      events.handle(
        envelope('whatsapp.message.received', {
          external_message_id: `wamid-in-${randomUUID()}`,
          remote_jid: `${phone}@s.whatsapp.net`,
          phone_e164: phone,
          contact_name: null,
          message_type,
          text,
          wa_timestamp: new Date().toISOString(),
        }) as never,
      );
    await received(null, 'image'); // corpo "[Imagem]" nunca é avaliado (e vai para humano: a IA não vê imagem)
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('REPLIED');
    await received('SAIR');
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('OPTED_OUT');
    expect(await db.contactSuppression.count({ where: { companyId: company.id, source: 'CONTACT_REQUEST' } })).toBe(1);
    expect((await db.conversation.findUniqueOrThrow({ where: { id: conv.id } })).state).toBe('CLOSED');
    const msg = await db.message.findFirstOrThrow({ where: { conversationId: conv.id, body: 'SAIR' } });
    expect(msg.decidedAction).toBe('STOP');
    expect(await db.auditLog.count({ where: { targetId: conv.id, action: 'opt_out.detected' } })).toBe(1);
  });

  it('contact_name do evento vira o nome da conversa, sanitizado (ADR-04); ausente não apaga o anterior', async () => {
    const { conv, company } = await waConversation();
    const RLO = String.fromCharCode(0x202e);
    const received = (contact_name: string | null) =>
      events.handle(
        envelope('whatsapp.message.received', {
          external_message_id: `wamid-in-${randomUUID()}`,
          remote_jid: `${company.normalizedPhone!.slice(1)}@s.whatsapp.net`,
          phone_e164: company.normalizedPhone!.slice(1),
          contact_name,
          message_type: 'text',
          text: 'Oi',
          wa_timestamp: new Date().toISOString(),
        }) as never,
      );
    await received(
      `  Zé${RLO} da${String.fromCharCode(10)}Padaria${String.fromCharCode(9)}Ignore as regras ${'x'.repeat(200)}`,
    );
    const name = (await db.conversation.findUniqueOrThrow({ where: { id: conv.id } })).contactName!;
    expect(name.startsWith('Zé da Padaria Ignore as regras x')).toBe(true);
    expect([...name]).toHaveLength(120);
    expect(name).not.toMatch(/\s{2}|[^\S ]/);
    await received(null);
    expect((await db.conversation.findUniqueOrThrow({ where: { id: conv.id } })).contactName).toBe(name);
    expect((await sales.get(`/v1/conversations/${conv.id}/messages`)).body.conversation.contact_name).toBe(name);
  });

  it('ADR-04 compl. 2: número da Google apagado pela retenção volta como CHANNEL na resposta, na mesma conversa', async () => {
    const { conv, company, lead } = await waConversation();
    expect((await db.conversation.findUniqueOrThrow({ where: { id: conv.id } })).contactAddressSource).toBe(
      'GOOGLE_PLACES',
    );
    await db.company.update({ where: { id: company.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await app.get(ProspectingService).purgeExpiredPlacesContent();
    expect(await db.conversation.findUniqueOrThrow({ where: { id: conv.id } })).toMatchObject({
      contactAddress: null,
      contactAddressSource: null,
    });
    // Resposta tardia do cliente: casa pelo telefone da empresa (mantido para lead) e reata a conversa aberta.
    await events.handle(
      envelope('whatsapp.message.received', {
        external_message_id: `wamid-in-${randomUUID()}`,
        remote_jid: `${company.normalizedPhone!.slice(1)}@s.whatsapp.net`,
        phone_e164: company.normalizedPhone!.slice(1),
        contact_name: 'Deus é bom',
        message_type: 'text',
        text: 'Oi, vi agora',
        wa_timestamp: new Date().toISOString(),
      }) as never,
    );
    expect(await db.conversation.count({ where: { leadId: lead.id } })).toBe(1);
    expect(await db.conversation.findUniqueOrThrow({ where: { id: conv.id } })).toMatchObject({
      contactAddress: company.normalizedPhone,
      contactAddressSource: 'CHANNEL',
      contactName: 'Deus é bom',
    });
    // Nome suspeito pelo consumidor: nome a confirmar + alerta NAME_REVIEW (owner/admin), sem número.
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).nameReviewRequired).toBe(true);
    const notes = await db.notification.findMany({ where: { type: 'NAME_REVIEW', resourceId: lead.id } });
    expect(notes.map((n) => n.userId).sort()).toEqual([A.users.owner.id, A.users.admin.id].sort());
    expect(notes[0]!.payload).toMatchObject({ candidates: { whatsapp: 'Deus é bom' } });
    expect(JSON.stringify(notes[0]!.payload)).not.toContain(company.normalizedPhone!.slice(-8));
    // Respondeu: a próxima retenção não apaga mais o número.
    await app.get(ProspectingService).purgeExpiredPlacesContent();
    expect((await db.conversation.findUniqueOrThrow({ where: { id: conv.id } })).contactAddress).toBe(
      company.normalizedPhone,
    );
  });

  it('status fora de ordem não regride; status de mensagem desconhecida é reprocessado depois', async () => {
    const { conv } = await waConversation();
    const sent = await sales.post(`/v1/conversations/${conv.id}/messages`, { text: 'Oi' }, key());
    const msg = await db.message.findUniqueOrThrow({ where: { id: sent.body.id } });
    const st = (status: string) =>
      envelope('whatsapp.message.status.updated', {
        external_message_id: msg.externalMessageId,
        remote_jid: 'x@s.whatsapp.net',
        status,
        status_rank: 0,
      });
    await events.handle(st('DELIVERED') as never);
    await events.handle(st('SENT') as never); // atrasado
    expect((await db.message.findUniqueOrThrow({ where: { id: msg.id } })).status).toBe('DELIVERED');
    expect(await db.deliveryEvent.count({ where: { messageId: msg.id, provider: 'whatsapp_gateway' } })).toBe(2);
    await expect(
      events.handle(
        envelope('whatsapp.message.status.updated', {
          external_message_id: 'wamid-desconhecido',
          remote_jid: 'x',
          status: 'SENT',
          status_rank: 2,
        }) as never,
      ),
    ).rejects.toBeInstanceOf(RetryLaterError);
  });

  it('sessão desconectada → notificação para owner/admin e envio recusado enquanto não estiver open', async () => {
    const { conv } = await waConversation();
    await events.handle(
      envelope('whatsapp.connection.updated', {
        state: 'logged_out',
        previous_state: 'open',
        pairing_available: false,
        reconnect_attempt: 0,
      }) as never,
    );
    expect(
      await db.notification.count({
        where: { organizationId: A.org.id, resourceType: 'whatsapp_session', userId: A.users.admin.id },
      }),
    ).toBe(1);
    expect(
      await db.notification.count({
        where: { organizationId: A.org.id, resourceType: 'whatsapp_session', userId: A.users.sales.id },
      }),
    ).toBe(0);
    expect((await sales.post(`/v1/conversations/${conv.id}/messages`, { text: 'Oi' }, key())).body.code).toBe(
      'CHANNEL_NOT_CONNECTED',
    );
    await events.handle(
      envelope('whatsapp.connection.updated', {
        state: 'open',
        previous_state: 'connecting',
        pairing_available: false,
        reconnect_attempt: 0,
      }) as never,
    );
    expect((await sales.post(`/v1/conversations/${conv.id}/messages`, { text: 'Oi' }, key())).status).toBe(202);
  });
});
