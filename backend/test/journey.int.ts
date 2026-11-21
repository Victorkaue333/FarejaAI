import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@fareja/database';
import type { Queue } from 'bullmq';
import Redis from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';

import { APP_CONFIG, type AppConfig } from '../src/config/env';
import { FakePlacesClient } from '../src/infra/google-places/fake-places.client';
import { PLACES_CLIENT } from '../src/infra/google-places/places.client';
import { REDIS } from '../src/infra/infra.module';
import { DOMAIN_EVENTS_QUEUE, JOBS_QUEUE, JobRegistry } from '../src/infra/queue/queue.module';
import { ContactPolicyService } from '../src/modules/compliance/compliance.module';
import { sha256Hex } from '../src/modules/conversations/whatsapp/gateway-contract';
import { SendReconciliationService } from '../src/modules/conversations/whatsapp/send-reconciliation';
import { AUTH_GRACE_S } from '../src/modules/conversations/whatsapp/whatsapp-gateway.channel';
import { WhatsAppEventsService } from '../src/modules/conversations/whatsapp/whatsapp.module';
import { DomainEventsProcessor, JobsProcessor, OutboxPublisher, WhatsAppEventsProcessor } from '../src/worker.module';
import {
  bootApp,
  classification,
  type FakeHandler,
  fakeServer,
  flushRedis,
  healthyAi,
  key,
  login,
  seedLead,
  seedOrg,
} from './helpers';

/**
 * Fase 1.3, item 7: jornada comercial completa pela API HTTP, com o canal WhatsApp do gateway (falso)
 * para que "nenhuma autorização de envio" seja verificável. Places simulada, IA falsa, nenhum envio real.
 * Os `it` do primeiro describe são passos em sequência e compartilham estado.
 */
const GW_TOKEN = 'gateway-internal-token-for-tests-00000000';
const CALLBACK = 'backend-callback-token-for-tests-0000000';
const SESSION = 'org-journey-01';
const BOA_MASSA = 'sim_padaria_boa_massa';
const PAO_QUENTE = 'sim_padaria_pao_quente';
const BOA_MASSA_PHONE = '+558132221100'; // telefone da Places simulada, vindo do Place Details

let app: INestApplication;
let db: PrismaClient;
let server: any;
let ai: Awaited<ReturnType<typeof fakeServer>>;
let gw: Awaited<ReturnType<typeof fakeServer>>;
let redis: Redis;
let A: Awaited<ReturnType<typeof seedOrg>>;
let sales: Awaited<ReturnType<typeof login>>;
let jobs: JobsProcessor;
let waEvents: WhatsAppEventsProcessor;
let config: AppConfig;

/** Gateway falso: aceita o envio (202 SENT_TO_PROVIDER) se o token interno confere. */
const gatewayOk = (r: { path: string; body: any; headers: any }) =>
  r.headers.authorization !== `Bearer ${GW_TOKEN}`
    ? { status: 401, body: { code: 'UNAUTHENTICATED' } }
    : {
        status: 202,
        body: {
          authorization_id: r.body.authorization.authorization_id,
          external_message_id: `wamid-${randomUUID()}`,
          remote_jid: `${r.body.recipient}@s.whatsapp.net`,
          status: 'SENT_TO_PROVIDER',
        },
      };

interface AuthFields {
  authorization_id: string;
  organization_id: string;
  conversation_id: string;
  recipient: string;
  text_sha256: string;
  expires_at: string;
}
/** Reconfirmação que o gateway faz antes de cada envio (callback interno, backend-contract §3.3). */
const verifyAuth = async (a: AuthFields) =>
  (
    await request(server)
      .post(`/internal/v1/messaging/authorizations/${a.authorization_id}/verify`)
      .set('Authorization', `Bearer ${CALLBACK}`)
      .send({
        organization_id: a.organization_id,
        session_id: SESSION,
        conversation_id: a.conversation_id,
        recipient: a.recipient,
        text_sha256: a.text_sha256,
        expires_at: a.expires_at,
      })
  ).body as { decision: string; reason?: string };

/** Gateway falso que segue o contrato: só envia se o backend reconfirmar a autorização (ALLOWED). */
const verifyingGateway: FakeHandler = async (r) => {
  if (r.headers.authorization !== `Bearer ${GW_TOKEN}`) return { status: 401, body: { code: 'UNAUTHENTICATED' } };
  const a = r.body.authorization;
  const v = await verifyAuth({
    authorization_id: a.authorization_id,
    organization_id: r.body.organization_id,
    conversation_id: r.body.conversation_id,
    recipient: r.body.recipient,
    text_sha256: sha256Hex(r.body.text),
    expires_at: a.expires_at,
  });
  return v.decision === 'ALLOWED' ? gatewayOk(r) : { status: 403, body: { code: `BLOCKED_${v.reason}` } };
};

beforeAll(async () => {
  await flushRedis();
  redis = new Redis(inject('redisUrl'));
  ai = await fakeServer(healthyAi);
  gw = await fakeServer(verifyingGateway);
  ({ app, db, server } = await bootApp({
    AI_ENGINE_URL: ai.url,
    AI_ENGINE_TIMEOUT_MS: '2000',
    GOOGLE_PLACES_API_KEY: '',
    PLACES_REAL_CALLS_ENABLED: 'false',
    PROSPECTING_DAILY_CALL_LIMIT: '100000',
    MESSAGING_PROVIDER: 'whatsapp_gateway',
    GATEWAY_URL: gw.url,
    GATEWAY_INTERNAL_TOKEN: GW_TOKEN,
    GATEWAY_SEND_SIGNING_SECRET: 'gateway-signing-secret-for-tests-0000000',
    GATEWAY_SESSION_ID: SESSION,
    GATEWAY_ORGANIZATION_ID: randomUUID(),
    BACKEND_CALLBACK_TOKEN: CALLBACK,
  }));
  A = await seedOrg(db);
  config = app.get<AppConfig>(APP_CONFIG);
  config.GATEWAY_ORGANIZATION_ID = A.org.id; // org só existe depois do boot
  jobs = new JobsProcessor(app.get(JobRegistry));
  waEvents = new WhatsAppEventsProcessor(app.get(WhatsAppEventsService));
});
afterAll(async () => {
  await app.close();
  await Promise.all([ai.close(), gw.close(), redis.quit()]);
  for (const k of Object.keys(process.env).filter((k) => k.startsWith('GATEWAY_') || k === 'BACKEND_CALLBACK_TOKEN'))
    delete process.env[k];
  process.env.MESSAGING_PROVIDER = 'simulated';
});
beforeEach(() => {
  ai.set(healthyAi);
  ai.calls.length = 0;
  gw.set(verifyingGateway);
});

// --- utilitários locais (mesmo formato de whatsapp.int.ts) ---

/** Mensagem recebida pelo consumidor da fila whatsapp-events (caminho real da ingestão). */
async function receive(phone: string, text: string) {
  const res = await waEvents.process({
    id: randomUUID(),
    data: {
      schema_version: '1.0',
      event_id: randomUUID(),
      event_type: 'whatsapp.message.received',
      organization_id: A.org.id,
      session_id: SESSION,
      occurred_at: new Date().toISOString(),
      idempotency_key: `k-${randomUUID()}`,
      correlation_id: 'corr-journey',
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
/** URL de uma porta local recém-fechada: conexão recusada de verdade (a porta 9 o fetch nem tenta). */
async function closedPortUrl() {
  const s = createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address() as AddressInfo;
  await new Promise((r) => s.close(r));
  return `http://127.0.0.1:${port}`;
}
const aiPaths = () => ai.calls.map((c) => c.path).filter((p) => p.startsWith('/v1/'));
const gwSends = () => gw.calls.filter((c) => c.path === `/internal/v1/sessions/${SESSION}/messages`).length;
const authKeys = async () => (await redis.keys('wa:sendauth:*')).filter((k) => !k.endsWith(':consumed')).length;

/** Fotografia de tudo que indicaria envio: linhas OUTBOUND, chamadas ao gateway e autorizações emitidas. */
async function sendFootprint(organizationId: string) {
  return {
    outbound: await db.message.count({ where: { organizationId, direction: 'OUTBOUND' } }),
    agentOutbound: await db.message.count({ where: { organizationId, direction: 'OUTBOUND', authorKind: 'AGENT' } }),
    gatewayCalls: gwSends(),
    authorizationsIssued: await db.auditLog.count({
      where: { organizationId, action: 'messaging.send_authorization.issued' },
    }),
    authorizationKeys: await authKeys(),
  };
}

describe('jornada comercial completa (Fase 1.3, item 7)', () => {
  const s = {} as {
    runId: string;
    leadId: string;
    companyId: string;
    convId: string;
    handoffId: string;
    opportunityId: string;
    proposalId: string;
    projectId: string;
    optOutConvId: string;
    afterOptOut: Awaited<ReturnType<typeof sendFootprint>>;
  };

  it('1. login do vendedor com sessão por cookie', async () => {
    sales = await login(server, A.users.sales.email);
    const session = await sales.get('/v1/auth/session');
    expect(session.status).toBe(200);
    expect(JSON.stringify(session.body)).toContain(A.users.sales.id);
    expect((await request(server).get('/v1/auth/session')).status).toBe(401); // sem o cookie: anônimo
  });

  it('2. busca simulada (FakePlacesClient; nenhuma chamada real à Places)', async () => {
    const places = app.get(PLACES_CLIENT);
    expect(places).toBeInstanceOf(FakePlacesClient);
    expect(places.simulated).toBe(true);
    expect(config.PLACES_REAL_CALLS_ENABLED).toBe('false');
    const est = await sales.post('/v1/prospecting/estimates', {
      segment: 'padaria',
      city: 'Recife',
      radius_m: 5000,
      max_calls: 21,
    });
    expect(est.status).toBe(200);
    expect(est.body.simulated).toBe(true);
    const run = await sales.post('/v1/prospecting/searches', { estimate_id: est.body.estimate_id }, key());
    expect(run.status).toBe(202);
    expect(run.body).toMatchObject({ status: 'QUEUED', simulated: true });
    s.runId = run.body.id;
    const done = await jobs.process({
      name: 'prospecting.run',
      data: { organizationId: A.org.id, runId: s.runId },
    } as never);
    expect(done).toMatchObject({ status: 'COMPLETED', simulated: true, new_count: 3 });
    const page = await sales.get(`/v1/prospecting/searches/${s.runId}/candidates?view=new`);
    expect(page.body.items.map((i: { place_id: string }) => i.place_id)).toContain(BOA_MASSA);
  });

  it('3. importa o lead da busca', async () => {
    const res = await sales.post(`/v1/prospecting/searches/${s.runId}/import`, { place_ids: [BOA_MASSA] }, key());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ created: 1, duplicates: 0 });
    const lead = await db.lead.findFirstOrThrow({
      where: { organizationId: A.org.id, company: { placeId: BOA_MASSA } },
    });
    expect(lead.status).toBe('NEW');
    s.leadId = lead.id;
    s.companyId = lead.companyId;
  });

  it('4. busca repetida → dedup: empresa aparece como anterior, sem empresa/lead duplicados', async () => {
    const est = await sales.post('/v1/prospecting/estimates', {
      segment: 'padaria',
      city: 'Recife',
      radius_m: 5000,
      max_calls: 21,
    });
    const run = await sales.post('/v1/prospecting/searches', { estimate_id: est.body.estimate_id }, key());
    const r2 = run.body.id as string;
    await jobs.process({ name: 'prospecting.run', data: { organizationId: A.org.id, runId: r2 } } as never);
    const fresh = await sales.get(`/v1/prospecting/searches/${r2}/candidates?view=new`);
    expect(fresh.body.items.map((i: { place_id: string }) => i.place_id)).not.toContain(BOA_MASSA);
    expect(fresh.body.counts).toMatchObject({ new: 2, previous: 1, previous_by_reason: { ALREADY_LEAD: 1 } });
    const prev = await sales.get(`/v1/prospecting/searches/${r2}/candidates?view=previous`);
    expect(prev.body.items).toHaveLength(1);
    expect(prev.body.items[0]).toMatchObject({
      place_id: BOA_MASSA,
      exclusion_reason: 'ALREADY_LEAD',
      prospecting_status: 'LEAD_SAVED',
      duplicate_of_lead_id: s.leadId,
    });
    const again = await sales.post(`/v1/prospecting/searches/${r2}/import`, { place_ids: [BOA_MASSA] }, key());
    expect(again.body).toMatchObject({ created: 0, duplicates: 1 });
    expect(await db.company.count({ where: { organizationId: A.org.id, placeId: BOA_MASSA } })).toBe(1);
    expect(await db.lead.count({ where: { organizationId: A.org.id, company: { placeId: BOA_MASSA } } })).toBe(1);
    expect(await db.lead.count({ where: { organizationId: A.org.id, company: { placeId: PAO_QUENTE } } })).toBe(0);
  });

  it('5. movimento no CRM: details → RESEARCHED → QUALIFIED → permissão → CONTACT_ALLOWED; primeiro envio → CONTACTED', async () => {
    const details = await sales.post(`/v1/prospecting/candidates/${BOA_MASSA}/details`, {}, key());
    expect(details.status).toBe(200);
    expect(details.body).toMatchObject({ score: 100, score_is_provisional: false, simulated: true });
    expect((await sales.get(`/v1/leads/${s.leadId}`)).body.status).toBe('RESEARCHED');

    // Sem permissão a transição para CONTACT_ALLOWED é recusada (pré-condição PERMISSION).
    expect((await sales.post(`/v1/leads/${s.leadId}/transitions`, { to: 'QUALIFIED' })).status).toBe(200);
    const early = await sales.post(`/v1/leads/${s.leadId}/transitions`, { to: 'CONTACT_ALLOWED' });
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('LEAD_TRANSITION_PRECONDITION_FAILED');

    const perm = await sales.post('/v1/compliance/permissions', {
      lead_id: s.leadId,
      channel: 'WHATSAPP',
      contact: BOA_MASSA_PHONE,
      legal_basis: 'CONSENT',
      evidence: 'Cliente pediu contato pelo WhatsApp no balcão (fictício).',
    });
    expect(perm.status).toBe(201);
    const allowed = await sales.post(`/v1/leads/${s.leadId}/transitions`, { to: 'CONTACT_ALLOWED' });
    expect(allowed.status).toBe(200);
    expect(allowed.body.status).toBe('CONTACT_ALLOWED');

    const conv = await sales.post('/v1/conversations', { lead_id: s.leadId }, key());
    expect(conv.status).toBe(201);
    expect(conv.body).toMatchObject({ channel: 'WHATSAPP', state: 'AI_ACTIVE', is_simulated: false });
    s.convId = conv.body.id;
    // Primeiro contato é humano (a IA nunca abre conversa): autorização assinada → gateway falso → SENT.
    const sent = await sales.post(
      `/v1/conversations/${s.convId}/messages`,
      { text: 'Olá! Sou da agência, posso falar sobre o site da padaria?' },
      key(),
    );
    expect(sent.status).toBe(202);
    expect(sent.body).toMatchObject({ status: 'SENT', author_kind: 'HUMAN', channel: 'WHATSAPP' });
    expect(gwSends()).toBe(1);
    expect((await sales.get(`/v1/leads/${s.leadId}`)).body.status).toBe('CONTACTED');
    const history = await db.stageHistory.findMany({
      where: { leadId: s.leadId, kind: 'LEAD_STATUS' },
      orderBy: { createdAt: 'asc' },
    });
    expect(history.map((h) => h.toValue)).toEqual(
      expect.arrayContaining(['RESEARCHED', 'QUALIFIED', 'CONTACT_ALLOWED', 'CONTACTED']),
    );
  });

  it('6. mensagem recebida pelo consumidor whatsapp-events → REPLIED', async () => {
    await receive(BOA_MASSA_PHONE, 'Oi! Tenho interesse, como funciona o site?');
    expect(await db.message.count({ where: { conversationId: s.convId, direction: 'INBOUND' } })).toBe(1);
    expect((await sales.get(`/v1/leads/${s.leadId}`)).body.status).toBe('REPLIED');
  });

  it('7. sugestão da IA: decisão do backend WAIT (regra 7), rascunho guardado, nada enviado', async () => {
    const before = await sendFootprint(A.org.id);
    const res = await sales.post(`/v1/conversations/${s.convId}/suggestions`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ decision: 'WAIT', decision_rule: 7, ai_available: true, draft_available: true });
    expect(res.body.suggestion.text).toBe('Olá! Posso explicar como funciona o site.');
    expect(aiPaths()).toEqual(['/v1/classify', '/v1/suggest-reply']);
    const run = await db.aiRun.findFirstOrThrow({
      where: { conversationId: s.convId, kind: 'SUGGEST_REPLY', status: 'SUCCEEDED' },
    });
    expect(run).toMatchObject({ decision: 'WAIT' });
    expect(run.output).toMatchObject({ text: 'Olá! Posso explicar como funciona o site.' });
    const inbound = await db.message.findFirstOrThrow({ where: { conversationId: s.convId, direction: 'INBOUND' } });
    expect(inbound.decidedAction).toBe('WAIT');
    expect(await sendFootprint(A.org.id)).toEqual(before);
  });

  it('8. intenção de compra (signals.purchase_intent) → HANDOFF PURCHASE_INTENT (regra 3), sem rascunho', async () => {
    await receive(BOA_MASSA_PHONE, 'Gostei! Quero fechar o site, como faço para contratar?');
    ai.set((r) =>
      r.path === '/v1/classify' ? { status: 200, body: classification({}, { purchase_intent: true }) } : healthyAi(r),
    );
    const before = await sendFootprint(A.org.id);
    const res = await sales.post(`/v1/conversations/${s.convId}/suggestions`);
    expect(res.body).toMatchObject({
      decision: 'HANDOFF',
      decision_rule: 3,
      handoff: { reason: 'PURCHASE_INTENT', state: 'PENDING', triggered_by: { kind: 'SYSTEM' } },
    });
    expect(res.body.suggestion).toBeUndefined();
    expect(aiPaths()).toEqual(['/v1/classify']);
    s.handoffId = res.body.handoff.id;
    expect(await sendFootprint(A.org.id)).toEqual(before);
  });

  it('9. handoff humano: HUMAN_PENDING, notificação, IA não responde mais; humano aceita e conversa', async () => {
    expect((await db.conversation.findUniqueOrThrow({ where: { id: s.convId } })).state).toBe('HUMAN_PENDING');
    expect(await db.handoff.findUniqueOrThrow({ where: { id: s.handoffId } })).toMatchObject({
      state: 'PENDING',
      reason: 'PURCHASE_INTENT',
    });
    expect(await db.domainEvent.count({ where: { aggregateId: s.convId, eventType: 'handoff.created' } })).toBe(1);
    const notes = await sales.get('/v1/notifications');
    expect(
      notes.body.items.some(
        (n: { type: string; resource_id: string }) => n.type === 'HANDOFF' && n.resource_id === s.convId,
      ),
    ).toBe(true);

    // Nova mensagem do contato: o motor só classifica (para não perder opt-out) e devolve WAIT regra 2.
    await receive(BOA_MASSA_PHONE, 'Alô? Alguém aí?');
    const before = await sendFootprint(A.org.id);
    const wait = await sales.post(`/v1/conversations/${s.convId}/suggestions`);
    expect(wait.body).toMatchObject({ decision: 'WAIT', decision_rule: 2 });
    expect(wait.body.suggestion).toBeUndefined();
    expect(aiPaths()).toEqual(['/v1/classify']);
    expect(await sendFootprint(A.org.id)).toEqual(before);

    const acc = await sales.post(`/v1/conversations/${s.convId}/handoff/accept`);
    expect(acc.body).toMatchObject({ state: 'ACCEPTED', assignee_user_id: A.users.sales.id });
    const human = await sales.post(
      `/v1/conversations/${s.convId}/messages`,
      { text: 'Oi, aqui é o vendedor. Vou te mandar a proposta.' },
      key(),
    );
    expect(human.status).toBe(202);
    expect(human.body).toMatchObject({ status: 'SENT', author_kind: 'HUMAN' });
    expect((await sendFootprint(A.org.id)).agentOutbound).toBe(0); // a IA nunca enviou nada
  });

  it('10. oportunidade + proposta registradas pela API', async () => {
    const opp = await sales.post(
      '/v1/opportunities',
      {
        lead_id: s.leadId,
        title: 'Site institucional',
        expected_value: 2500,
      },
      key(),
    );
    expect(opp.status).toBe(201);
    expect(opp.body).toMatchObject({ stage: 'INTERESTED', lead_id: s.leadId, currency: 'BRL', closed_at: null });
    s.opportunityId = opp.body.id;
    expect((await sales.get(`/v1/leads/${s.leadId}`)).body.status).toBe('INTERESTED');

    const prop = await sales.post(`/v1/opportunities/${s.opportunityId}/proposals`, {
      title: 'Proposta site',
      amount: '2500.00',
      items: [{ description: 'Site de 5 páginas', amount: 2500 }],
      status: 'SENT',
    });
    expect(prop.status).toBe(201);
    expect(prop.body).toMatchObject({ amount: 2500, currency: 'BRL', status: 'SENT' });
    s.proposalId = prop.body.id;
    const stage = await sales.patch(`/v1/opportunities/${s.opportunityId}/stage`, { to: 'PROPOSAL' });
    expect(stage.status).toBe(200);
    expect((await sales.get(`/v1/leads/${s.leadId}`)).body.status).toBe('PROPOSAL');
  });

  it('11. negócio ganho: oportunidade WON com closed_at; lead WON; empresa CLIENT', async () => {
    const won = await sales.patch(`/v1/opportunities/${s.opportunityId}/stage`, { to: 'WON', reason: 'assinou' });
    expect(won.status).toBe(200);
    expect(won.body.stage).toBe('WON');
    expect(Date.parse(won.body.closed_at)).not.toBeNaN();
    expect((await sales.get(`/v1/leads/${s.leadId}`)).body.status).toBe('WON');
    expect((await db.company.findUniqueOrThrow({ where: { id: s.companyId } })).prospectingStatus).toBe('CLIENT');
    // WON é terminal: a conversa é encerrada e o handoff aberto, cancelado (leads.service closeConversations).
    expect((await db.conversation.findUniqueOrThrow({ where: { id: s.convId } })).state).toBe('CLOSED');
    expect((await db.handoff.findUniqueOrThrow({ where: { id: s.handoffId } })).state).toBe('CANCELLED');
  });

  it('12. Studio: projeto de site ligado à oportunidade ganha (e por ela ao lead)', async () => {
    const templates = await sales.get('/v1/studio/templates');
    expect(templates.status).toBe(200);
    const slug = templates.body.items[0].slug as string;
    const k = key();
    const project = await sales.post('/v1/studio/projects', { opportunity_id: s.opportunityId, template_id: slug }, k);
    expect(project.status).toBe(201);
    expect(project.body).toMatchObject({ opportunity_id: s.opportunityId, status: expect.any(String) });
    s.projectId = project.body.id;
    const site = await db.clientSite.findUniqueOrThrow({
      where: { id: s.projectId },
      include: { opportunity: { select: { leadId: true } } },
    });
    expect(site.opportunity.leadId).toBe(s.leadId);
    const list = await sales.get('/v1/studio/projects');
    expect(list.body.items.map((p: { id: string }) => p.id)).toContain(s.projectId);
    const dup = await sales.post('/v1/studio/projects', { opportunity_id: s.opportunityId, template_id: slug }, key());
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('PROJECT_ALREADY_EXISTS');
  });

  it('13. opt-out pedido pelo contato ("SAIR") → OPTED_OUT, supressão CONTACT_REQUEST, conversa fechada', async () => {
    // A conversa da venda foi encerrada no WON: a mensagem do cliente abre uma conversa nova (consumidor).
    await receive(BOA_MASSA_PHONE, 'SAIR');
    const msg = await db.message.findFirstOrThrow({ where: { organizationId: A.org.id, body: 'SAIR' } });
    s.optOutConvId = msg.conversationId;
    expect(s.optOutConvId).not.toBe(s.convId);
    expect(msg.decidedAction).toBe('STOP');
    expect((await sales.get(`/v1/leads/${s.leadId}`)).body.status).toBe('OPTED_OUT');
    expect(await db.contactSuppression.count({ where: { companyId: s.companyId, source: 'CONTACT_REQUEST' } })).toBe(1);
    expect((await db.conversation.findUniqueOrThrow({ where: { id: s.optOutConvId } })).state).toBe('CLOSED');
    expect(await db.auditLog.count({ where: { targetId: s.optOutConvId, action: 'opt_out.detected' } })).toBe(1);
    // O que já foi fechado continua: oportunidade WON e projeto do Studio intactos.
    expect(await db.opportunity.findUniqueOrThrow({ where: { id: s.opportunityId } })).toMatchObject({ stage: 'WON' });
    expect((await db.opportunity.findUniqueOrThrow({ where: { id: s.opportunityId } })).closedAt).not.toBeNull();
    expect(await db.clientSite.count({ where: { id: s.projectId } })).toBe(1);
    expect((await db.company.findUniqueOrThrow({ where: { id: s.companyId } })).prospectingStatus).toBe(
      'DO_NOT_CONTACT',
    );
    s.afterOptOut = await sendFootprint(A.org.id);
  });

  it('14. contato posterior bloqueado: envio, nova conversa, sugestão e conversa reaberta pelo contato', async () => {
    const closed = await sales.post(`/v1/conversations/${s.convId}/messages`, { text: 'Só mais uma coisa...' }, key());
    expect(closed.status).toBe(409);
    expect(closed.body.code).toBe('CONVERSATION_CLOSED');
    const reopen = await sales.post('/v1/conversations', { lead_id: s.leadId }, key());
    expect(reopen.status).toBe(409);
    expect(reopen.body.code).toBe('CONTACT_SUPPRESSED');
    const stop = await sales.post(`/v1/conversations/${s.convId}/suggestions`);
    expect(stop.body).toMatchObject({ decision: 'STOP', decision_rule: 1 });
    expect(aiPaths()).toEqual([]); // supressão decide sem consultar a IA

    // O contato escreve de novo: nenhuma conversa ativa é aberta (Fase 1.4, §5.8 do DESIGN-B); a mensagem
    // fica registrada na conversa encerrada do número, sem notificação nem IA, e o envio continua barrado.
    const notes = await db.notification.count({ where: { organizationId: A.org.id } });
    await receive(BOA_MASSA_PHONE, 'Oi, ainda estão aí?');
    expect(
      await db.conversation.count({ where: { leadId: s.leadId, id: { notIn: [s.convId, s.optOutConvId] } } }),
    ).toBe(0);
    const newer = await db.conversation.findUniqueOrThrow({ where: { id: s.optOutConvId } });
    expect(newer.state).toBe('CLOSED');
    expect(await db.message.count({ where: { conversationId: newer.id, body: 'Oi, ainda estão aí?' } })).toBe(1);
    expect(await db.notification.count({ where: { organizationId: A.org.id } })).toBe(notes);
    const blocked = await sales.post(`/v1/conversations/${newer.id}/messages`, { text: 'Olá de novo!' }, key());
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('CONVERSATION_CLOSED');
    const again = await sales.post(`/v1/conversations/${newer.id}/suggestions`);
    expect(again.body).toMatchObject({ decision: 'STOP', decision_rule: 1 });
    expect(aiPaths()).toEqual([]);
    expect((await sales.get(`/v1/leads/${s.leadId}`)).body.status).toBe('OPTED_OUT');

    // Nenhuma linha OUTBOUND nova, nenhuma chamada ao gateway, nenhuma autorização emitida.
    expect(await sendFootprint(A.org.id)).toEqual(s.afterOptOut);
  });
});

// --- falhas: nenhum envio indevido ---

/** Lead com permissão WHATSAPP e conversa aberta pela API (fora da jornada). */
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
  const res = await sales.post('/v1/conversations', { lead_id: lead.id }, key());
  expect(res.status).toBe(201);
  return { lead, company, conv: res.body as { id: string } };
}
const outboundOf = (conversationId: string) =>
  db.message.findMany({ where: { conversationId, direction: 'OUTBOUND' }, orderBy: { createdAt: 'asc' } });

describe('falhas sem envio indevido', () => {
  beforeAll(async () => {
    sales ??= await login(server, A.users.sales.email);
  });

  it('AI Engine/Ollama fora (503): sugestão degrada para HANDOFF AI_UNAVAILABLE, nada enviado; opt-out ainda suprime', async () => {
    const { conv, lead, company } = await waConversation();
    const phone = company.normalizedPhone!;
    await receive(phone, 'Quanto custa um site?');
    ai.set(() => ({ status: 503, body: { code: 'AI_UNAVAILABLE' } }));
    const before = await sendFootprint(A.org.id);
    const res = await sales.post(`/v1/conversations/${conv.id}/suggestions`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      decision: 'HANDOFF',
      decision_rule: 4,
      ai_available: false,
      draft_available: false,
      handoff: { reason: 'AI_UNAVAILABLE' },
    });
    expect(res.body.suggestion).toBeUndefined();
    expect(await db.notification.count({ where: { resourceId: conv.id, type: 'AI_UNAVAILABLE' } })).toBeGreaterThan(0);
    expect((await db.aiRun.findFirstOrThrow({ where: { conversationId: conv.id, kind: 'CLASSIFY' } })).status).toBe(
      'FAILED',
    );
    expect(await sendFootprint(A.org.id)).toEqual(before);

    // IA continua fora: o pedido de opt-out é detectado na ingestão, sem IA.
    ai.calls.length = 0;
    await receive(phone, 'não quero mais receber mensagens');
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('OPTED_OUT');
    expect(await db.contactSuppression.count({ where: { companyId: company.id, source: 'CONTACT_REQUEST' } })).toBe(1);
    expect((await db.conversation.findUniqueOrThrow({ where: { id: conv.id } })).state).toBe('CLOSED');
    expect((await sales.post(`/v1/conversations/${conv.id}/suggestions`)).body).toMatchObject({
      decision: 'STOP',
      decision_rule: 1,
    });
    expect(aiPaths()).toEqual([]);
    expect(await sendFootprint(A.org.id)).toEqual(before);
  });

  it('Redis fora: comandos com efeito recusam limpo (503), fila indisponível marca a busca FAILED; nada enviado', async () => {
    const { conv } = await waConversation();
    const est = await sales.post('/v1/prospecting/estimates', {
      segment: 'barbearia',
      city: 'Recife',
      radius_m: 5000,
      max_calls: 3,
    });
    const before = await sendFootprint(A.org.id);

    // (a) Instância apontada para um Redis inexistente (mesmo banco): login segue (sessão no Postgres),
    // mas a idempotência falha fechada antes de qualquer efeito.
    const down = await bootApp({ REDIS_URL: 'redis://127.0.0.1:9/0' });
    try {
      down.app.get<AppConfig>(APP_CONFIG).GATEWAY_ORGANIZATION_ID = A.org.id;
      const c = await login(down.server, A.users.sales.email);
      const send = await c.post(`/v1/conversations/${conv.id}/messages`, { text: 'Oi!' }, key());
      expect(send.status).toBe(503);
      expect(send.body.code).toBe('IDEMPOTENCY_UNAVAILABLE');
      const search = await c.post('/v1/prospecting/searches', { estimate_id: est.body.estimate_id }, key());
      expect(search.status).toBe(503);
      expect(search.body.code).toBe('IDEMPOTENCY_UNAVAILABLE');
      expect((await db.searchRun.findUniqueOrThrow({ where: { id: est.body.estimate_id } })).status).toBeNull();
    } finally {
      await down.app.close();
    }
    expect(await sendFootprint(A.org.id)).toEqual(before);

    // (b) Só a fila BullMQ falha ao enfileirar: busca confirmada vira FAILED, 503 QUEUE_UNAVAILABLE, sem chamar a Places.
    const queue = app.get<Queue>(getQueueToken(JOBS_QUEUE));
    const add = vi.spyOn(queue, 'add').mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:6379'));
    const places = app.get<FakePlacesClient>(PLACES_CLIENT);
    const searchText = vi.spyOn(places, 'searchText');
    try {
      const run = await sales.post('/v1/prospecting/searches', { estimate_id: est.body.estimate_id }, key());
      expect(run.status).toBe(503);
      expect(run.body.code).toBe('QUEUE_UNAVAILABLE');
      expect(await db.searchRun.findUniqueOrThrow({ where: { id: est.body.estimate_id } })).toMatchObject({
        status: 'FAILED',
        error: 'fila indisponível',
      });
      expect(searchText).not.toHaveBeenCalled();
    } finally {
      add.mockRestore();
      searchText.mockRestore();
    }

    // (c) Redis cai no meio do envio (ao gravar a autorização): 503 específico, nenhuma linha, nada chega ao gateway.
    const client = app.get<Redis>(REDIS);
    const realSet = client.set.bind(client) as (...a: unknown[]) => Promise<unknown>;
    const set = vi
      .spyOn(client, 'set')
      .mockImplementation(((k: string, ...rest: unknown[]) =>
        k.startsWith('wa:sendauth:')
          ? Promise.reject(new Error('connect ECONNREFUSED'))
          : realSet(k, ...rest)) as never);
    try {
      const res = await sales.post(`/v1/conversations/${conv.id}/messages`, { text: 'Oi!' }, key());
      expect([res.status, res.body.code]).toEqual([503, 'SEND_UNAVAILABLE']);
    } finally {
      set.mockRestore();
    }
    expect(await outboundOf(conv.id)).toHaveLength(0);
    expect(await sendFootprint(A.org.id)).toEqual(before);
  });

  it('gateway fora (503 e porta fechada): envio falha com erro, não fica SENT, lead não avança; retentativa segura', async () => {
    const { conv, lead } = await waConversation('CONTACT_ALLOWED');
    const k = key();

    gw.set(() => ({ status: 503, body: { code: 'SESSION_UNAVAILABLE' } }));
    const refused = await sales.post(`/v1/conversations/${conv.id}/messages`, { text: 'Olá!' }, k);
    expect(refused.status).toBe(502);
    expect(refused.body.code).toBe('GATEWAY_SEND_FAILED');

    const realUrl = config.GATEWAY_URL;
    config.GATEWAY_URL = await closedPortUrl();
    try {
      const unreachable = await sales.post(`/v1/conversations/${conv.id}/messages`, { text: 'Olá!' }, k);
      expect(unreachable.status).toBe(503);
      expect(unreachable.body.code).toBe('GATEWAY_UNAVAILABLE');
    } finally {
      config.GATEWAY_URL = realUrl;
    }

    const failed = await outboundOf(conv.id);
    // 503 do gateway → recusa explícita; conexão recusada → a requisição não saiu. Os dois: FAILED, com etapa auditada.
    expect(failed.map((m) => m.status)).toEqual(['FAILED', 'FAILED']);
    const stages = await db.auditLog.findMany({
      where: { action: 'messaging.send.not_sent', targetId: { in: failed.map((m) => m.id) } },
      orderBy: { createdAt: 'asc' },
    });
    expect(stages.map((a) => a.payload)).toEqual([
      expect.objectContaining({ stage: 'gateway_refused', code: 'SESSION_UNAVAILABLE' }),
      expect.objectContaining({ stage: 'gateway_connect', code: 'ECONNREFUSED' }),
    ]);
    // Autorizações das tentativas falhas foram queimadas: a retentativa não deixa duas vivas.
    for (const m of failed) {
      expect(await verifyAuth(await authFor(m.id))).toEqual({ decision: 'BLOCKED', reason: 'AUTHORIZATION_CONSUMED' });
    }
    expect(failed.every((m) => m.externalMessageId === null && m.sentAt === null)).toBe(true);
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('CONTACT_ALLOWED');
    expect(
      await db.auditLog.count({
        where: { action: 'message.sent', payload: { path: ['conversation_id'], equals: conv.id } },
      }),
    ).toBe(0);

    // Gateway de volta: a mesma Idempotency-Key reexecuta (erro não é guardado) e envia uma vez só.
    gw.set(verifyingGateway);
    const retry = await sales.post(`/v1/conversations/${conv.id}/messages`, { text: 'Olá!' }, k);
    expect(retry.status).toBe(202);
    expect(retry.body.status).toBe('SENT');
    const replay = await sales.post(`/v1/conversations/${conv.id}/messages`, { text: 'Olá!' }, k);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.id).toBe(retry.body.id);
    const all = await outboundOf(conv.id);
    expect(all.filter((m) => m.status === 'SENT')).toHaveLength(1);
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('CONTACTED');
  });
});

// --- depois da recuperação: nada sai sem nova checagem ---

/** Registro da autorização emitida para a mensagem (Redis), como o gateway a reapresentaria. */
async function authFor(messageId: string): Promise<AuthFields> {
  for (const k of await redis.keys('wa:sendauth:*')) {
    if (k.endsWith(':consumed')) continue;
    const rec = JSON.parse((await redis.get(k))!) as AuthFields & { message_id: string };
    if (rec.message_id === messageId) return rec;
  }
  throw new Error(`sem autorização para ${messageId}`);
}
const verifiedAudits = async (messageId: string) =>
  (
    await db.auditLog.findMany({
      where: { targetId: messageId, action: 'messaging.send_authorization.verified' },
      orderBy: { createdAt: 'asc' },
    })
  ).map((r) => r.payload);
const revokePermission = (c: typeof sales, leadId: string, phone: string) =>
  c.post('/v1/compliance/permissions', {
    lead_id: leadId,
    channel: 'WHATSAPP',
    contact: phone,
    legal_basis: 'CONSENT',
    evidence: 'Contato revogou a autorização (fictício).',
    status: 'REVOKED',
  });
const send = (convId: string, k: string, c: typeof sales = sales) =>
  c.post(`/v1/conversations/${convId}/messages`, { text: 'Olá! Seguem os detalhes do site.' }, k);
const loseLead = (c: typeof sales, leadId: string) =>
  c.post(`/v1/leads/${leadId}/transitions`, { to: 'LOST', reason: 'desistiu' });

/**
 * Controle positivo: sem mudança de estado, a retentativa passa de novo pela política — no backend
 * (sendHuman → ContactPolicyService) e na reconfirmação do gateway (verify → ContactPolicyService).
 */
async function retryRechecksAndSends(convId: string, k: string) {
  const spy = vi.spyOn(app.get(ContactPolicyService), 'canContact');
  try {
    const res = await send(convId, k);
    expect(res.status).toBe(202);
    expect(res.body.status).toBe('SENT');
    expect(spy.mock.calls.map(([r]) => [r.kind, r.conversationState])).toEqual([
      ['HUMAN', 'AI_ACTIVE'], // conversations.service sendHuman
      ['HUMAN', 'AI_ACTIVE'], // whatsapp.module SendAuthorizationService.verify (chamado pelo gateway)
    ]);
    expect(await verifiedAudits(res.body.id)).toEqual([expect.objectContaining({ decision: 'ALLOWED', reason: null })]);
  } finally {
    spy.mockRestore();
  }
}
const four = async (status?: string) => [
  await waConversation(status),
  await waConversation(status),
  await waConversation(status),
  await waConversation(status),
];

describe('depois da recuperação: nada sai sem nova checagem', () => {
  beforeAll(async () => {
    sales ??= await login(server, A.users.sales.email);
  });

  it('IA fora: rascunho pendente; opt-out, handoff e permissão revogada na queda; ao voltar nada é enviado', async () => {
    const [a, b, c, p] = await four();
    const phone = (x: typeof a) => x!.company.normalizedPhone!;
    for (const x of [a, b, c, p]) await receive(phone(x), 'Quanto custa um site para a minha loja?');
    // Rascunhos para revisão humana (WAIT regra 7) antes da queda.
    for (const x of [a, c, p]) {
      expect((await sales.post(`/v1/conversations/${x!.conv.id}/suggestions`)).body).toMatchObject({
        decision: 'WAIT',
        decision_rule: 7,
        draft_available: true,
      });
    }

    ai.set(() => ({ status: 503, body: { code: 'AI_UNAVAILABLE' } }));
    const before = await sendFootprint(A.org.id);
    await receive(phone(a), 'SAIR'); // (a) opt-out na queda: detector determinístico, sem IA
    const hb = await sales.post(`/v1/conversations/${b!.conv.id}/suggestions`); // (b) handoff causado pela queda
    expect(hb.body).toMatchObject({ decision: 'HANDOFF', handoff: { reason: 'AI_UNAVAILABLE' } });
    expect((await revokePermission(sales, c!.lead.id, phone(c))).status).toBe(201); // (c) permissão revogada

    ai.set(healthyAi); // IA de volta
    ai.calls.length = 0;
    // (a) o rascunho não pode sair; o motor decide STOP pela supressão sem consultar a IA.
    expect((await send(a!.conv.id, key())).body.code).toBe('CONVERSATION_CLOSED');
    expect((await sales.post(`/v1/conversations/${a!.conv.id}/suggestions`)).body).toMatchObject({
      decision: 'STOP',
      decision_rule: 1,
    });
    // (b) conversa em HUMAN_PENDING: só classifica, WAIT regra 2, nenhum rascunho.
    const sb = await sales.post(`/v1/conversations/${b!.conv.id}/suggestions`);
    expect(sb.body).toMatchObject({ decision: 'WAIT', decision_rule: 2 });
    expect(sb.body.suggestion).toBeUndefined();
    // (c) política de canal (regra 6) barra o automático; envio humano do rascunho barrado.
    const sc = await sales.post(`/v1/conversations/${c!.conv.id}/suggestions`);
    expect(sc.body).toMatchObject({
      decision: 'WAIT',
      decision_rule: 6,
      decision_reason: 'CONTACT_PERMISSION_MISSING',
    });
    const hc = await send(c!.conv.id, key());
    expect([hc.status, hc.body.code]).toEqual([422, 'CONTACT_PERMISSION_MISSING']);
    // Motivo registrado: decided_action na mensagem avaliada e decision no ai_run.
    const lastIn = await db.message.findFirstOrThrow({
      where: { conversationId: c!.conv.id, direction: 'INBOUND' },
      orderBy: { createdAt: 'desc' },
    });
    expect(lastIn.decidedAction).toBe('WAIT');
    expect(aiPaths().filter((x) => x === '/v1/suggest-reply')).toHaveLength(1); // só (c) chegou ao rascunho
    expect(await sendFootprint(A.org.id)).toEqual(before);

    // Controle positivo: IA de volta e nada mudou → o motor reavalia a política (AUTOMATIC) e só sugere.
    const spy = vi.spyOn(app.get(ContactPolicyService), 'canContact');
    try {
      const sp = await sales.post(`/v1/conversations/${p!.conv.id}/suggestions`);
      expect(sp.body).toMatchObject({ decision: 'WAIT', decision_rule: 7, draft_available: true });
      expect(spy.mock.calls.map(([r]) => r.kind)).toEqual(['AUTOMATIC']);
    } finally {
      spy.mockRestore();
    }
    expect(await sendFootprint(A.org.id)).toEqual(before);
    await retryRechecksAndSends(p!.conv.id, key());
  });

  it('Redis/fila fora: envios tentados na queda; supressão, encerramento e revogação na queda; ao voltar nada sai sem nova checagem', async () => {
    const [a, b, c, p] = await four('CONTACT_ALLOWED');
    const keys = new Map([a, b, c, p].map((x) => [x, key()]));
    const phone = (x: typeof a) => x!.company.normalizedPhone!;

    // Redis cai ao gravar a autorização de (a): 503 SEND_UNAVAILABLE e nenhuma linha (nada a reconciliar).
    const client = app.get<Redis>(REDIS);
    const realSet = client.set.bind(client) as (...args: unknown[]) => Promise<unknown>;
    const set = vi
      .spyOn(client, 'set')
      .mockImplementation(((k: string, ...rest: unknown[]) =>
        k.startsWith('wa:sendauth:')
          ? Promise.reject(new Error('connect ECONNREFUSED'))
          : realSet(k, ...rest)) as never);
    try {
      const r = await send(a!.conv.id, keys.get(a)!);
      expect([r.status, r.body.code]).toEqual([503, 'SEND_UNAVAILABLE']);
    } finally {
      set.mockRestore();
    }
    expect(await outboundOf(a!.conv.id)).toHaveLength(0);
    const before = await sendFootprint(A.org.id);

    const down = await bootApp({ REDIS_URL: 'redis://127.0.0.1:9/0' });
    try {
      down.app.get<AppConfig>(APP_CONFIG).GATEWAY_ORGANIZATION_ID = A.org.id;
      const dc = await login(down.server, A.users.sales.email);
      for (const x of [a, b, c, p]) {
        const r = await send(x!.conv.id, keys.get(x)!, dc);
        expect([r.status, r.body.code]).toEqual([503, 'IDEMPOTENCY_UNAVAILABLE']);
      }
      // Mudanças de estado com o Redis fora (rotas que só gravam no Postgres).
      const supp = await dc.post('/v1/compliance/suppressions', {
        channel: 'WHATSAPP',
        contact: phone(a),
        reason: 'pediu',
      });
      expect(supp.status).toBe(201); // (a) opt-out registrado pelo vendedor
      expect((await loseLead(dc, b!.lead.id)).status).toBe(200); // (b) LOST encerra a conversa
      expect((await revokePermission(dc, c!.lead.id, phone(c))).status).toBe(201); // (c) permissão revogada
    } finally {
      await down.app.close();
    }
    expect(await sendFootprint(A.org.id)).toEqual(before);

    // Redis de volta: o worker drena a outbox e processa os eventos — nenhum consumidor envia mensagem.
    const registry = app.get(JobRegistry);
    const outbox = new OutboxPublisher(db, app.get<Queue>(getQueueToken(DOMAIN_EVENTS_QUEUE)));
    expect(await outbox.publishBatch()).toBeGreaterThan(0);
    const events = await db.domainEvent.findMany({
      where: { organizationId: A.org.id, publishedAt: { not: null } },
      distinct: ['eventType'],
    });
    for (const e of events) {
      expect(registry.eventHandlers(e.eventType)).toEqual([]);
      await new DomainEventsProcessor(registry).process({ data: { eventType: e.eventType } } as never);
    }
    expect(await sendFootprint(A.org.id)).toEqual(before);

    // Retentativa com as mesmas chaves: a política roda de novo e barra cada caso.
    const ra = await send(a!.conv.id, keys.get(a)!);
    expect([ra.status, ra.body.code]).toEqual([422, 'CONTACT_SUPPRESSED']);
    const rb = await send(b!.conv.id, keys.get(b)!);
    expect([rb.status, rb.body.code]).toEqual([409, 'CONVERSATION_CLOSED']);
    const rc = await send(c!.conv.id, keys.get(c)!);
    expect([rc.status, rc.body.code]).toEqual([422, 'CONTACT_PERMISSION_MISSING']);
    expect(await sendFootprint(A.org.id)).toEqual(before);
    expect(await outboundOf(a!.conv.id)).toHaveLength(0);

    await retryRechecksAndSends(p!.conv.id, keys.get(p)!);
  });

  it('gateway cai sem resposta e o Redis falha ao queimar a autorização: QUEUED com autorização viva; opt-out, encerramento e revogação na pendência; nada sai, a reconciliação encerra sem reenviar', async () => {
    const [a, b, c, p] = await four('CONTACT_ALLOWED');
    const keys = new Map([a, b, c, p].map((x) => [x, key()]));
    const pending = new Map<typeof a, string>();

    // Gateway recebe o comando e derruba a conexão sem responder (resultado desconhecido para o backend);
    // o Redis falha justo ao queimar a autorização → nada prova que não saiu: fica QUEUED.
    const drop = createServer((req) => {
      req.resume();
      req.on('end', () => req.socket.destroy());
    }).listen(0, '127.0.0.1');
    await once(drop, 'listening');
    const client = app.get<Redis>(REDIS);
    const realSet = client.set.bind(client) as (...args: unknown[]) => Promise<unknown>;
    const set = vi
      .spyOn(client, 'set')
      .mockImplementation(((k: string, ...rest: unknown[]) =>
        k.endsWith(':consumed') ? Promise.reject(new Error('connect ECONNREFUSED')) : realSet(k, ...rest)) as never);
    const realUrl = config.GATEWAY_URL;
    config.GATEWAY_URL = `http://127.0.0.1:${(drop.address() as AddressInfo).port}`;
    try {
      for (const x of [a, b, c, p]) {
        const r = await send(x!.conv.id, keys.get(x)!);
        expect([r.status, r.body.code]).toEqual([502, 'SEND_OUTCOME_UNKNOWN']);
        const [m] = await outboundOf(x!.conv.id);
        expect(m).toMatchObject({ status: 'QUEUED', externalMessageId: null, sentAt: null });
        pending.set(x, m!.id);
      }
    } finally {
      set.mockRestore();
      config.GATEWAY_URL = realUrl;
      await new Promise((r) => drop.close(r));
    }
    await receive(a!.company.normalizedPhone!, 'SAIR'); // (a) opt-out na pendência
    expect((await loseLead(sales, b!.lead.id)).status).toBe(200); // (b) conversa encerrada
    expect((await revokePermission(sales, c!.lead.id, c!.company.normalizedPhone!)).status).toBe(201); // (c)
    const before = await sendFootprint(A.org.id);

    // Gateway reapresenta a autorização antiga atrasado: a reconfirmação refaz a política e bloqueia,
    // com o motivo gravado em auditoria (messaging.send_authorization.verified).
    for (const [x, reason] of [
      [a, 'OPT_OUT'],
      [b, 'CONVERSATION_CLOSED'],
      [c, 'NOT_AUTHORIZED'],
    ] as const) {
      const id = pending.get(x)!;
      expect(await verifyAuth(await authFor(id))).toEqual({ decision: 'BLOCKED', reason });
      expect(await verifiedAudits(id)).toEqual([expect.objectContaining({ decision: 'BLOCKED', reason })]);
    }
    // Retentativa do vendedor com a mesma chave: barrada antes de emitir nova autorização.
    const ra = await send(a!.conv.id, keys.get(a)!);
    expect([ra.status, ra.body.code]).toEqual([409, 'CONVERSATION_CLOSED']);
    const rb = await send(b!.conv.id, keys.get(b)!);
    expect([rb.status, rb.body.code]).toEqual([409, 'CONVERSATION_CLOSED']);
    const rc = await send(c!.conv.id, keys.get(c)!);
    expect([rc.status, rc.body.code]).toEqual([422, 'CONTACT_PERMISSION_MISSING']);
    // (p) nada mudou, mas a autorização anterior ainda pode ser usada: nenhuma segunda autorização viva.
    const rp = await send(p!.conv.id, keys.get(p)!);
    expect([rp.status, rp.body.code]).toEqual([409, 'SEND_OUTCOME_PENDING']);
    expect(await sendFootprint(A.org.id)).toEqual(before);

    // Depois da expiração: nenhuma teve ALLOWED → certamente não enviadas → FAILED. Nada é enviado.
    const reconciler = app.get(SendReconciliationService);
    const later = new Date(Date.now() + (config.GATEWAY_AUTH_TTL_S + AUTH_GRACE_S + 5) * 1000);
    await reconciler.reconcile(later);
    await reconciler.reconcile(later); // segunda passada não decide de novo
    for (const x of [a, b, c, p]) {
      const id = pending.get(x)!;
      expect(await db.message.findUniqueOrThrow({ where: { id } })).toMatchObject({
        status: 'FAILED',
        externalMessageId: null,
      });
      expect(await db.auditLog.count({ where: { targetId: id, action: 'messaging.send.not_sent' } })).toBe(1);
    }
    expect(await sendFootprint(A.org.id)).toEqual(before);

    await retryRechecksAndSends(p!.conv.id, keys.get(p)!);
  });
});
