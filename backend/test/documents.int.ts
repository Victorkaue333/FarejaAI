import { createHash } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@fareja/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Actor } from '../src/modules/auth/auth.decorators';
import { KnowledgeService } from '../src/modules/knowledge/knowledge.module';
import { CommercialCatalogService } from '../src/modules/settings/commercial-catalog.module';
import { seedComercial } from '../src/scripts/seed-comercial';
import { bootApp, fakeServer, flushRedis, healthyAi, key, login, seedLead, seedOrg, WEB_ORIGIN } from './helpers';

/** T-CRM-004/005/006 e T-ADMIN-004/005: marca, proposta em PDF, contrato com versões imutáveis, Documentos, seed. */
let app: INestApplication;
let db: PrismaClient;
let server: any;
let ai: Awaited<ReturnType<typeof fakeServer>>;
let A: Awaited<ReturnType<typeof seedOrg>>;
let B: Awaited<ReturnType<typeof seedOrg>>;

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const actorOf = (org: typeof A, role: 'owner' = 'owner'): Actor => ({
  userId: org.users[role].id,
  sessionId: 'test',
  organizationId: org.org.id,
  role,
});
const runSeed = (org: typeof A) =>
  seedComercial({ db, catalog: app.get(CommercialCatalogService), knowledge: app.get(KnowledgeService) }, actorOf(org));
/** supertest: corpo binário (PDF) como Buffer. */
const binary = (res: any, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

async function openOpportunity(org: typeof A, confirmedName: string | null = 'Oficina Exemplo (fictícia)') {
  const { lead } = await seedLead(db, org.org.id, { status: 'REPLIED' });
  if (confirmedName) await db.lead.update({ where: { id: lead.id }, data: { confirmedName } });
  const sales = await login(server, org.users.sales.email);
  const o = await sales.post('/v1/opportunities', { lead_id: lead.id }, key());
  expect(o.status).toBe(201);
  return { lead, opportunityId: o.body.id as string, sales };
}

const proposalBody = (opportunityId: string, over: Record<string, unknown> = {}) => ({
  opportunity_id: opportunityId,
  lines: [
    {
      service_id: 'site-profissional',
      description: 'Site Profissional (até 5 páginas)',
      includes: ['3 rodadas de revisão'],
      lead_time_text: '10 dias úteis',
      unit_price_cents: 149_700,
    },
    { service_id: 'manutencao-mensal', description: 'Manutenção mensal', unit_price_cents: 8_900 },
  ],
  payment: { method: 'PARCELADO', installments: 3 },
  ...over,
});

beforeAll(async () => {
  await flushRedis();
  ai = await fakeServer(healthyAi);
  ({ app, db, server } = await bootApp({ AI_ENGINE_URL: ai.url }));
  A = await seedOrg(db);
  B = await seedOrg(db);
});
afterAll(async () => {
  await app.close();
  await ai.close();
});

describe('seed:comercial', () => {
  it('grava catálogo e documentos; reexecutar não duplica; AI Engine fora → reindexa na próxima', async () => {
    ai.set(() => ({ status: 503, body: { code: 'DOWN' } }));
    const first = await runSeed(A);
    expect(first[0]).toMatch(/catálogo: gravado \(revisão 1\)/);
    expect(first.slice(1).every((l) => l.includes('FAILED'))).toBe(true);
    const docs = await db.knowledgeDocument.findMany({
      where: { organizationId: A.org.id },
      orderBy: { documentKey: 'asc' },
    });
    expect(docs.map((d) => [d.documentKey, d.version, d.kind, d.indexStatus])).toEqual([
      ['comercial-abordagem', 1, 'PLAYBOOK', 'FAILED'],
      ['comercial-pacotes', 1, 'SERVICE', 'FAILED'],
    ]);

    ai.set(healthyAi);
    const second = await runSeed(A);
    expect(second[0]).toBe('catálogo: inalterado (revisão 1)');
    expect(second.slice(1).every((l) => l.includes('reindexação → INDEXED'))).toBe(true);
    const third = await runSeed(A);
    expect(third.slice(1).every((l) => l.includes('inalterado') && l.includes('indexado'))).toBe(true);
    expect(await db.knowledgeDocument.count({ where: { organizationId: A.org.id } })).toBe(2);
    // coleções comerciais permitidas, nunca as reservadas
    const collections = ai.calls
      .filter((c) => c.path === '/v1/knowledge/index')
      .map((c) => c.body.documents[0].collection);
    expect(new Set(collections)).toEqual(new Set(['business_knowledge', 'niche_arguments']));
    expect(
      (await db.appSettings.findUniqueOrThrow({ where: { organizationId: A.org.id } })).serviceCatalog,
    ).toMatchObject({
      revision: 1,
      services: expect.arrayContaining([expect.objectContaining({ service_id: 'landing-page', price_text: 'R$ 897' })]),
    });
  });
});

describe('marca e dados de emissão', () => {
  it('owner/admin editam; sales/viewer 403; auditoria sem CNPJ', async () => {
    for (const role of ['sales', 'viewer'] as const) {
      const c = await login(server, A.users[role].email);
      expect((await c.put('/v1/settings/brand', { trade_name: 'X' })).status).toBe(403);
      expect((await c.get('/v1/settings/brand')).status).toBe(200);
    }
    const admin = await login(server, A.users.admin.email);
    const res = await admin.put('/v1/settings/brand', {
      legal_name: 'VK Software Ltda (fictícia)',
      trade_name: 'VK Software',
      tax_id: '12.345.678/0001-95',
      city: 'São José do Rio Preto',
      state: 'sp',
      email: 'contato@vk.exemplo',
      whatsapp: '(17) 99999-0000',
      website: 'https://vk.exemplo',
      pix_key: 'contato@vk.exemplo',
      primary_color: '#1f6f5c',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      tax_id: '12345678000195',
      state: 'SP',
      primary_color: '#1F6F5C',
      logo_data_url: null,
    });
    expect((await admin.put('/v1/settings/brand', { tax_id: '123' })).status).toBe(422);
    expect((await admin.put('/v1/settings/brand', { primary_color: 'red' })).status).toBe(422);
    const audit = await db.auditLog.findFirstOrThrow({ where: { organizationId: A.org.id, action: 'brand.updated' } });
    expect(JSON.stringify(audit.payload)).not.toContain('12345678000195');
  });

  it('logo: PNG/JPG por assinatura, até 1 MB; outro tipo 422; sales 403', async () => {
    const admin = await login(server, A.users.admin.email);
    const up = (buf: Buffer, name: string) =>
      admin.agent.post('/v1/settings/brand/logo').set('Origin', WEB_ORIGIN).attach('file', buf, name);
    const ok = await up(PNG, 'logo.png');
    expect(ok.status).toBe(200);
    expect(ok.body.logo_data_url).toMatch(/^data:image\/png;base64,/);
    expect((await up(Buffer.from('<svg onload="alert(1)"/>'), 'logo.svg')).body.code).toBe('LOGO_TYPE_INVALID');
    expect((await up(Buffer.concat([PNG.subarray(0, 8), Buffer.from('lixo')]), 'x.png')).body.code).toBe(
      'LOGO_INVALID',
    );
    expect((await up(Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]), 'big.png')).status).toBe(413);
    const sales = await login(server, A.users.sales.email);
    expect(
      (await sales.agent.post('/v1/settings/brand/logo').set('Origin', WEB_ORIGIN).attach('file', PNG, 'l.png')).status,
    ).toBe(403);
  });
});

describe('proposta montada do catálogo (PDF)', () => {
  it('opções do catálogo trazem preço lido e o "inclui" de pacotes.md', async () => {
    const viewer = await login(server, A.users.viewer.email);
    const res = await viewer.get('/v1/proposals/catalog-options');
    expect(res.status).toBe(200);
    const lp = res.body.services.find((s: any) => s.service_id === 'landing-page');
    expect(lp).toMatchObject({ unit_price_cents: 89_700, recurring: false });
    expect(lp.includes.length).toBeGreaterThan(3);
    expect(res.body.services.find((s: any) => s.service_id === 'manutencao-mensal')).toMatchObject({ recurring: true });
  });

  it('gera número sequencial, move oportunidade/lead para PROPOSAL e entrega PDF', async () => {
    const { lead, opportunityId, sales } = await openOpportunity(A);
    const res = await sales.post('/v1/proposals', proposalBody(opportunityId), key());
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ number: `PROP-${new Date().getFullYear()}-0001`, status: 'DRAFT', amount: 1497 });
    expect(res.body.details).toMatchObject({
      total_cents: 149_700,
      monthly_cents: 8_900,
      payment_label: '3x de R$ 499,00',
    });
    expect(res.body.whatsapp_message).toContain('segue em anexo');
    expect(res.body.whatsapp_message).toContain('Oficina Exemplo (fictícia)');
    expect((await db.opportunity.findUniqueOrThrow({ where: { id: opportunityId } })).stage).toBe('PROPOSAL');
    expect((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).status).toBe('PROPOSAL');

    const pdf = await sales.agent.get(`/v1/proposals/${res.body.id}/pdf`).buffer(true).parse(binary);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['content-disposition']).toContain('PROP-');
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('preço fora do catálogo, desconto sem política, serviço desconhecido e cliente sem nome → 422; viewer 403', async () => {
    const { opportunityId, sales } = await openOpportunity(A);
    const line = (o: object) => ({
      lines: [{ service_id: 'landing-page', description: 'Landing Page', unit_price_cents: 89_700, ...o }],
    });
    expect(
      (await sales.post('/v1/proposals', proposalBody(opportunityId, line({ unit_price_cents: 50_000 })), key())).body
        .code,
    ).toBe('PRICE_NOT_IN_CATALOG');
    expect(
      (await sales.post('/v1/proposals', proposalBody(opportunityId, line({ service_id: 'nao-existe' })), key())).body
        .code,
    ).toBe('CATALOG_SERVICE_UNKNOWN');
    expect(
      (await sales.post('/v1/proposals', proposalBody(opportunityId, { discount_percent: 5 }), key())).body.code,
    ).toBe('DISCOUNT_NOT_ALLOWED');
    // item livre: valor digitado por humano
    expect(
      (
        await sales.post(
          '/v1/proposals',
          proposalBody(opportunityId, line({ service_id: null, unit_price_cents: 12_345 })),
        )
      ).status,
    ).toBe(201);
    const noName = await openOpportunity(A, null);
    expect((await noName.sales.post('/v1/proposals', proposalBody(noName.opportunityId), key())).body.code).toBe(
      'CLIENT_NAME_REQUIRED',
    );
    expect(
      (
        await noName.sales.post(
          '/v1/proposals',
          proposalBody(noName.opportunityId, { client: { name: 'Cliente Digitado' } }),
        )
      ).status,
    ).toBe(201);
    const viewer = await login(server, A.users.viewer.email);
    expect((await viewer.post('/v1/proposals', proposalBody(opportunityId), key())).status).toBe(403);
  });

  it('numeração concorrente: números únicos e consecutivos', async () => {
    const { opportunityId, sales } = await openOpportunity(A);
    const before = await db.proposal.count({ where: { organizationId: A.org.id, number: { not: null } } });
    const results = await Promise.all(
      Array.from({ length: 6 }, () => sales.post('/v1/proposals', proposalBody(opportunityId), key())),
    );
    expect(results.map((r) => r.status)).toEqual(Array(6).fill(201));
    const seqs = results.map((r) => Number(String(r.body.number).split('-')[2])).sort((a, b) => a - b);
    expect(seqs).toEqual(Array.from({ length: 6 }, (_, i) => before + 1 + i));
  });

  it('isolamento entre organizações', async () => {
    const { opportunityId, sales } = await openOpportunity(A);
    const p = await sales.post('/v1/proposals', proposalBody(opportunityId), key());
    const other = await login(server, B.users.owner.email);
    expect((await other.get(`/v1/proposals/${p.body.id}`)).status).toBe(404);
    expect((await other.get(`/v1/proposals/${p.body.id}/pdf`)).status).toBe(404);
    expect((await other.post('/v1/proposals', proposalBody(opportunityId), key())).status).toBe(404);
    expect((await other.get('/v1/documents')).body.items.find((i: any) => i.id === p.body.id)).toBeUndefined();
    // numeração própria por organização
    await runSeed(B);
    const b = await openOpportunity(B);
    expect((await b.sales.post('/v1/proposals', proposalBody(b.opportunityId), key())).body.number).toMatch(/-0001$/);
  });
});

describe('a proposta move o card no CRM (pedido do dono, 2026-11-20)', () => {
  it('recusada → oportunidade LOST (PROPOSAL_REJECTED) e lead LOST; repetir não move de novo', async () => {
    await runSeed(A);
    const { lead, opportunityId, sales } = await openOpportunity(A);
    const p = (await sales.post('/v1/proposals', proposalBody(opportunityId), key())).body;
    await sales.patch(`/v1/proposals/${p.id}/status`, { to: 'SENT' });
    expect((await sales.patch(`/v1/proposals/${p.id}/status`, { to: 'REJECTED' })).body.status).toBe('REJECTED');
    expect(await db.opportunity.findUniqueOrThrow({ where: { id: opportunityId } })).toMatchObject({ stage: 'LOST' });
    expect(await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).toMatchObject({
      status: 'LOST',
      lostReason: 'PROPOSAL_REJECTED',
    });
    expect((await sales.patch(`/v1/proposals/${p.id}/status`, { to: 'REJECTED' })).body.code).toBe(
      'PROPOSAL_STATUS_INVALID',
    );
    expect(await db.auditLog.count({ where: { targetId: opportunityId, action: 'opportunity.stage_changed' } })).toBe(
      2,
    ); // INTERESTED → PROPOSAL (proposta montada) e PROPOSAL → LOST
  });

  it('aceita → NEGOTIATION (lead segue em PROPOSAL); com outra proposta viva, recusar não perde a oportunidade', async () => {
    const acc = await openOpportunity(A);
    const p = (await acc.sales.post('/v1/proposals', proposalBody(acc.opportunityId), key())).body;
    await acc.sales.patch(`/v1/proposals/${p.id}/status`, { to: 'SENT' });
    await acc.sales.patch(`/v1/proposals/${p.id}/status`, { to: 'ACCEPTED' });
    expect((await db.opportunity.findUniqueOrThrow({ where: { id: acc.opportunityId } })).stage).toBe('NEGOTIATION');
    expect((await db.lead.findUniqueOrThrow({ where: { id: acc.lead.id } })).status).toBe('PROPOSAL');

    const two = await openOpportunity(A);
    const p1 = (await two.sales.post('/v1/proposals', proposalBody(two.opportunityId), key())).body;
    await two.sales.post('/v1/proposals', proposalBody(two.opportunityId), key());
    await two.sales.patch(`/v1/proposals/${p1.id}/status`, { to: 'SENT' });
    await two.sales.patch(`/v1/proposals/${p1.id}/status`, { to: 'REJECTED' });
    expect((await db.opportunity.findUniqueOrThrow({ where: { id: two.opportunityId } })).stage).toBe('PROPOSAL');
  });

  it('validade conta do envio; proposta vencida não pode ser aceita', async () => {
    const { opportunityId, sales } = await openOpportunity(A);
    const p = (await sales.post('/v1/proposals', proposalBody(opportunityId, { valid_days: 7 }), key())).body;
    // Rascunho parado 30 dias: ao enviar, a validade recomeça (7 dias a partir de agora).
    await db.proposal.update({ where: { id: p.id }, data: { validUntil: new Date(Date.now() - 23 * 86_400_000) } });
    expect((await sales.patch(`/v1/proposals/${p.id}/status`, { to: 'SENT' })).status).toBe(200);
    const sent = await db.proposal.findUniqueOrThrow({ where: { id: p.id } });
    expect(sent.validUntil!.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    await db.proposal.update({ where: { id: p.id }, data: { validUntil: new Date(Date.now() - 1000) } });
    expect((await sales.patch(`/v1/proposals/${p.id}/status`, { to: 'ACCEPTED' })).body.code).toBe('PROPOSAL_EXPIRED');
  });
});

describe('contrato: proposta aceita → emitido (imutável) → assinado → cancelado', () => {
  it('fluxo completo com versões, hash e auditoria', async () => {
    const { lead, opportunityId, sales } = await openOpportunity(A);
    const p = (await sales.post('/v1/proposals', proposalBody(opportunityId), key())).body;
    expect((await sales.post(`/v1/proposals/${p.id}/contracts`)).body.code).toBe('PROPOSAL_NOT_ACCEPTED');
    expect((await sales.patch(`/v1/proposals/${p.id}/status`, { to: 'ACCEPTED' })).body.code).toBe(
      'PROPOSAL_STATUS_INVALID',
    );
    expect((await sales.patch(`/v1/proposals/${p.id}/status`, { to: 'SENT' })).body).toMatchObject({ status: 'SENT' });
    expect((await sales.patch(`/v1/proposals/${p.id}/status`, { to: 'ACCEPTED' })).body.status).toBe('ACCEPTED');

    const draft = await sales.post(`/v1/proposals/${p.id}/contracts`);
    expect(draft.status).toBe(201);
    expect(draft.body).toMatchObject({ status: 'DRAFT', current_version: 0, versions: [] });
    expect(draft.body.number).toMatch(/^CONT-\d{4}-\d{4}$/);
    expect(draft.body.fields).toMatchObject({
      contractor: { name: 'VK Software Ltda (fictícia)', tax_id: '12345678000195' },
      client: { name: 'Oficina Exemplo (fictícia)' },
      revisions: 3,
      forum_city: 'São José do Rio Preto',
      forum_state: 'SP',
      total_cents: 149_700,
      maintenance_text: expect.stringContaining('por mês'),
    });
    expect((await sales.post(`/v1/proposals/${p.id}/contracts`)).body.code).toBe('CONTRACT_EXISTS');
    const id = draft.body.id;

    // prévia do rascunho
    const preview = await sales.agent.get(`/v1/contracts/${id}/pdf`).buffer(true).parse(binary);
    expect(preview.headers['content-disposition']).toContain('rascunho');

    // campos editáveis; emissão exige Idempotency-Key e campos completos
    // Concorrência otimista: quem salvou com base numa versão velha recebe 409 e nada muda.
    const seen = draft.body.updated_at as string;
    expect((await sales.patch(`/v1/contracts/${id}`, { revisions: 2, expected_updated_at: seen })).status).toBe(200);
    expect((await sales.patch(`/v1/contracts/${id}`, { revisions: 4, expected_updated_at: seen })).body.code).toBe(
      'STALE_WRITE',
    );
    expect((await sales.patch(`/v1/contracts/${id}`, { revisions: 3 })).status).toBe(200);
    expect((await sales.patch(`/v1/contracts/${id}`, { forum_city: '' })).status).toBe(200);
    expect((await sales.post(`/v1/contracts/${id}/issue`)).body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect((await sales.post(`/v1/contracts/${id}/issue`, {}, key())).body.code).toBe('CONTRACT_INCOMPLETE');
    expect(
      (await sales.patch(`/v1/contracts/${id}`, { forum_city: 'Mirassol', client: { tax_id: '12345678909' } })).body
        .fields,
    ).toMatchObject({
      forum_city: 'Mirassol',
      client: { name: 'Oficina Exemplo (fictícia)', tax_id: '12345678909' },
    });
    const issued = await sales.post(`/v1/contracts/${id}/issue`, {}, key());
    expect(issued.status).toBe(200);
    expect(issued.body).toMatchObject({ status: 'ISSUED', current_version: 1 });
    const v1 = issued.body.versions[0];
    expect(v1).toMatchObject({ version: 1, issued_by_user_id: A.users.sales.id });
    const pdf1 = (await sales.agent.get(`/v1/contracts/${id}/pdf`).buffer(true).parse(binary)).body as Buffer;
    expect(sha(pdf1)).toBe(v1.pdf_sha256);
    expect((await sales.post(`/v1/contracts/${id}/issue`, {}, key())).body.code).toBe('CONTRACT_STATUS_INVALID');

    // imutável no banco: versão não muda nem some; contrato emitido não é apagado
    await expect(
      db.contractVersion.updateMany({ where: { contractId: id }, data: { pdfSha256: 'f'.repeat(64) } }),
    ).rejects.toThrow();
    await expect(db.contractVersion.deleteMany({ where: { contractId: id } })).rejects.toThrow();
    await expect(db.contract.delete({ where: { id } })).rejects.toThrow();

    // alteração depois de emitido → rascunho → nova versão; a v1 continua igual
    expect((await sales.patch(`/v1/contracts/${id}`, { revisions: 4 })).body.status).toBe('DRAFT');
    const v2 = (await sales.post(`/v1/contracts/${id}/issue`, {}, key())).body;
    expect(v2).toMatchObject({ status: 'ISSUED', current_version: 2 });
    expect(v2.versions.map((v: any) => v.version)).toEqual([1, 2]);
    const again1 = (await sales.agent.get(`/v1/contracts/${id}/pdf?version=1`).buffer(true).parse(binary))
      .body as Buffer;
    expect(sha(again1)).toBe(v1.pdf_sha256);

    // assinado: só PDF; depois disso não edita
    const signUp = (buf: Buffer) =>
      sales.agent.post(`/v1/contracts/${id}/sign`).set('Origin', WEB_ORIGIN).attach('file', buf, 'assinado.pdf');
    expect((await signUp(Buffer.from('não é pdf'))).body.code).toBe('SIGNED_PDF_INVALID');
    const signedPdf = Buffer.from('%PDF-1.4\n% assinado (fictício)\n');
    const signed = await signUp(signedPdf);
    expect(signed.body).toMatchObject({ status: 'SIGNED', signed_pdf_sha256: sha(signedPdf) });
    expect(
      ((await sales.agent.get(`/v1/contracts/${id}/signed-pdf`).buffer(true).parse(binary)).body as Buffer).equals(
        signedPdf,
      ),
    ).toBe(true);
    expect((await sales.patch(`/v1/contracts/${id}`, { revisions: 1 })).body.code).toBe('CONTRACT_LOCKED');

    // Documentos: por cliente e por status
    const docs = await sales.get(`/v1/documents?lead_id=${lead.id}`);
    expect(docs.body.truncated).toBe(false);
    expect(docs.body.items.map((i: any) => [i.kind, i.status])).toEqual(
      expect.arrayContaining([
        ['contract', 'SIGNED'],
        ['proposal', 'ACCEPTED'],
      ]),
    );
    expect(
      (await sales.get('/v1/documents?kind=contract&status=SIGNED')).body.items.every(
        (i: any) => i.kind === 'contract' && i.status === 'SIGNED',
      ),
    ).toBe(true);
    // lista nunca carrega os PDFs
    expect(docs.body.items.every((i: any) => !('pdf' in i) && !('signed_pdf' in i))).toBe(true);

    // cancelar nunca apaga
    expect((await sales.post(`/v1/contracts/${id}/cancel`, { reason: 'cliente desistiu' })).body.status).toBe(
      'CANCELLED',
    );
    expect(await db.contractVersion.count({ where: { contractId: id } })).toBe(2);
    expect((await sales.post(`/v1/contracts/${id}/cancel`, { reason: 'de novo' })).body.code).toBe(
      'CONTRACT_STATUS_INVALID',
    );

    const actions = (
      await db.auditLog.findMany({ where: { organizationId: A.org.id, targetId: id }, orderBy: { createdAt: 'asc' } })
    ).map((a) => a.action);
    expect(actions).toEqual([
      'contract.created',
      'contract.updated',
      'contract.updated',
      'contract.issued',
      'contract.updated',
      'contract.issued',
      'contract.signed',
      'contract.cancelled',
    ]);
    const issuedAudit = await db.auditLog.findFirstOrThrow({ where: { targetId: id, action: 'contract.issued' } });
    expect(issuedAudit.payload).toMatchObject({ version: 1, pdf_sha256: v1.pdf_sha256 });
    expect(JSON.stringify(issuedAudit.payload)).not.toContain('Oficina');
  });

  it('rascunho nunca emitido pode ser cancelado e a proposta ganha outro contrato', async () => {
    const { opportunityId, sales } = await openOpportunity(A);
    const p = (await sales.post('/v1/proposals', proposalBody(opportunityId), key())).body;
    await sales.patch(`/v1/proposals/${p.id}/status`, { to: 'SENT' });
    await sales.patch(`/v1/proposals/${p.id}/status`, { to: 'ACCEPTED' });
    const first = (await sales.post(`/v1/proposals/${p.id}/contracts`)).body;
    const cancelled = await sales.post(`/v1/contracts/${first.id}/cancel`, { reason: 'rascunho errado' });
    expect(cancelled.body).toMatchObject({ status: 'CANCELLED', current_version: 0 });
    const second = await sales.post(`/v1/proposals/${p.id}/contracts`);
    expect(second.status).toBe(201);
    expect(second.body.number).not.toBe(first.number);
  });

  it('RBAC e isolamento de contratos', async () => {
    const { opportunityId, sales } = await openOpportunity(A);
    const p = (await sales.post('/v1/proposals', proposalBody(opportunityId), key())).body;
    await sales.patch(`/v1/proposals/${p.id}/status`, { to: 'SENT' });
    await sales.patch(`/v1/proposals/${p.id}/status`, { to: 'ACCEPTED' });
    const viewer = await login(server, A.users.viewer.email);
    expect((await viewer.post(`/v1/proposals/${p.id}/contracts`)).status).toBe(403);
    const c = (await sales.post(`/v1/proposals/${p.id}/contracts`)).body;
    expect((await viewer.get(`/v1/contracts/${c.id}`)).status).toBe(200);
    expect((await viewer.post(`/v1/contracts/${c.id}/issue`, {}, key())).status).toBe(403);
    expect((await viewer.post(`/v1/contracts/${c.id}/cancel`, { reason: 'teste' })).status).toBe(403);
    const other = await login(server, B.users.owner.email);
    expect((await other.get(`/v1/contracts/${c.id}`)).status).toBe(404);
    expect((await other.patch(`/v1/contracts/${c.id}`, { revisions: 1 })).status).toBe(404);
    expect((await other.post(`/v1/contracts/${c.id}/issue`, {}, key())).status).toBe(404);
    expect((await other.get(`/v1/contracts/${c.id}/pdf`)).status).toBe(404);
  });
});
