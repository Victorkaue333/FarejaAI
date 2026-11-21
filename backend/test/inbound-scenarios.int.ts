import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@fareja/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { APP_CONFIG, type AppConfig } from '../src/config/env';
import { WhatsAppEventsService } from '../src/modules/conversations/whatsapp/whatsapp.module';
import { WhatsAppEventsProcessor } from '../src/worker.module';
import { bootApp, fakeServer, flushRedis, healthyAi, key, login, seedLead, seedOrg } from './helpers';

// Cenários de entrada do WhatsApp real de ponta a ponta no backend: evento whatsapp-events → received() →
// opt-out → (IA) → decisão/handoff. Matriz: docs/reports/fase-1.4/conversas-cenarios.md. Nada é enviado.
const SESSION = 'org-teste-01';

let app: INestApplication;
let db: PrismaClient;
let server: any;
let ai: Awaited<ReturnType<typeof fakeServer>>;
let gw: Awaited<ReturnType<typeof fakeServer>>;
let A: Awaited<ReturnType<typeof seedOrg>>;
let sales: Awaited<ReturnType<typeof login>>;
let consumer: WhatsAppEventsProcessor;

beforeAll(async () => {
  await flushRedis();
  ai = await fakeServer(healthyAi);
  gw = await fakeServer(() => ({ status: 500, body: { code: 'NAO_DEVERIA_SER_CHAMADO' } }));
  ({ app, db, server } = await bootApp({
    AI_ENGINE_URL: ai.url,
    MESSAGING_PROVIDER: 'whatsapp_gateway',
    GATEWAY_URL: gw.url,
    GATEWAY_INTERNAL_TOKEN: 'gateway-internal-token-for-tests-00000000',
    GATEWAY_SEND_SIGNING_SECRET: 'gateway-signing-secret-for-tests-0000000',
    GATEWAY_SESSION_ID: SESSION,
    GATEWAY_ORGANIZATION_ID: randomUUID(),
    BACKEND_CALLBACK_TOKEN: 'backend-callback-token-for-tests-0000000',
  }));
  A = await seedOrg(db);
  app.get<AppConfig>(APP_CONFIG).GATEWAY_ORGANIZATION_ID = A.org.id;
  sales = await login(server, A.users.sales.email);
  consumer = new WhatsAppEventsProcessor(app.get(WhatsAppEventsService));
});
afterAll(async () => {
  await app.close();
  await Promise.all([ai.close(), gw.close()]);
  for (const k of Object.keys(process.env).filter((k) => k.startsWith('GATEWAY_') || k === 'BACKEND_CALLBACK_TOKEN'))
    delete process.env[k];
  process.env.MESSAGING_PROVIDER = 'simulated';
});

type Payload = {
  message_type?: string;
  text?: string | null;
  target_external_message_id?: string;
  forwarded?: true;
  remote_jid?: string;
  phone_e164?: string | null;
  external_message_id?: string;
};

/** `phone` sem "+" (como o gateway manda). */
async function receive(phone: string | null, over: Payload = {}) {
  const res = await consumer.process({
    id: randomUUID(),
    data: {
      schema_version: '1.0',
      event_id: randomUUID(),
      event_type: 'whatsapp.message.received',
      organization_id: A.org.id,
      session_id: SESSION,
      occurred_at: new Date().toISOString(),
      idempotency_key: `k-${randomUUID()}`,
      correlation_id: 'corr-inbound',
      payload: {
        external_message_id: `wamid-in-${randomUUID()}`,
        remote_jid: phone ? `${phone}@s.whatsapp.net` : `${Date.now()}@lid`,
        phone_e164: phone,
        contact_name: null,
        message_type: 'text',
        text: 'oi',
        wa_timestamp: new Date().toISOString(),
        ...over,
      },
    },
  } as never);
  expect(res).toEqual({ applied: true });
}

/** Lead CONTACTED com permissão e conversa aberta pela API (AI_ACTIVE). `phone` E.164 com "+". */
async function contacted(phone?: string) {
  const { lead, company } = await seedLead(db, A.org.id, { status: 'CONTACTED', ...(phone ? { phone } : {}) });
  const p = company.normalizedPhone!;
  await db.contactPermission.create({
    data: {
      organizationId: A.org.id,
      leadId: lead.id,
      channel: 'WHATSAPP',
      normalizedContact: p,
      legalBasis: 'CONSENT',
      evidence: 'teste',
    },
  });
  const convId = (await sales.post('/v1/conversations', { lead_id: lead.id }, key())).body.id as string;
  return { lead, phone: p, digits: p.slice(1), convId };
}

const messages = (conversationId: string) =>
  db.message.findMany({ where: { conversationId, direction: 'INBOUND' }, orderBy: { createdAt: 'asc' } });
const leadStatus = async (id: string) => (await db.lead.findUniqueOrThrow({ where: { id } })).status;
/** Celular BR com nono dígito (55 79 98xxxxxxx), sem "+". */
const randomBr = () => `557998${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;

describe('1. reação', () => {
  it('vira aviso na conversa; não muda funil, não abre handoff, não alerta e não é avaliada pela IA', async () => {
    const c = await contacted();
    const notesBefore = await db.notification.count({ where: { organizationId: A.org.id } });
    await receive(c.digits, { message_type: 'reaction', text: '👎', target_external_message_id: 'wamid-out-1' });
    const [m] = await messages(c.convId);
    expect(m).toMatchObject({ direction: 'INBOUND', authorKind: 'SYSTEM', body: 'Reagiu com 👎' });
    expect(await leadStatus(c.lead.id)).toBe('CONTACTED'); // 👎 não é resposta nem opt-out
    const conv = await db.conversation.findUniqueOrThrow({ where: { id: c.convId } });
    expect(conv).toMatchObject({ state: 'AI_ACTIVE', lastInboundAt: null });
    expect(await db.notification.count({ where: { organizationId: A.org.id } })).toBe(notesBefore);
    expect(await db.contactSuppression.count({ where: { leadId: c.lead.id } })).toBe(0);
    // Só reação: nada para avaliar.
    expect((await sales.post(`/v1/conversations/${c.convId}/suggestions`)).status).toBe(409);
  });
});

describe('2. mídia', () => {
  it('áudio: "[Áudio recebido]", sem transcrição; IA ativa → handoff para humano ouvir', async () => {
    const c = await contacted();
    await receive(c.digits, { message_type: 'audio', text: null });
    expect((await messages(c.convId)).map((m) => m.body)).toEqual(['[Áudio recebido]']);
    expect(await leadStatus(c.lead.id)).toBe('REPLIED');
    const h = await db.handoff.findFirstOrThrow({ where: { conversationId: c.convId } });
    expect(h).toMatchObject({ reason: 'LOW_CONFIDENCE', triggeredByKind: 'SYSTEM' });
    expect(h.summary).toContain('áudio');
    expect((await db.conversation.findUniqueOrThrow({ where: { id: c.convId } })).state).toBe('HUMAN_PENDING');
  });

  it('imagem com legenda: tipo e legenda guardados; segue o fluxo normal (sem handoff de mídia)', async () => {
    const c = await contacted();
    await receive(c.digits, { message_type: 'image', text: 'quanto custa um assim?' });
    expect((await messages(c.convId)).map((m) => m.body)).toEqual(['[Imagem] quanto custa um assim?']);
    expect(await db.handoff.count({ where: { conversationId: c.convId } })).toBe(0);
  });
});

describe('3. editada, apagada, encaminhada, rajada', () => {
  it('editada para "me tira da lista": opt-out determinístico vale para o texto novo', async () => {
    const c = await contacted();
    await receive(c.digits, { text: 'oi' });
    await receive(c.digits, { message_type: 'edit', text: 'me tira da lista', target_external_message_id: 'x' });
    expect(await leadStatus(c.lead.id)).toBe('OPTED_OUT');
    expect((await messages(c.convId)).map((m) => m.body)).toContain('[Editada] me tira da lista');
  });

  it('apagada pelo contato: aviso na conversa; opt-out já aplicado continua (persistente)', async () => {
    const c = await contacted();
    const id = `wamid-in-${randomUUID()}`;
    await receive(c.digits, { external_message_id: id, text: 'SAIR' });
    await receive(c.digits, { message_type: 'revoke', text: null, target_external_message_id: id });
    expect(await leadStatus(c.lead.id)).toBe('OPTED_OUT');
    expect((await messages(c.convId)).map((m) => m.body)).toEqual(['SAIR', 'Apagou uma mensagem']);
  });

  it('encaminhada: marcada na conversa', async () => {
    const c = await contacted();
    await receive(c.digits, { text: 'olha esse site', forwarded: true });
    expect((await messages(c.convId)).map((m) => m.body)).toEqual(['[Encaminhada] olha esse site']);
  });

  it('rajada: três mensagens seguidas, uma classificação com o texto de todas', async () => {
    const c = await contacted();
    for (const text of ['oi', 'tudo bem?', 'quanto custa um site?']) await receive(c.digits, { text });
    const before = ai.calls.length;
    expect((await sales.post(`/v1/conversations/${c.convId}/suggestions`)).status).toBe(200);
    const classify = ai.calls.slice(before).filter((r) => r.path === '/v1/classify');
    expect(classify).toHaveLength(1);
    expect(classify[0]!.body.message.text).toBe('oi\ntudo bem?\nquanto custa um site?');
    expect(await db.message.count({ where: { conversationId: c.convId, direction: 'INBOUND' } })).toBe(3);
  });
});

describe('4. pedidos', () => {
  it('"como conseguiu meu número?" → handoff POLICY_BLOCK com resposta honesta sugerida, sem supressão', async () => {
    const c = await contacted();
    await receive(c.digits, { text: 'como vc conseguiu meu numero?' });
    const res = await sales.post(`/v1/conversations/${c.convId}/suggestions`);
    expect(res.body).toMatchObject({ decision: 'HANDOFF', decision_rule: 3 });
    const h = await db.handoff.findFirstOrThrow({ where: { conversationId: c.convId } });
    expect(h.reason).toBe('POLICY_BLOCK');
    expect(h.summary).toContain('Resposta honesta sugerida');
    expect(await leadStatus(c.lead.id)).not.toBe('OPTED_OUT');
  });

  it('"quem é você?" nunca recebe resposta automática (WAIT com rascunho para revisão)', async () => {
    const c = await contacted();
    await receive(c.digits, { text: 'quem é você?' });
    const res = await sales.post(`/v1/conversations/${c.convId}/suggestions`);
    expect(res.body.decision).not.toBe('RESPOND');
  });
});

describe('6. resposta de número em outro formato ou desconhecido', () => {
  it('sem o nono dígito: casa com o lead cadastrado com 9 (mesma conversa, funil avança)', async () => {
    const sub = String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
    const c = await contacted(`+55799${'8'}${sub}`);
    await receive(`5579${'8'}${sub}`, { text: 'oi, recebi a mensagem' });
    expect((await messages(c.convId)).map((m) => m.body)).toEqual(['oi, recebi a mensagem']);
    expect(await leadStatus(c.lead.id)).toBe('REPLIED');
  });

  it('número sem lead: uma notificação por remetente (sem lead novo); SAIR suprime as duas formas do número', async () => {
    const digits = randomBr();
    const leadsBefore = await db.lead.count({ where: { organizationId: A.org.id } });
    await receive(digits, { text: 'oi, quem é?' });
    await receive(digits, { text: 'SAIR' });
    expect(await db.lead.count({ where: { organizationId: A.org.id } })).toBe(leadsBefore);
    const notes = await db.notification.findMany({
      where: { organizationId: A.org.id, type: 'UNKNOWN_CONTACT', payload: { path: ['phone'], equals: `+${digits}` } },
    });
    expect(new Set(notes.map((n) => n.userId)).size).toBe(notes.length); // uma por usuário, não por mensagem
    expect(notes[0]!.payload).toMatchObject({ preview: 'oi, quem é?' });
    const sup = await db.contactSuppression.findMany({
      where: { organizationId: A.org.id, channel: 'WHATSAPP', source: 'CONTACT_REQUEST', leadId: null },
      select: { normalizedContact: true },
    });
    const withoutNine = `+5579${digits.slice(5)}`;
    expect(sup.map((s) => s.normalizedContact)).toEqual(expect.arrayContaining([`+${digits}`, withoutNine]));
  });

  it('JID @lid sem telefone: notificação com o JID, sem telefone', async () => {
    await receive(null, { text: 'bom dia' });
    const notes = await db.notification.findMany({ where: { organizationId: A.org.id, type: 'UNKNOWN_CONTACT' } });
    const lid = notes
      .map((n) => n.payload as { phone: string | null; remote_jid: string })
      .find((p) => p.phone === null);
    expect(lid?.remote_jid).toMatch(/@lid$/);
  });
});
