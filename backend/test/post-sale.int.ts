import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@fareja/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { APP_CONFIG, type AppConfig } from '../src/config/env';
import { WhatsAppEventsService } from '../src/modules/conversations/whatsapp/whatsapp.module';
import { WhatsAppEventsProcessor } from '../src/worker.module';
import { bootApp, fakeServer, flushRedis, healthyAi, key, login, seedLead, seedOrg } from './helpers';

// B3 (Fase 1.4): cliente com negócio ganho que escreve de novo. Mensagens entram pelo consumidor real
// whatsapp-events; AI Engine e gateway falsos (o gateway nunca deve ser chamado: nada é enviado).
const SESSION = 'org-teste-01';

let app: INestApplication;
let db: PrismaClient;
let server: any;
let ai: Awaited<ReturnType<typeof fakeServer>>;
let gw: Awaited<ReturnType<typeof fakeServer>>;
let A: Awaited<ReturnType<typeof seedOrg>>;
let sales: Awaited<ReturnType<typeof login>>;
let viewer: Awaited<ReturnType<typeof login>>;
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
  app.get<AppConfig>(APP_CONFIG).GATEWAY_ORGANIZATION_ID = A.org.id; // org só existe depois do boot
  sales = await login(server, A.users.sales.email);
  viewer = await login(server, A.users.viewer.email);
  consumer = new WhatsAppEventsProcessor(app.get(WhatsAppEventsService));
});
afterAll(async () => {
  await app.close();
  await Promise.all([ai.close(), gw.close()]);
  for (const k of Object.keys(process.env).filter((k) => k.startsWith('GATEWAY_') || k === 'BACKEND_CALLBACK_TOKEN'))
    delete process.env[k];
  process.env.MESSAGING_PROVIDER = 'simulated';
});

async function receive(phone: string, text: string) {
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
      correlation_id: 'corr-post-sale',
      payload: {
        external_message_id: `wamid-in-${randomUUID()}`,
        remote_jid: `${phone.slice(1)}@s.whatsapp.net`,
        phone_e164: phone.slice(1),
        contact_name: null,
        message_type: 'text',
        text,
        wa_timestamp: new Date().toISOString(),
      },
    },
  } as never);
  expect(res).toEqual({ applied: true });
}

async function permit(leadId: string, phone: string) {
  await db.contactPermission.create({
    data: {
      organizationId: A.org.id,
      leadId,
      channel: 'WHATSAPP',
      normalizedContact: phone,
      legalBasis: 'CONSENT',
      evidence: 'teste',
    },
  });
}

/** Venda real pela API: conversa, resposta (REPLIED), oportunidade, proposta, PROPOSAL → WON. */
async function wonClient(opts: { lostOpportunity?: boolean } = {}) {
  const { lead, company } = await seedLead(db, A.org.id, { status: 'CONTACTED' });
  const phone = company.normalizedPhone!;
  await permit(lead.id, phone);
  const saleConvId = (await sales.post('/v1/conversations', { lead_id: lead.id }, key())).body.id as string;
  await receive(phone, 'Tenho interesse no site');
  const create = () => sales.post('/v1/opportunities', { lead_id: lead.id, title: 'Site institucional' }, key());
  const wonOppId = (await create()).body.id as string;
  let lostOppId: string | null = null;
  if (opts.lostOpportunity) {
    lostOppId = (await create()).body.id as string;
    const lost = await sales.patch(`/v1/opportunities/${lostOppId}/stage`, { to: 'LOST', reason: 'só o site' });
    expect(lost.status).toBe(200);
  }
  const prop = await sales.post(`/v1/opportunities/${wonOppId}/proposals`, {
    title: 'Proposta site',
    amount: '2500.00',
    items: [{ description: 'Site de 5 páginas', amount: 2500 }],
    status: 'SENT',
  });
  expect(prop.status).toBe(201);
  expect((await sales.patch(`/v1/opportunities/${wonOppId}/stage`, { to: 'PROPOSAL' })).status).toBe(200);
  expect((await sales.patch(`/v1/opportunities/${wonOppId}/stage`, { to: 'WON', reason: 'assinou' })).status).toBe(200);
  expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('WON');
  expect((await db.conversation.findUniqueOrThrow({ where: { id: saleConvId } })).state).toBe('CLOSED');
  return { lead, company, phone, saleConvId, wonOppId, lostOppId };
}

/** O que não pode mudar: oportunidades, envio (OUTBOUND, gateway), status do lead. */
async function footprint(leadId: string) {
  return {
    opportunities: await db.opportunity.findMany({
      where: { leadId },
      orderBy: { createdAt: 'asc' },
      select: { id: true, stage: true, closedAt: true, updatedAt: true },
    }),
    outbound: await db.message.count({ where: { organizationId: A.org.id, direction: 'OUTBOUND' } }),
    gatewayCalls: gw.calls.length,
    leadStatus: (await db.lead.findUniqueOrThrow({ where: { id: leadId } })).status,
  };
}

const newestConv = (leadId: string) =>
  db.conversation.findFirstOrThrow({ where: { leadId }, orderBy: { createdAt: 'desc' } });
/** Chamadas ao AI Engine (falso) sobre esta conversa. */
const aiPaths = (convId: string) => ai.calls.filter((c) => c.body?.conversation_id === convId).map((c) => c.path);
const notice = (convId: string) =>
  db.notification.findFirst({ where: { resourceId: convId, type: 'HANDOFF' }, orderBy: { createdAt: 'desc' } });

/** Sem rascunho comercial: nenhum /v1/suggest-reply para a conversa e nenhuma sugestão na resposta. */
async function suggestWithoutDraft(convId: string) {
  const res = await sales.post(`/v1/conversations/${convId}/suggestions`);
  expect(res.status).toBe(200);
  expect(res.body.suggestion).toBeUndefined();
  expect(res.body.draft_available).toBe(false);
  expect(aiPaths(convId)).not.toContain('/v1/suggest-reply');
  return res.body;
}

/** HUMAN_PENDING → aceita → devolve à IA (AI_ACTIVE), como um vendedor faria. */
async function backToAi(convId: string) {
  expect((await sales.post(`/v1/conversations/${convId}/handoff/accept`)).status).toBe(200);
  const back = await sales.post(`/v1/conversations/${convId}/automation`, { to: 'AI_ACTIVE', reason: 'teste' });
  expect(back.body.state).toBe('AI_ACTIVE');
}

describe('pós-venda (B3): cliente WON escreve de novo', () => {
  it('nova mensagem: conversa nova com humano, sem rascunho comercial; venda e oportunidade WON intactas', async () => {
    const c = await wonClient();
    const before = await footprint(c.lead.id);
    await receive(c.phone, 'Oi, queria mudar uma foto do site');

    const conv = await newestConv(c.lead.id);
    expect(conv.id).not.toBe(c.saleConvId); // venda encerrada não reabre; histórico preservado no lead
    expect(conv.state).toBe('HUMAN_PENDING');
    expect((await db.conversation.findUniqueOrThrow({ where: { id: c.saleConvId } })).state).toBe('CLOSED');
    expect(await db.message.count({ where: { conversationId: c.saleConvId, direction: 'INBOUND' } })).toBe(1);
    const h = await db.handoff.findFirstOrThrow({ where: { conversationId: conv.id } });
    expect(h).toMatchObject({ reason: 'POST_SALE', state: 'PENDING', triggeredByKind: 'SYSTEM' });
    expect(conv.purpose).toBe('POST_SALE');
    expect((await db.conversation.findUniqueOrThrow({ where: { id: c.saleConvId } })).purpose).toBe('PROSPECTING');
    expect(h.summary).toContain('Cliente (negócio ganho) — alteração de projeto');
    expect((await notice(conv.id))?.payload).toMatchObject({
      signal: 'POST_SALE',
      category: 'PROJECT_CHANGE',
      reason: 'POST_SALE',
      handoff_id: h.id,
    });
    const audit = await db.auditLog.findFirstOrThrow({ where: { targetId: conv.id, action: 'post_sale.inbound' } });
    expect(audit.payload).toMatchObject({ category: 'PROJECT_CHANGE', won_opportunity_ids: [c.wonOppId] });
    expect(JSON.stringify(audit.payload)).not.toContain('foto'); // auditoria sem o texto
    expect((await db.company.findUniqueOrThrow({ where: { id: c.company.id } })).prospectingStatus).toBe('CLIENT');

    const s = await suggestWithoutDraft(conv.id);
    expect(s).toMatchObject({ decision: 'WAIT', decision_rule: 2 });
    expect(await footprint(c.lead.id)).toEqual(before); // lead WON, oportunidade WON, nada enviado
    expect(await db.opportunity.count({ where: { leadId: c.lead.id } })).toBe(1);
  });

  it('pedido de suporte: categoria SUPPORT para o humano; nada comercial', async () => {
    const c = await wonClient();
    const before = await footprint(c.lead.id);
    await receive(c.phone, 'O site está fora do ar desde ontem');
    const conv = await newestConv(c.lead.id);
    expect(conv.state).toBe('HUMAN_PENDING');
    expect((await notice(conv.id))?.payload).toMatchObject({ signal: 'POST_SALE', category: 'SUPPORT' });
    expect((await db.handoff.findFirstOrThrow({ where: { conversationId: conv.id } })).summary).toContain('suporte');
    await suggestWithoutDraft(conv.id);
    expect(await footprint(c.lead.id)).toEqual(before);
  });

  it('novo serviço: nenhuma oportunidade criada sozinha; só humano com papel adequado', async () => {
    const c = await wonClient();
    const before = await footprint(c.lead.id);
    await receive(c.phone, 'Queria um orçamento de uma loja virtual também');
    const conv = await newestConv(c.lead.id);
    expect(conv.state).toBe('HUMAN_PENDING');
    expect((await notice(conv.id))?.payload).toMatchObject({ signal: 'POST_SALE', category: 'NEW_SERVICE' });
    await suggestWithoutDraft(conv.id);
    expect(await footprint(c.lead.id)).toEqual(before); // sistema e IA não abriram oportunidade
    const denied = await viewer.post('/v1/opportunities', { lead_id: c.lead.id, title: 'Loja virtual' }, key());
    expect(denied.status).toBe(403);
    expect(await db.opportunity.count({ where: { leadId: c.lead.id } })).toBe(1);
  });
  it('novo serviço: vendedor (sales+) cria oportunidade nova para o cliente; lead continua WON nos estágios', async () => {
    const c = await wonClient();
    await receive(c.phone, 'Queria um orçamento de uma loja virtual também');
    const created = await sales.post('/v1/opportunities', { lead_id: c.lead.id, title: 'Loja virtual' }, key());
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ stage: 'INTERESTED', lead_id: c.lead.id });
    const audit = await db.auditLog.findFirstOrThrow({
      where: { targetId: created.body.id, action: 'opportunity.created' },
    });
    expect(audit).toMatchObject({ actorUserId: A.users.sales.id, payload: { for_client: true } });
    const lead = () => db.lead.findUniqueOrThrow({ where: { id: c.lead.id } });
    expect((await lead()).status).toBe('WON');
    expect((await db.company.findUniqueOrThrow({ where: { id: c.company.id } })).prospectingStatus).toBe('CLIENT');
    // Estágios da oportunidade nova não mexem no cliente (antes: PROPOSAL tentava WON → PROPOSAL; LOST dava 409).
    expect((await sales.patch(`/v1/opportunities/${created.body.id}/stage`, { to: 'PROPOSAL' })).status).toBe(200);
    expect((await lead()).status).toBe('WON');
    const lost = await sales.patch(`/v1/opportunities/${created.body.id}/stage`, { to: 'LOST', reason: 'adiou' });
    expect(lost.status).toBe(200);
    expect((await lead()).status).toBe('WON');
    expect(await db.opportunity.findUniqueOrThrow({ where: { id: c.wonOppId } })).toMatchObject({ stage: 'WON' });
    // Outro status fora do funil continua recusado.
    const { lead: lostLead } = await seedLead(db, A.org.id, { status: 'LOST' });
    const refused = await sales.post('/v1/opportunities', { lead_id: lostLead.id, title: 'x' }, key());
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('OPPORTUNITY_LEAD_STATUS_INVALID');
  });

  it('oportunidade aberta levada a LOST depois que outra foi WON: 200, lead continua WON', async () => {
    // Duas abertas; uma vence (lead → WON); a outra perde: antes tentava WON → LOST e dava 409.
    const { lead, company } = await seedLead(db, A.org.id, { status: 'CONTACTED' });
    await permit(lead.id, company.normalizedPhone!);
    await sales.post('/v1/conversations', { lead_id: lead.id }, key());
    await receive(company.normalizedPhone!, 'Tenho interesse');
    const a = (await sales.post('/v1/opportunities', { lead_id: lead.id, title: 'Site' }, key())).body.id as string;
    const b = (await sales.post('/v1/opportunities', { lead_id: lead.id, title: 'Loja' }, key())).body.id as string;
    await sales.post(`/v1/opportunities/${a}/proposals`, {
      title: 'Proposta site',
      amount: '2500.00',
      items: [{ description: 'Site', amount: 2500 }],
      status: 'SENT',
    });
    expect((await sales.patch(`/v1/opportunities/${a}/stage`, { to: 'PROPOSAL' })).status).toBe(200);
    expect((await sales.patch(`/v1/opportunities/${a}/stage`, { to: 'WON', reason: 'assinou' })).status).toBe(200);
    const lost = await sales.patch(`/v1/opportunities/${b}/stage`, { to: 'LOST', reason: 'só o site' });
    expect(lost.status).toBe(200);
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('WON');
  });

  it('pedido de saída: opt-out vence o pós-venda (OPTED_OUT, supressão, conversa fechada, sem handoff)', async () => {
    const c = await wonClient();
    await receive(c.phone, 'SAIR');
    const conv = await newestConv(c.lead.id);
    expect(conv.id).not.toBe(c.saleConvId);
    expect(conv.state).toBe('CLOSED');
    expect((await db.lead.findUniqueOrThrow({ where: { id: c.lead.id } })).status).toBe('OPTED_OUT');
    expect(await db.contactSuppression.count({ where: { companyId: c.company.id, source: 'CONTACT_REQUEST' } })).toBe(
      1,
    );
    expect(await db.handoff.count({ where: { conversationId: conv.id } })).toBe(0);
    expect(await db.auditLog.count({ where: { targetId: conv.id, action: 'post_sale.inbound' } })).toBe(0);
    expect((await db.message.findFirstOrThrow({ where: { conversationId: conv.id } })).decidedAction).toBe('STOP');
    expect(await db.opportunity.findUniqueOrThrow({ where: { id: c.wonOppId } })).toMatchObject({ stage: 'WON' });
    // Escreve de novo depois do opt-out: só registra na conversa encerrada do número (nenhuma conversa ativa
    // nova), sem notificação, sem handoff, sem IA. Mensagens seguintes reaproveitam a mesma conversa.
    const convCount = await db.conversation.count({ where: { leadId: c.lead.id } });
    const notes = await db.notification.count({ where: { organizationId: A.org.id } });
    await receive(c.phone, 'Oi, queria mudar uma foto do site');
    await receive(c.phone, 'Acho que vocês não recebem mais nada?');
    expect(await db.conversation.count({ where: { leadId: c.lead.id } })).toBe(convCount);
    expect((await db.conversation.findUniqueOrThrow({ where: { id: conv.id } })).state).toBe('CLOSED');
    expect(await db.message.count({ where: { conversationId: conv.id, direction: 'INBOUND' } })).toBe(3);
    expect(await db.notification.count({ where: { organizationId: A.org.id } })).toBe(notes);
    expect(await db.handoff.count({ where: { conversationId: conv.id } })).toBe(0);
    const stop = await sales.post(`/v1/conversations/${conv.id}/suggestions`);
    expect(stop.body).toMatchObject({ decision: 'STOP', decision_rule: 1 });
    expect(aiPaths(conv.id)).toEqual([]);
  });

  it('empresa com duas oportunidades (uma LOST, uma WON): pós-venda, nenhuma oportunidade tocada', async () => {
    const c = await wonClient({ lostOpportunity: true });
    const before = await footprint(c.lead.id);
    expect(before.opportunities.map((o) => o.stage).sort()).toEqual(['LOST', 'WON']);
    await receive(c.phone, 'Bom dia, preciso falar com vocês');
    const conv = await newestConv(c.lead.id);
    expect(conv.state).toBe('HUMAN_PENDING');
    expect((await notice(conv.id))?.payload).toMatchObject({ signal: 'POST_SALE', category: 'GENERAL' });
    const audit = await db.auditLog.findFirstOrThrow({ where: { targetId: conv.id, action: 'post_sale.inbound' } });
    expect(audit.payload).toMatchObject({ won_opportunity_ids: [c.wonOppId] });
    await suggestWithoutDraft(conv.id);
    expect(await footprint(c.lead.id)).toEqual(before);
  });

  it('mesmo número em dois leads (cliente e prospect): humano decide, funil não avança; opt-out suprime o número', async () => {
    const c = await wonClient();
    const { lead: other } = await seedLead(db, A.org.id, { status: 'CONTACTED', phone: c.phone });
    await permit(other.id, c.phone);
    const otherConv = (await sales.post('/v1/conversations', { lead_id: other.id }, key())).body.id as string;
    await receive(c.phone, 'Olá, quem fala?');
    // Conversa aberta mais recente com o número vence (a do prospect); mesmo assim só humano.
    const conv = await db.conversation.findUniqueOrThrow({ where: { id: otherConv } });
    expect(conv.state).toBe('HUMAN_PENDING');
    expect((await notice(otherConv))?.payload).toMatchObject({
      signal: 'AMBIGUOUS_CONTACT',
      reason: 'AMBIGUOUS_CONTACT',
    });
    expect((await db.lead.findUniqueOrThrow({ where: { id: other.id } })).status).toBe('CONTACTED');
    const audit = await db.auditLog.findFirstOrThrow({
      where: { targetId: otherConv, action: 'whatsapp.inbound_ambiguous_contact' },
    });
    expect((audit.payload as { candidate_lead_ids: string[] }).candidate_lead_ids.sort()).toEqual(
      [c.lead.id, other.id].sort(),
    );
    await suggestWithoutDraft(otherConv);

    await receive(c.phone, 'SAIR');
    expect((await db.lead.findUniqueOrThrow({ where: { id: other.id } })).status).toBe('OPTED_OUT');
    expect(
      await db.contactSuppression.count({
        where: { channel: 'WHATSAPP', normalizedContact: c.phone, source: 'CONTACT_REQUEST', revokedAt: null },
      }),
    ).toBe(1);
    // Depois disso, ninguém é acionado por este número (supressão do número vale também para o cliente).
    const pending = () =>
      db.handoff.count({ where: { leadId: { in: [c.lead.id, other.id] }, state: { in: ['PENDING', 'ACCEPTED'] } } });
    const open = await pending();
    await receive(c.phone, 'Oi, queria mudar uma foto do site');
    expect(await pending()).toBe(open);
    expect((await db.lead.findUniqueOrThrow({ where: { id: c.lead.id } })).status).toBe('WON');
  });

  it('empresas que só compartilham o telefone: o prospect que conversa segue no funil (sem trava)', async () => {
    const { lead: a, company } = await seedLead(db, A.org.id, { status: 'CONTACTED' });
    await seedLead(db, A.org.id, { status: 'CONTACTED', phone: company.normalizedPhone! }); // sem conversa
    await permit(a.id, company.normalizedPhone!);
    const convId = (await sales.post('/v1/conversations', { lead_id: a.id }, key())).body.id as string;
    await receive(company.normalizedPhone!, 'Tenho interesse, como funciona?');
    expect((await db.lead.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('REPLIED');
    expect((await db.conversation.findUniqueOrThrow({ where: { id: convId } })).state).toBe('AI_ACTIVE');
    expect(await db.handoff.count({ where: { conversationId: convId } })).toBe(0);
    expect(await db.auditLog.count({ where: { targetId: convId, action: 'whatsapp.inbound_ambiguous_contact' } })).toBe(
      0,
    );
  });

  it('automação suspensa: pausada continua pausada (só notifica); HUMAN_ACTIVE segue com o humano; devolvida à IA, sem rascunho', async () => {
    const c = await wonClient();
    const before = await footprint(c.lead.id);
    // Vendedor abre uma conversa com o cliente e pausa a automação.
    const opened = await sales.post('/v1/conversations', { lead_id: c.lead.id }, key());
    expect(opened.status).toBe(201);
    const id = opened.body.id as string;
    expect((await sales.post(`/v1/conversations/${id}/automation`, { to: 'AUTOMATION_PAUSED' })).status).toBe(200);
    await receive(c.phone, 'Oi, queria trocar o logo');
    expect((await db.conversation.findUniqueOrThrow({ where: { id } })).state).toBe('AUTOMATION_PAUSED');
    expect(await db.handoff.count({ where: { conversationId: id } })).toBe(0);
    expect((await notice(id))?.payload).toMatchObject({ signal: 'POST_SALE', category: 'PROJECT_CHANGE' });
    // Deduplicação: enquanto houver notificação não lida da conversa, mensagens novas não geram outra.
    const pausedNotes = () => db.notification.count({ where: { resourceId: id, type: 'HANDOFF' } });
    const first = await pausedNotes();
    expect(first).toBeGreaterThan(0);
    await receive(c.phone, 'E o endereço também');
    expect(await pausedNotes()).toBe(first);
    // Lida → a próxima mensagem volta a avisar.
    await db.notification.updateMany({ where: { resourceId: id, type: 'HANDOFF' }, data: { readAt: new Date() } });
    await receive(c.phone, 'Conseguem ver?');
    expect(await pausedNotes()).toBe(first * 2);
    expect(await suggestWithoutDraft(id)).toMatchObject({ decision: 'WAIT', decision_rule: 2 });

    // Humano assume (HUMAN_ACTIVE): mensagem nova não cria outro handoff nem muda o estado.
    expect((await sales.post(`/v1/conversations/${id}/handoff`, {}, key())).status).toBe(201);
    expect((await sales.post(`/v1/conversations/${id}/handoff/accept`)).status).toBe(200);
    await receive(c.phone, 'Alô?');
    expect((await db.conversation.findUniqueOrThrow({ where: { id } })).state).toBe('HUMAN_ACTIVE');
    expect(await db.handoff.count({ where: { conversationId: id } })).toBe(1);
    expect(await suggestWithoutDraft(id)).toMatchObject({ decision: 'WAIT', decision_rule: 2 });

    // Devolvida à IA (AI_ACTIVE): o motor recalcula "cliente" e volta para humano sem pedir rascunho.
    const back = await sales.post(`/v1/conversations/${id}/automation`, { to: 'AI_ACTIVE', reason: 'teste' });
    expect(back.body.state).toBe('AI_ACTIVE');
    const s = await suggestWithoutDraft(id);
    expect(s).toMatchObject({ decision: 'HANDOFF', decision_rule: 3, handoff: { reason: 'POST_SALE' } });
    expect((await notice(id))?.payload).toMatchObject({ signal: 'POST_SALE', reason: 'POST_SALE' });
    expect((await db.conversation.findUniqueOrThrow({ where: { id } })).state).toBe('HUMAN_PENDING');
    expect(await footprint(c.lead.id)).toEqual(before);
  });

  it('Ollama volta depois de falha: com a IA fora ou de volta, nada comercial para o cliente WON', async () => {
    const c = await wonClient();
    const before = await footprint(c.lead.id);
    const id = (await sales.post('/v1/conversations', { lead_id: c.lead.id }, key())).body.id as string;
    await receive(c.phone, 'Oi, queria mudar uma foto do site');
    await backToAi(id);
    try {
      ai.set(() => ({ status: 503, body: { code: 'AI_UNAVAILABLE' } }));
      const down = await suggestWithoutDraft(id);
      expect(down).toMatchObject({ decision: 'HANDOFF', decision_rule: 3, ai_available: false });
      expect(down.handoff.reason).toBe('POST_SALE');
    } finally {
      ai.set(healthyAi);
    }
    await backToAi(id);
    const up = await suggestWithoutDraft(id);
    expect(up).toMatchObject({ decision: 'HANDOFF', decision_rule: 3, ai_available: true });
    expect(up.classification).toBeDefined(); // classificação ainda roda (opt-out pela IA continua valendo)
    expect(aiPaths(id).filter((p) => p === '/v1/classify').length).toBe(2);
    expect(await footprint(c.lead.id)).toEqual(before);
  });
});
