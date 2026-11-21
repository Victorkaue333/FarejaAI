import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@fareja/database';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { JobRegistry } from '../src/infra/queue/queue.module';
import { JobsProcessor } from '../src/worker.module';

import {
  AI_TOKEN,
  bootApp,
  classification,
  fakeServer,
  flushRedis,
  healthyAi,
  key,
  login,
  seedLead,
  seedOrg,
  suggestion,
} from './helpers';

let app: INestApplication;
let db: PrismaClient;
let server: any;
let ai: Awaited<ReturnType<typeof fakeServer>>;
let A: Awaited<ReturnType<typeof seedOrg>>;
let sales: Awaited<ReturnType<typeof login>>;

beforeAll(async () => {
  await flushRedis();
  ai = await fakeServer(healthyAi);
  ({ app, db, server } = await bootApp({ AI_ENGINE_URL: ai.url, AI_ENGINE_TIMEOUT_MS: '2000' }));
  A = await seedOrg(db);
  sales = await login(server, A.users.sales.email);
});
afterAll(async () => {
  await app.close();
  await ai.close();
});
beforeEach(() => {
  ai.set(healthyAi);
  ai.calls.length = 0;
});

/** Lead CONTACT_ALLOWED com permissão e conversa SIMULATED aberta pela API. */
async function openConversation(status = 'CONTACTED') {
  const { lead, company } = await seedLead(db, A.org.id, { status });
  await db.contactPermission.create({
    data: {
      organizationId: A.org.id,
      leadId: lead.id,
      channel: 'SIMULATED',
      normalizedContact: company.normalizedPhone!,
      legalBasis: 'CONSENT',
      evidence: 'teste',
    },
  });
  const res = await sales.post('/v1/conversations', { lead_id: lead.id }, key());
  expect(res.status).toBe(201);
  return { lead, company, conv: res.body as { id: string; state: string; channel: string } };
}
const inbound = (convId: string, text: string) =>
  sales.post(`/v1/conversations/${convId}/simulated-inbound`, { text }, key());
const outboundCount = (conversationId: string) =>
  db.message.count({ where: { conversationId, direction: 'OUTBOUND' } });

describe('Idempotency-Key (SDD §10.6)', () => {
  it('obrigatória, replay devolve a mesma resposta, corpo diferente → 409', async () => {
    const { lead } = await seedLead(db, A.org.id);
    expect((await sales.post('/v1/conversations', { lead_id: lead.id })).body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const k = key();
    const first = await sales.post('/v1/conversations', { lead_id: lead.id }, k);
    const replay = await sales.post('/v1/conversations', { lead_id: lead.id }, k);
    expect(first.status).toBe(201);
    expect(replay.status).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual(first.body);
    const other = await seedLead(db, A.org.id);
    expect((await sales.post('/v1/conversations', { lead_id: other.lead.id }, k)).body.code).toBe(
      'IDEMPOTENCY_KEY_REUSED',
    );
    // chave nova, mesma conversa aberta → 200 com a existente
    const again = await sales.post('/v1/conversations', { lead_id: lead.id }, key());
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
  });

  it('envio repetido com a mesma chave não duplica mensagem', async () => {
    const { conv } = await openConversation();
    const k = key();
    const a = await sales.post(`/v1/conversations/${conv.id}/messages`, { text: 'Olá!' }, k);
    const b = await sales.post(`/v1/conversations/${conv.id}/messages`, { text: 'Olá!' }, k);
    expect([a.status, b.status]).toEqual([202, 202]);
    expect(b.body.id).toBe(a.body.id);
    expect(await outboundCount(conv.id)).toBe(1);
  });
});

describe('envio humano + política (FR-MSG-004, T-COMP-002)', () => {
  it('envio simulado grava mensagem e delivery_event simulados; primeiro envio → CONTACTED', async () => {
    const { conv, lead } = await openConversation('CONTACT_ALLOWED');
    const res = await sales.post(`/v1/conversations/${conv.id}/messages`, { text: 'Bom dia, tudo bem?' }, key());
    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ direction: 'OUTBOUND', status: 'SENT', is_simulated: true, author_kind: 'HUMAN' });
    expect(await db.deliveryEvent.count({ where: { messageId: res.body.id, provider: 'simulated' } })).toBe(1);
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('CONTACTED');
  });

  it('opt-out bloqueia envio: supressão do contato → 422; lead OPTED_OUT → conversa fechada', async () => {
    const { conv, lead, company } = await openConversation();
    const supp = await sales.post('/v1/compliance/suppressions', {
      channel: 'SIMULATED',
      contact: company.normalizedPhone!,
      reason: 'pediu',
    });
    expect(supp.status).toBe(201);
    expect(
      (await sales.post('/v1/compliance/suppressions', { channel: 'SIMULATED', contact: company.normalizedPhone! }))
        .status,
    ).toBe(200);
    const blocked = await sales.post(`/v1/conversations/${conv.id}/messages`, { text: 'Oi de novo' }, key());
    expect(blocked.status).toBe(422);
    expect(blocked.body.code).toBe('CONTACT_SUPPRESSED');

    await sales.post(`/v1/leads/${lead.id}/transitions`, { to: 'OPTED_OUT', reason: 'opt-out' });
    expect((await sales.post(`/v1/conversations/${conv.id}/messages`, { text: 'x' }, key())).body.code).toBe(
      'CONVERSATION_CLOSED',
    );
    expect((await sales.post('/v1/conversations', { lead_id: lead.id }, key())).body.code).toBe('CONTACT_SUPPRESSED');
    expect(await outboundCount(conv.id)).toBe(0);
  });
});

describe('handoff (FR-MSG-003, T-MSG-003)', () => {
  it('atômico; IA não é chamada nem responde após handoff; aceitar e devolver à IA', async () => {
    const { conv } = await openConversation();
    await inbound(conv.id, 'Quero falar com uma pessoa');
    const h = await sales.post(`/v1/conversations/${conv.id}/handoff`, { summary: 'Contato quer humano' }, key());
    expect(h.status).toBe(201);
    expect(h.body).toMatchObject({
      state: 'PENDING',
      reason: 'MANUAL',
      triggered_by: { kind: 'USER', user_id: A.users.sales.id },
    });
    expect((await db.conversation.findUniqueOrThrow({ where: { id: conv.id } })).state).toBe('HUMAN_PENDING');
    expect(await db.domainEvent.count({ where: { aggregateId: conv.id, eventType: 'handoff.created' } })).toBe(1);
    expect(await db.notification.count({ where: { resourceId: conv.id, type: 'HANDOFF' } })).toBeGreaterThan(0);
    expect((await sales.post(`/v1/conversations/${conv.id}/handoff`, {}, key())).body.code).toBe(
      'CONVERSATION_STATE_INVALID',
    );

    // Nenhuma avaliação/resposta automática em HUMAN_PENDING/HUMAN_ACTIVE.
    await inbound(conv.id, 'Alô?');
    const s = await sales.post(`/v1/conversations/${conv.id}/suggestions`);
    expect(s.body).toMatchObject({ decision: 'WAIT', decision_rule: 2 });
    // fora de AI_ACTIVE só classifica (detectar opt-out); nunca pede rascunho
    expect(ai.calls.map((c) => c.path).filter((p) => p.startsWith('/v1/'))).toEqual(['/v1/classify']);

    const acc = await sales.post(`/v1/conversations/${conv.id}/handoff/accept`);
    expect(acc.status).toBe(200);
    expect(acc.body).toMatchObject({ state: 'ACCEPTED', assignee_user_id: A.users.sales.id });
    expect((await sales.post(`/v1/conversations/${conv.id}/suggestions`)).body.decision).toBe('WAIT');
    // humano ainda pode enviar em HUMAN_ACTIVE
    expect((await sales.post(`/v1/conversations/${conv.id}/messages`, { text: 'Oi, sou a Ana.' }, key())).status).toBe(
      202,
    );
    expect(
      await db.message.count({ where: { conversationId: conv.id, direction: 'OUTBOUND', authorKind: 'AGENT' } }),
    ).toBe(0);

    expect((await sales.post(`/v1/conversations/${conv.id}/automation`, { to: 'AI_ACTIVE' })).status).toBe(422);
    const back = await sales.post(`/v1/conversations/${conv.id}/automation`, { to: 'AI_ACTIVE', reason: 'atendido' });
    expect(back.body.state).toBe('AI_ACTIVE');
    expect((await db.handoff.findFirstOrThrow({ where: { conversationId: conv.id } })).state).toBe('RETURNED_TO_AI');
    // pausa/retomada e novo handoff possível
    expect((await sales.post(`/v1/conversations/${conv.id}/automation`, { to: 'AUTOMATION_PAUSED' })).body.state).toBe(
      'AUTOMATION_PAUSED',
    );
    expect((await sales.post(`/v1/conversations/${conv.id}/automation`, { to: 'AUTOMATION_PAUSED' })).status).toBe(409);
    expect((await sales.post(`/v1/conversations/${conv.id}/handoff`, {}, key())).status).toBe(201);
    expect(await db.auditLog.count({ where: { targetId: conv.id, action: 'conversation.state_changed' } })).toBe(2);
  });
});

describe('sugestão + motor de decisão com AI Engine falso (T-MSG-004)', () => {
  it('IA ok, resposta automática desligada → WAIT com rascunho; contexto mínimo e ai_runs gravados', async () => {
    const { conv } = await openConversation();
    for (let i = 0; i < 10; i++) await inbound(conv.id, `mensagem ${i}`);
    const res = await sales.post(`/v1/conversations/${conv.id}/suggestions`).set('X-Request-ID', 'req-suggest-0001');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ decision: 'WAIT', decision_rule: 7, ai_available: true, draft_available: true });
    expect(res.body.suggestion.text).toBeTruthy();
    const classify = ai.calls.find((c) => c.path === '/v1/classify')!;
    const suggest = ai.calls.find((c) => c.path === '/v1/suggest-reply')!;
    expect(classify.headers.authorization).toBe(`Bearer ${AI_TOKEN}`);
    expect(classify.headers['x-request-id']).toBe('req-suggest-0001');
    expect(classify.body.message).toMatchObject({ role: 'contact', text: 'mensagem 9' });
    expect(suggest.body.history.length).toBeLessThanOrEqual(8);
    expect(suggest.body.history.at(-1)).toMatchObject({ role: 'contact', text: 'mensagem 9' });
    expect(suggest.body).toMatchObject({ playbook_version: '1', context: { lead_status: 'REPLIED' } }); // inbound avançou CONTACTED → REPLIED
    // Catálogo validado; à IA só vai o formato CatalogItem do contrato (sem aliases/condições).
    expect(suggest.body.catalog).toEqual([{ service_id: 'site', name: 'Site institucional', price_text: null }]);
    expect(await db.aiRun.count({ where: { conversationId: conv.id, status: 'SUCCEEDED' } })).toBe(2);
    expect(await outboundCount(conv.id)).toBe(0); // nunca envia
  });

  it('pedido de humano → HANDOFF REQUESTED_BY_CONTACT (sem pedir rascunho)', async () => {
    const { conv } = await openConversation();
    await inbound(conv.id, 'Me passa para um atendente');
    ai.set((r) =>
      r.path === '/v1/classify'
        ? { status: 200, body: classification({ intent: 'REQUEST_HUMAN' }, { requests_human: true }) }
        : healthyAi(r),
    );
    const res = await sales.post(`/v1/conversations/${conv.id}/suggestions`);
    expect(res.body).toMatchObject({
      decision: 'HANDOFF',
      decision_rule: 3,
      handoff: { reason: 'REQUESTED_BY_CONTACT', triggered_by: { kind: 'SYSTEM' } },
    });
    expect(ai.calls.some((c) => c.path === '/v1/suggest-reply')).toBe(false);
    expect((await db.conversation.findUniqueOrThrow({ where: { id: conv.id } })).state).toBe('HUMAN_PENDING');
  });

  it.each([
    ['fora do ar (503)', () => ({ status: 503, body: { code: 'AI_UNAVAILABLE' } })],
    ['resposta fora do schema', () => ({ status: 200, body: { intent: 'GREETING' } })],
  ])('IA %s → HANDOFF AI_UNAVAILABLE + notificação', async (_label, reply) => {
    const { conv } = await openConversation();
    await inbound(conv.id, 'Olá');
    ai.set((r) => (r.path === '/v1/classify' ? reply() : healthyAi(r)));
    const res = await sales.post(`/v1/conversations/${conv.id}/suggestions`);
    expect(res.body).toMatchObject({
      decision: 'HANDOFF',
      decision_rule: 4,
      ai_available: false,
      handoff: { reason: 'AI_UNAVAILABLE' },
    });
    expect(await db.notification.count({ where: { resourceId: conv.id, type: 'AI_UNAVAILABLE' } })).toBeGreaterThan(0);
    const run = await db.aiRun.findFirstOrThrow({ where: { conversationId: conv.id, kind: 'CLASSIFY' } });
    expect(['FAILED', 'INVALID_OUTPUT']).toContain(run.status);
  });

  it('IA fora (conexão recusada) → HANDOFF AI_UNAVAILABLE', async () => {
    const down = await bootApp({ AI_ENGINE_URL: 'http://127.0.0.1:9', AI_ENGINE_TIMEOUT_MS: '1000' });
    try {
      const c = await login(down.server, A.users.admin.email);
      const { conv } = await openConversation();
      await inbound(conv.id, 'Olá');
      const res = await c.post(`/v1/conversations/${conv.id}/suggestions`);
      expect(res.body).toMatchObject({ decision: 'HANDOFF', handoff: { reason: 'AI_UNAVAILABLE' } });
      // A latência média vem de ai_runs (independe do engine): não entra na comparação exata.
      expect((await c.get('/v1/ai/status')).body).toMatchObject({
        engine: 'down',
        ollama: 'unknown',
        model: null,
        embed_model: null,
        models: [],
        index: 'unknown',
        prompt_template: null,
        latency_runs: expect.any(Number),
      });
    } finally {
      await down.app.close();
    }
  });

  it('guardrail no rascunho → WAIT regra 5; confiança baixa → HANDOFF LOW_CONFIDENCE', async () => {
    const { conv } = await openConversation();
    await inbound(conv.id, 'Quanto custa?');
    ai.set((r) =>
      r.path === '/v1/suggest-reply'
        ? { status: 200, body: suggestion({ guardrail_flags: ['PRICE_NOT_IN_CATALOG'] }) }
        : healthyAi(r),
    );
    expect((await sales.post(`/v1/conversations/${conv.id}/suggestions`)).body).toMatchObject({
      decision: 'WAIT',
      decision_rule: 5,
    });
    ai.set((r) =>
      r.path === '/v1/suggest-reply' ? { status: 200, body: suggestion({ confidence: 0.3 }) } : healthyAi(r),
    );
    expect((await sales.post(`/v1/conversations/${conv.id}/suggestions`)).body).toMatchObject({
      decision: 'HANDOFF',
      handoff: { reason: 'LOW_CONFIDENCE' },
    });
  });

  it('sinal opt_out → STOP, lead OPTED_OUT, supressão e conversa fechada', async () => {
    const { conv, lead, company } = await openConversation();
    // Frase fora do detector determinístico (que já suprimiria na ingestão): exercita o sinal da IA.
    await inbound(conv.id, 'Esse assunto não me interessa, encerra por aqui');
    ai.set((r) =>
      r.path === '/v1/classify'
        ? { status: 200, body: classification({ intent: 'OPT_OUT', recommended_action: 'STOP' }, { opt_out: true }) }
        : healthyAi(r),
    );
    const res = await sales.post(`/v1/conversations/${conv.id}/suggestions`);
    expect(res.body).toMatchObject({ decision: 'STOP', decision_rule: 1 });
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('OPTED_OUT');
    expect(
      await db.contactSuppression.count({ where: { companyId: company.id, source: 'AI_CLASSIFICATION_CONFIRMED' } }),
    ).toBe(1);
    expect((await db.conversation.findUniqueOrThrow({ where: { id: conv.id } })).state).toBe('CLOSED');
  });

  it('GET /v1/ai/status reflete o estado real (Ollama fora = unreachable)', async () => {
    ai.set((r) =>
      r.path === '/v1/providers/check'
        ? { status: 200, body: { reachable: false, model_available: false, models: [] } }
        : healthyAi(r),
    );
    const res = await sales.get('/v1/ai/status');
    expect(res.body).toMatchObject({ engine: 'up', ollama: 'unreachable', models: [], index: 'loaded' });
  });

  it('GET /v1/messaging/status com provedor simulado: not_applicable, sem envio real (viewer lê)', async () => {
    const viewer = await login(server, A.users.viewer.email);
    const res = await viewer.get('/v1/messaging/status');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      provider: 'simulated',
      gateway_mode: null,
      real_sending_enabled: false,
      connection: 'not_applicable',
      session_id: null,
    });
    expect(Date.parse(res.body.checked_at)).not.toBeNaN();
  });

  it('base de conhecimento: versão nova indexada; IA fora → FAILED sem perder o documento', async () => {
    const admin = await login(server, A.users.admin.email);
    const d1 = await admin.post('/v1/knowledge/documents', {
      document_key: 'faq-precos',
      kind: 'FAQ',
      title: 'FAQ',
      body: 'Preços só pelo catálogo.',
    });
    expect(d1.body).toMatchObject({ version: 1, index_status: 'INDEXED', index_version: 'idx-1' });
    ai.set(() => ({ status: 503, body: { code: 'INDEX_ERROR' } }));
    const d2 = await admin.post('/v1/knowledge/documents', {
      document_key: 'faq-precos',
      kind: 'FAQ',
      title: 'FAQ',
      body: 'v2',
    });
    expect(d2.body).toMatchObject({ version: 2, index_status: 'FAILED' });
    expect((await admin.get('/v1/knowledge/documents')).body.items.length).toBeGreaterThanOrEqual(2);
  });
});

describe('contato simulado (ADR-04, só dev)', () => {
  it('simulated-inbound aceita contact_name opcional, sanitiza e o lead passa a mostrá-lo', async () => {
    const { conv, lead, company } = await openConversation();
    const res = await sales.post(
      `/v1/conversations/${conv.id}/simulated-inbound`,
      { text: 'Oi', contact_name: `  Cliente${String.fromCharCode(13, 10)}Fictício  ` },
      key(),
    );
    expect(res.status).toBe(201);
    expect((await db.conversation.findUniqueOrThrow({ where: { id: conv.id } })).contactName).toBe('Cliente Fictício');
    await db.company.update({
      where: { id: company.id },
      data: { fetchedAt: new Date(Date.now() - 2 * 86_400_000), expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await sales.get(`/v1/leads/${lead.id}`)).body).toMatchObject({
      display_name: 'Cliente Fictício',
      identity_source: 'conversation',
      contact: { conversation_id: conv.id, is_simulated: true },
    });
    const tooLong = await sales.post(
      `/v1/conversations/${conv.id}/simulated-inbound`,
      { text: 'Oi', contact_name: 'x'.repeat(257) },
      key(),
    );
    expect(tooLong.status).toBe(422);
  });
});

describe('opt-out fora de AI_ACTIVE, listas e jobs', () => {
  it('opt-out pedido em HUMAN_ACTIVE ainda vira STOP + OPTED_OUT (regra 1 antes da 2)', async () => {
    const { conv, lead } = await openConversation();
    await db.conversation.update({ where: { id: conv.id }, data: { state: 'HUMAN_ACTIVE' } });
    await inbound(conv.id, 'Pare de me mandar mensagem');
    ai.set((r) =>
      r.path === '/v1/classify'
        ? { status: 200, body: classification({ intent: 'OPT_OUT', recommended_action: 'STOP' }, { opt_out: true }) }
        : healthyAi(r),
    );
    expect((await sales.post(`/v1/conversations/${conv.id}/suggestions`)).body).toMatchObject({
      decision: 'STOP',
      decision_rule: 1,
    });
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('OPTED_OUT');
    expect(ai.calls.some((c) => c.path === '/v1/suggest-reply')).toBe(false);
  });

  it('inbox filtra por estado; notificações são do usuário; admin testa o provedor', async () => {
    const { conv } = await openConversation();
    await sales.post(`/v1/conversations/${conv.id}/handoff`, {}, key());
    const pending = await sales.get('/v1/conversations?state=HUMAN_PENDING');
    expect(pending.status).toBe(200);
    expect(pending.body.items.every((c: { state: string }) => c.state === 'HUMAN_PENDING')).toBe(true);
    expect(pending.body.items.map((c: { id: string }) => c.id)).toContain(conv.id);
    const notes = await sales.get('/v1/notifications');
    expect(notes.status).toBe(200);
    expect(
      notes.body.items.some(
        (n: { type: string; resource_id: string }) => n.type === 'HANDOFF' && n.resource_id === conv.id,
      ),
    ).toBe(true);
    const admin = await login(server, A.users.admin.email);
    const test = await admin.post('/v1/ai/providers/test');
    expect(test.status).toBe(200);
    expect(test.body).toMatchObject({ engine: 'up', reachable: true, models: ['qwen3:8b'] });
    expect(ai.calls.find((c) => c.path === '/v1/providers/check')?.body).toEqual({}); // nenhuma URL repassada
  });

  it('simulações: 202 enfileirado; handler do registro grava ai_run SIMULATION', async () => {
    const scenario = await db.trainingScenario.create({
      data: {
        organizationId: A.org.id,
        name: `opt-out ${randomUUID()}`,
        turns: [{ role: 'contact', text: 'Não quero mais' }],
        expectedAction: 'STOP',
        isCritical: true,
      },
    });
    const res = await sales.post('/v1/ai/simulations', { scenario_ids: [scenario.id] });
    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ scenarios: 1, status: 'QUEUED' });
    ai.set((r) =>
      r.path === '/v1/simulations/run'
        ? { status: 200, body: { results: [{ scenario_id: scenario.id, passed: true }] } }
        : healthyAi(r),
    );
    const processor = new JobsProcessor(app.get(JobRegistry));
    const data = { organizationId: A.org.id, scenarioIds: [scenario.id], requestedByUserId: A.users.sales.id };
    expect(await processor.process({ name: 'ai.simulation', data } as never)).toEqual({ ok: true });
    expect(ai.calls.find((c) => c.path === '/v1/simulations/run')?.body).toMatchObject({
      playbook_version: '1',
      scenarios: [{ scenario_id: scenario.id, expected_action: 'STOP' }],
    });
    expect(await db.aiRun.count({ where: { organizationId: A.org.id, kind: 'SIMULATION', status: 'SUCCEEDED' } })).toBe(
      1,
    );
    await expect(processor.process({ name: 'job.desconhecido', data: {} } as never)).rejects.toThrow('sem handler');
    expect((await sales.post('/v1/ai/simulations', { scenario_ids: [randomUUID()] })).body.code).toBe('NO_SCENARIOS');
  });
});
