import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@fareja/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bootApp, fakeServer, flushRedis, healthyAi, key, login, seedLead, seedOrg, WEB_ORIGIN } from './helpers';

// Lista de Conversas com prévia, não lidas e handoff aberto; última análise persistida (FR-MSG-001, FR-AI-002).
let app: INestApplication;
let db: PrismaClient;
let server: any;
let ai: Awaited<ReturnType<typeof fakeServer>>;
let A: Awaited<ReturnType<typeof seedOrg>>;
let sales: Awaited<ReturnType<typeof login>>;
let viewer: Awaited<ReturnType<typeof login>>;

beforeAll(async () => {
  await flushRedis();
  ai = await fakeServer(healthyAi);
  ({ app, db, server } = await bootApp({ AI_ENGINE_URL: ai.url, AI_ENGINE_TIMEOUT_MS: '2000' }));
  A = await seedOrg(db);
  sales = await login(server, A.users.sales.email);
  viewer = await login(server, A.users.viewer.email);
});
afterAll(async () => {
  await app.close();
  await ai.close();
});

async function openConversation() {
  const { lead, company } = await seedLead(db, A.org.id, { status: 'CONTACTED' });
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
  return res.body as { id: string };
}
const inbound = (id: string, text: string) => sales.post(`/v1/conversations/${id}/simulated-inbound`, { text }, key());
const item = async (c: Awaited<ReturnType<typeof login>>, id: string) =>
  ((await c.get('/v1/conversations?limit=100')).body.items as { id: string }[]).find((i) => i.id === id) as Record<
    string,
    any
  >;

describe('favoritas, arquivadas e apagar para mim (FR-MSG-005)', () => {
  const hide = (c: Awaited<ReturnType<typeof login>>, id: string, msg: string) =>
    c.agent.delete(`/v1/conversations/${id}/messages/${msg}`).set('Origin', WEB_ORIGIN);

  it('favorita e arquivada são da pessoa; recebida depois de arquivar traz de volta', async () => {
    const conv = await openConversation();
    await inbound(conv.id, 'Oi');

    const fav = await sales.patch(`/v1/conversations/${conv.id}/preferences`, { favorite: true, archived: true });
    expect(fav.status).toBe(200);
    expect(fav.body).toMatchObject({ is_favorite: true, is_archived: true });
    expect(await item(sales, conv.id)).toMatchObject({ is_favorite: true, is_archived: true });
    expect(await item(viewer, conv.id)).toMatchObject({ is_favorite: false, is_archived: false });

    await inbound(conv.id, 'Ainda tem interesse?');
    expect((await item(sales, conv.id)).is_archived).toBe(false);
    expect((await item(sales, conv.id)).is_favorite).toBe(true);

    expect((await sales.patch(`/v1/conversations/${conv.id}/preferences`, {})).status).toBe(422);
    expect((await viewer.patch(`/v1/conversations/${conv.id}/preferences`, { favorite: true })).status).toBe(200);
  });

  it('handoff pendente nunca fica escondido em Arquivadas', async () => {
    const conv = await openConversation();
    await inbound(conv.id, 'Quero falar com alguém');
    await sales.post(`/v1/conversations/${conv.id}/handoff`, { summary: 'Pediu humano' }, key());
    await sales.patch(`/v1/conversations/${conv.id}/preferences`, { archived: true });
    expect((await item(sales, conv.id)).is_archived).toBe(false);
  });

  it('apagar para mim esconde só de quem apagou, guarda a mensagem e audita', async () => {
    const conv = await openConversation();
    await inbound(conv.id, 'Mensagem para apagar');
    const list = await sales.get(`/v1/conversations/${conv.id}/messages`);
    const msg = (list.body.items as { id: string; body: string }[]).find((m) => m.body === 'Mensagem para apagar')!;

    expect((await hide(sales, conv.id, msg.id)).status).toBe(204);
    expect((await hide(sales, conv.id, msg.id)).status).toBe(204); // repetir é inofensivo
    const mine = (await sales.get(`/v1/conversations/${conv.id}/messages`)).body.items as { id: string }[];
    expect(mine.map((m) => m.id)).not.toContain(msg.id);
    const theirs = (await viewer.get(`/v1/conversations/${conv.id}/messages`)).body.items as { id: string }[];
    expect(theirs.map((m) => m.id)).toContain(msg.id);

    expect(await db.message.findUnique({ where: { id: msg.id } })).not.toBeNull();
    const audits = await db.auditLog.count({ where: { action: 'message.hidden', targetId: msg.id } });
    expect(audits).toBe(1);

    expect((await hide(sales, conv.id, '00000000-0000-4000-8000-000000000000')).status).toBe(404);

    // Envio sem confirmação não some: a revisão dele é o que destrava a conversa.
    await inbound(conv.id, 'Outra');
    const other = (
      (await sales.get(`/v1/conversations/${conv.id}/messages`)).body.items as { id: string; body: string }[]
    ).find((m) => m.body === 'Outra')!;
    await db.message.update({ where: { id: other.id }, data: { status: 'OUTCOME_UNKNOWN' } });
    const refused = await hide(sales, conv.id, other.id);
    expect([refused.status, refused.body.code]).toEqual([409, 'MESSAGE_NOT_HIDEABLE']);
  });
});

describe('GET /v1/conversations — prévia, não lidas e handoff', () => {
  it('prévia curta da última mensagem; não lidas por pessoa; POST /read zera só para quem leu', async () => {
    const conv = await openConversation();
    await inbound(conv.id, 'Oi!\n\nQuero saber   do site');
    await inbound(conv.id, 'x'.repeat(300));

    const s = await item(sales, conv.id);
    expect(s.unread_count).toBe(2);
    expect(s.last_message_preview).toHaveLength(80);
    expect(s.last_message_at).toEqual(expect.any(String));
    expect(s.handoff).toBeNull();

    expect((await viewer.post(`/v1/conversations/${conv.id}/read`)).status).toBe(204);
    expect((await item(viewer, conv.id)).unread_count).toBe(0);
    expect((await item(sales, conv.id)).unread_count).toBe(2); // marca é da pessoa

    await inbound(conv.id, 'Mais uma');
    expect((await item(viewer, conv.id)).unread_count).toBe(1);
    expect((await item(viewer, conv.id)).last_message_preview).toBe('Mais uma');

    // detalhe (GET .../messages) traz o mesmo resumo
    const detail = await viewer.get(`/v1/conversations/${conv.id}/messages`);
    expect(detail.body.conversation).toMatchObject({ unread_count: 1, last_message_preview: 'Mais uma' });
  });

  it('marcar como lida não muda updated_at da conversa (ordem da lista)', async () => {
    const conv = await openConversation();
    await inbound(conv.id, 'Olá');
    const before = (await db.conversation.findUniqueOrThrow({ where: { id: conv.id } })).updatedAt;
    await sales.post(`/v1/conversations/${conv.id}/read`);
    expect((await db.conversation.findUniqueOrThrow({ where: { id: conv.id } })).updatedAt).toEqual(before);
  });

  it('handoff aberto vem com motivo e resumo', async () => {
    const conv = await openConversation();
    await inbound(conv.id, 'Quero falar com alguém');
    expect((await sales.post(`/v1/conversations/${conv.id}/handoff`, { summary: 'Pediu humano' }, key())).status).toBe(
      201,
    );
    const s = await item(sales, conv.id);
    expect(s.state).toBe('HUMAN_PENDING');
    expect(s.handoff).toMatchObject({ reason: 'MANUAL', summary: 'Pediu humano', state: 'PENDING' });
  });

  it('conversa de outra organização: 404 em /read e /insight', async () => {
    const B = await seedOrg(db, ['sales']);
    const other = await login(server, B.users.sales.email);
    const conv = await openConversation();
    expect((await other.post(`/v1/conversations/${conv.id}/read`)).status).toBe(404);
    expect((await other.get(`/v1/conversations/${conv.id}/insight`)).status).toBe(404);
  });
});

describe('GET /v1/conversations/{id}/insight — última análise gravada', () => {
  it('vazio antes da análise; depois devolve o mesmo que o POST; mensagem nova marca outdated sem rascunho', async () => {
    const conv = await openConversation();
    expect((await sales.get(`/v1/conversations/${conv.id}/insight`)).body).toEqual({});

    await inbound(conv.id, 'Quanto custa um site?');
    const post = await sales.post(`/v1/conversations/${conv.id}/suggestions`);
    expect(post.status).toBe(200);
    const aiCalls = () => ai.calls.filter((c) => c.path.startsWith('/v1/')).length;
    const calls = aiCalls();
    const got = await sales.get(`/v1/conversations/${conv.id}/insight`);
    expect(got.status).toBe(200);
    expect(aiCalls()).toBe(calls); // leitura nunca chama a IA
    expect(got.body).toMatchObject({
      decision: post.body.decision,
      classification: { intent: post.body.classification.intent },
    });
    if (post.body.suggestion) expect(got.body.suggestion.text).toBe(post.body.suggestion.text);
    expect(got.body).not.toHaveProperty('outdated');

    await inbound(conv.id, 'Oi? Alguém aí?');
    const stale = await sales.get(`/v1/conversations/${conv.id}/insight`);
    expect(stale.body).toMatchObject({ outdated: true, decision: post.body.decision });
    expect(stale.body).not.toHaveProperty('suggestion');
  });
});
