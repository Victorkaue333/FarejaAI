import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@fareja/database';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { LeadsService } from '../src/modules/leads/leads.service';
import { ProspectingService } from '../src/modules/prospecting/prospecting.service';
import { OutboxPublisher } from '../src/worker.module';
import { bootApp, fakeServer, flushRedis, healthyAi, key, login, seedLead, seedOrg } from './helpers';

let app: INestApplication;
let db: PrismaClient;
let server: any;
let ai: Awaited<ReturnType<typeof fakeServer>>;
let A: Awaited<ReturnType<typeof seedOrg>>;
let B: Awaited<ReturnType<typeof seedOrg>>;
type Client = Awaited<ReturnType<typeof login>>;
let salesA: Client;
let viewerA: Client;
let adminA: Client;
let salesB: Client;

beforeAll(async () => {
  await flushRedis();
  ai = await fakeServer(healthyAi);
  ({ app, db, server } = await bootApp({ AI_ENGINE_URL: ai.url }));
  A = await seedOrg(db);
  B = await seedOrg(db, ['owner', 'sales']);
  [salesA, viewerA, adminA, salesB] = await Promise.all([
    login(server, A.users.sales.email),
    login(server, A.users.viewer.email),
    login(server, A.users.admin.email),
    login(server, B.users.sales.email),
  ]);
});
afterAll(async () => {
  await app.close();
  await ai.close();
});

describe('RBAC (FR-ACCESS-001, SDD §2.2)', () => {
  it('viewer lê, mas não altera nada (403)', async () => {
    const { lead } = await seedLead(db, A.org.id);
    expect((await viewerA.get('/v1/leads')).status).toBe(200);
    expect((await viewerA.get(`/v1/leads/${lead.id}`)).status).toBe(200);
    expect((await viewerA.patch(`/v1/leads/${lead.id}`, { tags: ['x'] })).status).toBe(403);
    expect((await viewerA.post(`/v1/leads/${lead.id}/transitions`, { to: 'RESEARCHED' })).status).toBe(403);
    expect((await viewerA.post('/v1/compliance/suppressions', { lead_id: lead.id })).status).toBe(403);
    expect((await viewerA.post('/v1/conversations', { lead_id: lead.id }, 'test-viewer-0001')).status).toBe(403);
  });
  it('sales: sem testar provedor de IA, publicar conhecimento ou reabrir LOST (403)', async () => {
    const { lead } = await seedLead(db, A.org.id, { status: 'LOST' });
    expect((await salesA.post('/v1/ai/providers/test')).status).toBe(403);
    expect((await salesA.post('/v1/knowledge/documents', { kind: 'FAQ', title: 'x', body: 'y' })).status).toBe(403);
    const reopen = await salesA.post(`/v1/leads/${lead.id}/transitions`, { to: 'RESEARCHED' });
    expect(reopen.status).toBe(403);
    expect((await adminA.post(`/v1/leads/${lead.id}/transitions`, { to: 'RESEARCHED' })).status).toBe(200);
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).lostReason).toBeNull();
  });
});

describe('isolamento por organização (T-ACCESS-002, IDOR → 404)', () => {
  it('recurso de outra organização é 404 em leitura, escrita e ids no corpo', async () => {
    const { lead } = await seedLead(db, A.org.id, { status: 'REPLIED' });
    const conv = await db.conversation.create({
      data: { organizationId: A.org.id, leadId: lead.id, channel: 'SIMULATED', isSimulated: true },
    });
    const opp = await db.opportunity.create({ data: { organizationId: A.org.id, leadId: lead.id, title: 'Opp A' } });

    expect((await salesB.get(`/v1/leads/${lead.id}`)).status).toBe(404);
    expect((await salesB.patch(`/v1/leads/${lead.id}`, { tags: ['x'] })).status).toBe(404);
    expect((await salesB.post(`/v1/leads/${lead.id}/transitions`, { to: 'INTERESTED' })).status).toBe(404);
    expect((await salesB.get(`/v1/conversations/${conv.id}/messages`)).status).toBe(404);
    expect((await salesB.post(`/v1/conversations/${conv.id}/messages`, { text: 'oi' }, 'test-idor-0001')).status).toBe(
      404,
    );
    expect((await salesB.post(`/v1/conversations/${conv.id}/handoff`, {}, 'test-idor-0002')).status).toBe(404);
    expect((await salesB.patch(`/v1/opportunities/${opp.id}/stage`, { to: 'LOST', reason: 'x' })).status).toBe(404);
    expect((await salesB.post(`/v1/opportunities/${opp.id}/proposals`, { title: 'p', amount: 100 })).status).toBe(404);
    // ids no corpo
    expect((await salesB.post('/v1/opportunities', { lead_id: lead.id, title: 'roubo' }, key())).status).toBe(404);
    expect((await salesB.post('/v1/conversations', { lead_id: lead.id }, 'test-idor-0003')).status).toBe(404);
    expect((await salesB.post('/v1/compliance/suppressions', { lead_id: lead.id })).status).toBe(404);
    expect(
      (
        await salesB.post('/v1/compliance/permissions', {
          lead_id: lead.id,
          channel: 'WHATSAPP',
          contact: '+5511999990000',
          legal_basis: 'CONSENT',
          evidence: 'form',
        })
      ).status,
    ).toBe(404);
    // listas não vazam
    expect((await salesB.get('/v1/leads')).body.items.find((l: { id: string }) => l.id === lead.id)).toBeUndefined();
    // id malformado não vira 500
    expect((await salesB.get('/v1/leads/nao-e-uuid')).status).toBe(404);
    // nada mudou na organização A
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('REPLIED');
  });
});

describe('transições de lead (T-LEAD-004, FR-LEAD-004)', () => {
  it('segue a tabela, exige precondições, grava stage_history + audit + outbox', async () => {
    const { lead, company } = await seedLead(db, A.org.id, { score: null });
    const t = (to: string, extra: object = {}) => salesA.post(`/v1/leads/${lead.id}/transitions`, { to, ...extra });

    expect((await t('WON')).body.code).toBe('LEAD_TRANSITION_INVALID');
    expect((await t('RESEARCHED')).status).toBe(200);
    expect((await t('QUALIFIED')).body.code).toBe('LEAD_TRANSITION_PRECONDITION_FAILED'); // sem score
    await db.company.update({ where: { id: company.id }, data: { score: 40, rulesVersion: 'score-v1' } });
    expect((await t('QUALIFIED')).status).toBe(200);
    expect((await t('CONTACT_ALLOWED')).body.code).toBe('LEAD_TRANSITION_PRECONDITION_FAILED'); // sem permissão
    const perm = await salesA.post('/v1/compliance/permissions', {
      lead_id: lead.id,
      channel: 'SIMULATED',
      contact: company.normalizedPhone!,
      legal_basis: 'LEGITIMATE_INTEREST',
      evidence: 'Pedido de orçamento pelo formulário (fictício)',
    });
    expect(perm.status).toBe(201);
    expect((await t('CONTACT_ALLOWED')).status).toBe(200);
    // CONTACTED é do sistema (primeiro envio), nunca do usuário.
    expect((await t('CONTACTED')).body.code).toBe('LEAD_TRANSITION_INVALID');
    expect((await t('LOST')).body.code).toBe('LEAD_TRANSITION_PRECONDITION_FAILED'); // motivo obrigatório
    const lost = await t('LOST', { reason: 'Sem orçamento', lost_reason: 'NO_INTEREST' });
    expect(lost.body).toMatchObject({ status: 'LOST', lost_reason: 'NO_INTEREST' });

    const detail = await salesA.get(`/v1/leads/${lead.id}`);
    expect(detail.body.history.map((h: { to: string }) => h.to)).toEqual([
      'RESEARCHED',
      'QUALIFIED',
      'CONTACT_ALLOWED',
      'LOST',
    ]);
    expect(detail.body.score_breakdown).toEqual([{ rule: 'HAS_PHONE', points: 20, reason: 'telefone presente' }]);
    expect(await db.auditLog.count({ where: { targetId: lead.id, action: 'lead.transitioned' } })).toBe(4);
    const audit = await db.auditLog.findFirstOrThrow({ where: { targetId: lead.id, action: 'lead.transitioned' } });
    expect(audit.requestId).toBeTruthy();
    expect(await db.domainEvent.count({ where: { aggregateId: lead.id, eventType: 'lead.status_changed' } })).toBe(4);
  });

  it('PATCH só altera tags/notas (status no corpo → 422)', async () => {
    const { lead } = await seedLead(db, A.org.id);
    expect((await salesA.patch(`/v1/leads/${lead.id}`, { status: 'WON' })).status).toBe(422);
    const ok = await salesA.patch(`/v1/leads/${lead.id}`, { tags: ['padaria', 'centro'], note: 'Ligou pela manhã.' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'NEW', tags: ['padaria', 'centro'] });
    expect(ok.body.notes[0].body).toBe('Ligou pela manhã.');
    expect((await salesA.get('/v1/leads?tag=centro')).body.items.map((l: { id: string }) => l.id)).toContain(lead.id);
  });

  it('OPTED_OUT cria supressão na mesma transação e fecha conversas/handoffs', async () => {
    const { lead, company } = await seedLead(db, A.org.id, { status: 'CONTACTED' });
    const conv = await db.conversation.create({
      data: {
        organizationId: A.org.id,
        leadId: lead.id,
        channel: 'SIMULATED',
        isSimulated: true,
        state: 'HUMAN_PENDING',
      },
    });
    await db.handoff.create({
      data: {
        organizationId: A.org.id,
        conversationId: conv.id,
        leadId: lead.id,
        reason: 'MANUAL',
        triggeredByKind: 'SYSTEM',
        summary: 's',
      },
    });
    expect(
      (await salesA.post(`/v1/leads/${lead.id}/transitions`, { to: 'OPTED_OUT', reason: 'pediu para não receber' }))
        .status,
    ).toBe(200);
    expect(await db.contactSuppression.count({ where: { companyId: company.id, revokedAt: null } })).toBe(1);
    expect((await db.conversation.findUniqueOrThrow({ where: { id: conv.id } })).state).toBe('CLOSED');
    expect((await db.handoff.findFirstOrThrow({ where: { conversationId: conv.id } })).state).toBe('CANCELLED');
    expect((await db.company.findUniqueOrThrow({ where: { id: company.id } })).prospectingStatus).toBe(
      'DO_NOT_CONTACT',
    );
    expect((await salesA.post(`/v1/leads/${lead.id}/transitions`, { to: 'RESEARCHED' })).body.code).toBe(
      'LEAD_TRANSITION_INVALID',
    );
    const supp = await salesA.get('/v1/compliance/suppressions');
    expect(supp.body.items.some((s: { company_id: string }) => s.company_id === company.id)).toBe(true);
  });

  it('LeadsService.createFromCompany é idempotente por (organização, empresa) — API do Agent F', async () => {
    const { company } = await seedLead(db, A.org.id);
    const other = await db.company.create({
      data: { organizationId: A.org.id, placeId: 'test-place-agentf-1', displayName: 'Nova (fictícia)' },
    });
    const leads = app.get(LeadsService);
    const first = await leads.createFromCompany({ organizationId: A.org.id, companyId: other.id });
    const again = await leads.createFromCompany({ organizationId: A.org.id, companyId: other.id });
    expect([first.created, again.created]).toEqual([true, false]);
    expect(again.lead.id).toBe(first.lead.id);
    expect((await db.company.findUniqueOrThrow({ where: { id: other.id } })).prospectingStatus).toBe('LEAD_SAVED');
    expect(await leads.importCompanies(A.org.id, [company.id, other.id])).toEqual({ created: 0, duplicates: 2 });
    await expect(leads.createFromCompany({ organizationId: B.org.id, companyId: other.id })).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe('CRM (FR-CRM-001..003)', () => {
  it('oportunidade, proposta humana e estágios alinhados ao LeadStatus', async () => {
    const { lead } = await seedLead(db, A.org.id, { status: 'REPLIED' });
    const opp = await salesA.post(
      '/v1/opportunities',
      {
        lead_id: lead.id,
        title: 'Site institucional',
        expected_value: 2500,
      },
      key(),
    );
    expect(opp.status).toBe(201);
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('INTERESTED');
    const move = (to: string, extra: object = {}) =>
      salesA.patch(`/v1/opportunities/${opp.body.id}/stage`, { to, ...extra });
    expect((await move('WON')).body.code).toBe('OPPORTUNITY_STAGE_INVALID');
    expect((await move('PROPOSAL')).body.code).toBe('LEAD_TRANSITION_PRECONDITION_FAILED'); // proposta obrigatória
    expect(
      (await salesA.post(`/v1/opportunities/${opp.body.id}/proposals`, { title: 'Proposta', amount: '2500.00' }))
        .status,
    ).toBe(201);
    expect(
      (await salesA.post(`/v1/opportunities/${opp.body.id}/activities`, { type: 'CALL', description: 'Ligação' }))
        .status,
    ).toBe(201);
    expect((await move('PROPOSAL')).status).toBe(200);
    expect((await move('NEGOTIATION')).status).toBe(200);
    expect((await move('WON')).body.stage).toBe('WON');
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('WON');
    const list = await salesA.get('/v1/opportunities');
    expect(list.body.counts.WON).toBeGreaterThanOrEqual(1);
    expect(await db.stageHistory.count({ where: { opportunityId: opp.body.id, kind: 'OPPORTUNITY_STAGE' } })).toBe(4);

    // Studio: projeto só para WON, um por oportunidade.
    const p = await salesA.post(
      '/v1/studio/projects',
      { opportunity_id: opp.body.id, template_id: 'institucional-basico' },
      'test-studio-0001',
    );
    expect(p.status).toBe(201);
    expect(
      (
        await salesA.post(
          '/v1/studio/projects',
          { opportunity_id: opp.body.id, template_id: 'cardapio-digital' },
          'test-studio-0002',
        )
      ).status,
    ).toBe(409);
    expect((await salesA.get('/v1/studio/projects')).body.items.length).toBe(1);
  });
});

describe('outbox e analytics', () => {
  it('publicador marca published_at e enfileira com jobId = id do evento', async () => {
    const added: { opts: { jobId: string } }[] = [];
    const publisher = new OutboxPublisher(db, {
      addBulk: async (jobs: typeof added) => void added.push(...jobs),
    } as never);
    const n = await publisher.publishBatch();
    expect(n).toBeGreaterThan(0);
    expect(
      await db.domainEvent.count({ where: { id: { in: added.map((j) => j.opts.jobId) }, publishedAt: null } }),
    ).toBe(0);
  });
  it('resumo calculado de linhas reais', async () => {
    const res = await viewerA.get('/v1/analytics/summary');
    expect(res.status).toBe(200);
    const total = Object.values(res.body.leads_by_status as Record<string, number>).reduce((a, b) => a + b, 0);
    expect(total).toBe(await db.lead.count({ where: { organizationId: A.org.id } }));
  });
});

describe('identidade do lead depois que o dado da Google expira (ADR-04)', () => {
  const expire = (companyId: string) =>
    db.company.update({
      where: { id: companyId },
      data: { fetchedAt: new Date(Date.now() - 2 * 86_400_000), expiresAt: new Date(Date.now() - 1000) },
    });
  const conversation = (organizationId: string, leadId: string, contactName: string | null, contactAddress: string) =>
    db.conversation.create({
      data: { organizationId, leadId, channel: 'SIMULATED', isSimulated: true, contactName, contactAddress },
    });
  const inList = async (c: Client, id: string) =>
    (await c.get('/v1/leads?limit=100')).body.items.find((l: { id: string }) => l.id === id);

  it('Google no prazo: nome da Google, com o contato da conversa ao lado', async () => {
    const { lead } = await seedLead(db, A.org.id);
    await conversation(A.org.id, lead.id, 'João Fictício', '+5531999990001');
    const body = (await salesA.get(`/v1/leads/${lead.id}`)).body;
    expect(body).toMatchObject({ display_name: 'Padaria Fictícia', identity_source: 'google_places' });
    expect(body.contact).toMatchObject({ name: 'João Fictício', address: '+5531999990001', is_simulated: true });
  });

  it('Google vencida (ainda não apagada e depois apagada) + conversa → nome do contato da conversa, mais recente', async () => {
    const { lead, company } = await seedLead(db, A.org.id);
    await conversation(A.org.id, lead.id, 'Nome Antigo', '+5531999990002');
    const recent = await conversation(A.org.id, lead.id, 'Maria Fictícia', '+5531999990002');
    await expire(company.id);
    const expected = {
      display_name: 'Maria Fictícia',
      identity_source: 'conversation',
      company: { display_name: null },
      contact: { conversation_id: recent.id, name: 'Maria Fictícia' },
    };
    // Linha vencida ainda com o nome da Google no banco: o nome não pode vazar.
    expect((await salesA.get(`/v1/leads/${lead.id}`)).body).toMatchObject(expected);
    expect(await inList(salesA, lead.id)).toMatchObject(expected);
    await app.get(ProspectingService).purgeExpiredPlacesContent();
    expect((await db.company.findUniqueOrThrow({ where: { id: company.id } })).displayName).toBeNull();
    expect((await salesA.get(`/v1/leads/${lead.id}`)).body).toMatchObject(expected);
  });

  it('conversa sem nome → número mascarado; sem conversa → não identificado (sem inventar nome)', async () => {
    const masked = await seedLead(db, A.org.id);
    await conversation(A.org.id, masked.lead.id, null, '+5531999990003');
    await expire(masked.company.id);
    expect((await salesA.get(`/v1/leads/${masked.lead.id}`)).body).toMatchObject({
      display_name: '+55•••0003',
      identity_source: 'conversation',
    });

    const bare = await seedLead(db, A.org.id);
    await expire(bare.company.id);
    const none = {
      display_name: null,
      identity_source: 'unidentified',
      contact: null,
      company: { display_name: null },
    };
    expect((await salesA.get(`/v1/leads/${bare.lead.id}`)).body).toMatchObject(none);
    expect(await inList(salesA, bare.lead.id)).toMatchObject(none);
  });

  it('isolamento: contato de outra organização nunca aparece', async () => {
    const { lead, company } = await seedLead(db, A.org.id);
    await conversation(A.org.id, lead.id, 'Contato Só da A', '+5531999990004');
    await expire(company.id);
    expect((await salesB.get(`/v1/leads/${lead.id}`)).status).toBe(404);
    const listB = JSON.stringify((await salesB.get('/v1/leads?limit=100')).body);
    expect(listB).not.toContain('Contato Só da A');
    expect(listB).not.toContain(lead.id);
  });
});

describe('número da conversa: Google sem resposta expira; resposta torna dado próprio (ADR-04, complemento 2)', () => {
  // Retenção é global: não deixar conteúdo vencido para os testes de retenção de outros arquivos.
  afterEach(() => app.get(ProspectingService).purgeExpiredPlacesContent());
  const expire = (companyId: string) =>
    db.company.update({
      where: { id: companyId },
      data: { fetchedAt: new Date(Date.now() - 2 * 86_400_000), expiresAt: new Date(Date.now() - 1000) },
    });
  const open = async (leadId: string) => {
    const res = await salesA.post('/v1/conversations', { lead_id: leadId }, key());
    expect(res.status).toBe(201);
    return db.conversation.findUniqueOrThrow({ where: { id: res.body.id } });
  };

  it('retenção apaga o número da Google sem resposta e mantém histórico; com resposta, o número fica', async () => {
    const noReply = await seedLead(db, A.org.id);
    const replied = await seedLead(db, A.org.id);
    const c1 = await open(noReply.lead.id);
    const c2 = await open(replied.lead.id);
    expect(c1).toMatchObject({
      contactAddress: noReply.company.normalizedPhone,
      contactAddressSource: 'GOOGLE_PLACES',
    });
    // Envio nosso não é resposta; resposta (mesmo simulada) promove o número.
    expect((await salesA.post(`/v1/conversations/${c1.id}/messages`, { text: 'Olá' }, key())).status).toBe(202);
    await salesA.post(`/v1/conversations/${c2.id}/simulated-inbound`, { text: 'Oi' }, key());
    expect((await db.conversation.findUniqueOrThrow({ where: { id: c2.id } })).contactAddressSource).toBe('CHANNEL');

    const svc = app.get(ProspectingService);
    await svc.purgeExpiredPlacesContent();
    expect((await db.conversation.findUniqueOrThrow({ where: { id: c1.id } })).contactAddress).not.toBeNull(); // no prazo
    await expire(noReply.company.id);
    await expire(replied.company.id);
    const before1 = await db.conversation.findUniqueOrThrow({ where: { id: c1.id } });
    expect((await svc.purgeExpiredPlacesContent()).contacts).toBeGreaterThanOrEqual(1);
    expect(await db.conversation.findUniqueOrThrow({ where: { id: c1.id } })).toMatchObject({
      contactAddress: null,
      contactAddressSource: null,
      updatedAt: before1.updatedAt, // retenção não reordena o inbox
    });
    expect(await db.message.count({ where: { conversationId: c1.id } })).toBe(1);
    expect((await salesA.get(`/v1/conversations/${c1.id}/messages`)).body.items).toHaveLength(1);
    expect((await salesA.get(`/v1/leads/${noReply.lead.id}`)).body).toMatchObject({
      display_name: null,
      identity_source: 'unidentified',
      contact: { address: null, address_source: null },
    });
    expect(await db.conversation.findUniqueOrThrow({ where: { id: c2.id } })).toMatchObject({
      contactAddress: replied.company.normalizedPhone,
      contactAddressSource: 'CHANNEL',
    });
    expect((await svc.purgeExpiredPlacesContent()).contacts).toBe(0); // idempotente

    // Google renovada (refetch de detalhes): abrir de novo repõe o número na conversa aberta, ainda GOOGLE_PLACES.
    await db.company.update({
      where: { id: noReply.company.id },
      data: {
        expiresAt: new Date(Date.now() + 86_400_000),
        detailsFetchedAt: new Date(),
        detailsExpiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const reopened = await salesA.post('/v1/conversations', { lead_id: noReply.lead.id }, key());
    expect(reopened.status).toBe(200);
    expect(reopened.body.id).toBe(c1.id);
    expect(await db.conversation.findUniqueOrThrow({ where: { id: c1.id } })).toMatchObject({
      contactAddress: noReply.company.normalizedPhone,
      contactAddressSource: 'GOOGLE_PLACES',
    });
  });

  it('abrir conversa depois que a Google venceu não copia o número dela; número já respondido é reaproveitado', async () => {
    const stale = await seedLead(db, A.org.id);
    await expire(stale.company.id);
    expect(await open(stale.lead.id)).toMatchObject({ contactAddress: null, contactAddressSource: null });

    const known = await seedLead(db, A.org.id);
    const first = await open(known.lead.id);
    await salesA.post(`/v1/conversations/${first.id}/simulated-inbound`, { text: 'Oi' }, key());
    await db.conversation.update({ where: { id: first.id }, data: { state: 'CLOSED' } });
    await expire(known.company.id);
    expect(await open(known.lead.id)).toMatchObject({
      contactAddress: known.company.normalizedPhone,
      contactAddressSource: 'CHANNEL',
    });
  });
});

describe('nome do lead confirmado por humano (ADR-04, complemento 2)', () => {
  // Retenção é global: não deixar conteúdo vencido para os testes de retenção de outros arquivos.
  afterEach(() => app.get(ProspectingService).purgeExpiredPlacesContent());
  const inbound = (convId: string, contact_name: string) =>
    salesA.post(`/v1/conversations/${convId}/simulated-inbound`, { text: 'Oi', contact_name }, key());
  const openFor = async () => {
    const seeded = await seedLead(db, A.org.id);
    const conv = (await salesA.post('/v1/conversations', { lead_id: seeded.lead.id }, key())).body as { id: string };
    return { ...seeded, conv };
  };
  const reviewNotes = (leadId: string) =>
    db.notification.findMany({ where: { type: 'NAME_REVIEW', resourceId: leadId } });

  it('nome suspeito do canal → nome a confirmar + alerta ao dono do lead e owner/admin, sem número nem nome da Google', async () => {
    const { lead, company, conv } = await openFor();
    await db.lead.update({ where: { id: lead.id }, data: { ownerUserId: A.users.sales.id } });
    await inbound(conv.id, 'Deus é fiel 🙏');
    const body = (await salesA.get(`/v1/leads/${lead.id}`)).body;
    expect(body).toMatchObject({
      display_name: 'Padaria Fictícia',
      identity_source: 'google_places',
      confirmed_name: null,
      name_review_required: true,
      name_candidates: { whatsapp: 'Deus é fiel 🙏', google: 'Padaria Fictícia' },
    });
    const notes = await reviewNotes(lead.id);
    expect(notes.map((n) => n.userId).sort()).toEqual([A.users.owner.id, A.users.admin.id, A.users.sales.id].sort());
    expect(notes[0]!.payload).toMatchObject({
      kind: 'name_review',
      lead_id: lead.id,
      conversation_id: conv.id,
      candidates: { whatsapp: 'Deus é fiel 🙏' },
    });
    expect((notes[0]!.payload as { reasons: string[] }).reasons).toContain('GENERIC_PHRASE');
    const raw = JSON.stringify(notes.map((n) => n.payload));
    expect(raw).not.toContain('Padaria'); // nome da Google expira: não é copiado
    expect(raw).not.toContain(company.normalizedPhone!.slice(-8));
    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: 'lead.name_review_required', targetId: lead.id },
    });
    expect(JSON.stringify(audit.payload)).not.toContain('Deus');
    const adminList = (await adminA.get('/v1/notifications')).body.items as { type: string; resource_id: string }[];
    expect(adminList.some((n) => n.type === 'NAME_REVIEW' && n.resource_id === lead.id)).toBe(true);

    // Outro nome enquanto pendente: sem alerta repetido. Mesmo nome de novo: nada.
    await inbound(conv.id, 'Amor');
    await inbound(conv.id, 'Amor');
    expect(await reviewNotes(lead.id)).toHaveLength(3);
  });

  it('nome parecido com o da empresa não pede confirmação; Google vencida + nome comum também não', async () => {
    const similar = await openFor();
    await inbound(similar.conv.id, 'Padaria Fictícia - Pedidos');
    expect((await db.lead.findUniqueOrThrow({ where: { id: similar.lead.id } })).nameReviewRequired).toBe(false);

    const expired = await openFor();
    await db.company.update({ where: { id: expired.company.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await inbound(expired.conv.id, 'João Silva');
    expect((await db.lead.findUniqueOrThrow({ where: { id: expired.lead.id } })).nameReviewRequired).toBe(false);

    const different = await openFor();
    await inbound(different.conv.id, 'João Silva');
    expect((await db.lead.findUniqueOrThrow({ where: { id: different.lead.id } })).nameReviewRequired).toBe(true);
  });

  it('PATCH /leads/{id}/name: sanitiza, vira identidade, encerra revisão, audita sem o nome; RBAC e isolamento', async () => {
    const { lead, conv } = await openFor();
    await inbound(conv.id, 'Eu e amor');
    expect((await viewerA.patch(`/v1/leads/${lead.id}/name`, { name: 'X' })).status).toBe(403);
    expect((await salesB.patch(`/v1/leads/${lead.id}/name`, { name: 'X' })).status).toBe(404);
    expect((await salesA.patch(`/v1/leads/${lead.id}/name`, { name: '   ' })).status).toBe(422);
    expect((await salesA.patch(`/v1/leads/${lead.id}/name`, { name: 'x'.repeat(121) })).status).toBe(422);
    expect((await salesA.patch(`/v1/leads/${lead.id}/name`, { name: 'a', extra: 1 })).status).toBe(422);
    expect((await salesA.patch(`/v1/leads/${lead.id}/name`, { name: String.fromCharCode(0x200b) })).status).toBe(422);

    const RLO = String.fromCharCode(0x202e);
    const res = await salesA.patch(`/v1/leads/${lead.id}/name`, {
      name: ` Padaria${RLO} Confirmada${String.fromCharCode(10)} `,
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      display_name: 'Padaria Confirmada',
      identity_source: 'confirmed',
      confirmed_name: 'Padaria Confirmada',
      name_review_required: false,
    });
    const row = await db.lead.findUniqueOrThrow({ where: { id: lead.id } });
    expect(row).toMatchObject({ confirmedNameByUserId: A.users.sales.id, nameReviewRequired: false });
    const audit = await db.auditLog.findFirstOrThrow({ where: { action: 'lead.name_confirmed', targetId: lead.id } });
    expect(audit.payload).toEqual({ replaced_previous: false, review_cleared: true });
    expect(await db.domainEvent.count({ where: { eventType: 'lead.name_confirmed', aggregateId: lead.id } })).toBe(1);

    // Confirmado: nome novo do canal (mesmo suspeito) não reabre revisão; Google vencida não muda a identidade.
    await inbound(conv.id, 'Mãe');
    await db.company.update({ where: { id: row.companyId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await salesA.get(`/v1/leads/${lead.id}`)).body).toMatchObject({
      display_name: 'Padaria Confirmada',
      identity_source: 'confirmed',
      name_review_required: false,
      name_candidates: { whatsapp: 'Mãe', google: null },
    });
    const listed = (await salesA.get('/v1/leads?limit=100')).body.items.find((l: { id: string }) => l.id === lead.id);
    expect(listed).toMatchObject({ identity_source: 'confirmed', confirmed_name: 'Padaria Confirmada' });
  });

  it('dismiss-review limpa o aviso sem confirmar nome; viewer 403, outra org 404', async () => {
    const { lead, conv } = await openFor();
    await inbound(conv.id, '🙏🙏');
    expect((await viewerA.post(`/v1/leads/${lead.id}/name/dismiss-review`)).status).toBe(403);
    expect((await salesB.post(`/v1/leads/${lead.id}/name/dismiss-review`)).status).toBe(404);
    const res = await salesA.post(`/v1/leads/${lead.id}/name/dismiss-review`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      name_review_required: false,
      confirmed_name: null,
      identity_source: 'google_places',
    });
    expect(await db.auditLog.count({ where: { action: 'lead.name_review_dismissed', targetId: lead.id } })).toBe(1);
  });

  it('títulos de oportunidade/proposta: ausente → genérico, nunca o nome da Google', async () => {
    const { lead } = await seedLead(db, A.org.id, { status: 'REPLIED' });
    const opp = await salesA.post('/v1/opportunities', { lead_id: lead.id }, key());
    expect(opp.status).toBe(201);
    expect(opp.body.title).toBe('Oportunidade');
    const prop = await salesA.post(`/v1/opportunities/${opp.body.id}/proposals`, { amount: 100 });
    expect(prop.status).toBe(201);
    expect(prop.body.title).toBe('Proposta');
    expect((await salesA.post('/v1/opportunities', { lead_id: lead.id, title: '' }, key())).status).toBe(422);
  });
});
