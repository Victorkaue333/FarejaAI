/**
 * FR-LEAD-006 — importação de leads por CSV (T-LEAD-006). CSV de exemplo fictício em
 * docs/reports/fase-1.4/csv-import/exemplo.csv.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@fareja/database';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { LeadsService } from '../src/modules/leads/leads.service';
import { nameAddressKey } from '../src/modules/prospecting/prospecting.rules';
import { bootApp, fakeServer, flushRedis, healthyAi, key, login, seedLead, seedOrg, WEB_ORIGIN } from './helpers';

const EXAMPLE = readFileSync(join(__dirname, '../../docs/reports/fase-1.4/csv-import/exemplo.csv'));
// Colunas do exemplo: Nome;Telefone;Endereço;Bairro;Cidade;UF;Categoria;Site;Instagram;E-mail;CNPJ;Observação
const MAPPING = {
  name: 0,
  phone: 1,
  address: 2,
  district: 3,
  city: 4,
  state: 5,
  category: 6,
  website: 7,
  instagram: 8,
  email: 9,
  cnpj: 10,
  notes: 11,
};

let app: INestApplication;
let db: PrismaClient;
let server: any;
let ai: Awaited<ReturnType<typeof fakeServer>>;
type Client = Awaited<ReturnType<typeof login>>;

beforeAll(async () => {
  await flushRedis();
  ai = await fakeServer(healthyAi);
  ({ app, db, server } = await bootApp({ AI_ENGINE_URL: ai.url }));
});
afterAll(async () => {
  await app.close();
  await ai.close();
});

async function newOrg() {
  const o = await seedOrg(db, ['owner', 'sales', 'viewer']);
  return { ...o, sales: await login(server, o.users.sales.email), viewer: await login(server, o.users.viewer.email) };
}

function upload(
  c: Client,
  path: string,
  csv: Buffer | string,
  fields: Record<string, string> = {},
  idem: string | null = key(),
) {
  const t = c.agent.post(path).set('Origin', WEB_ORIGIN);
  if (idem) t.set('Idempotency-Key', idem);
  if (typeof csv === 'string') t.field('text', csv);
  else t.attach('file', csv, { filename: 'empresas.csv', contentType: 'text/csv' });
  for (const [k, v] of Object.entries(fields)) t.field(k, v);
  return t;
}
const importCsv = (c: Client, csv: Buffer | string, extra: Record<string, string> = {}, idem: string | null = key()) =>
  upload(c, '/v1/leads/imports', csv, { mapping: JSON.stringify(MAPPING), ...extra }, idem);

describe('POST /v1/leads/imports/preview', () => {
  it('colunas, amostra e mapeamento sugerido; nada é gravado', async () => {
    const o = await newOrg();
    const res = await upload(o.sales, '/v1/leads/imports/preview', EXAMPLE, {}, null);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ encoding: 'utf-8', delimiter: ';', has_header: true, total_rows: 8 });
    expect(res.body.columns[2]).toEqual({ index: 2, name: 'Endereço' });
    expect(res.body.sample_rows).toHaveLength(8);
    expect(res.body.suggested_mapping).toMatchObject({ ...MAPPING, place_id: null });
    expect(await db.company.count({ where: { organizationId: o.org.id } })).toBe(0);
    expect(await db.leadImport.count({ where: { organizationId: o.org.id } })).toBe(0);
  });

  it('Windows-1252 e texto colado', async () => {
    const o = await newOrg();
    const latin = Buffer.from('Nome;Endereço\nPadaria São João (fictícia);Rua A, 1\n', 'latin1');
    const res = await upload(o.sales, '/v1/leads/imports/preview', latin, {}, null);
    expect(res.body).toMatchObject({ encoding: 'windows-1252', columns: [{ name: 'Nome' }, { name: 'Endereço' }] });
    expect(res.body.sample_rows[0].cells[0]).toBe('Padaria São João (fictícia)');
    const pasted = await upload(o.sales, '/v1/leads/imports/preview', 'nome,telefone\nX,(11) 90000-0001', {}, null);
    expect(pasted.body).toMatchObject({ delimiter: ',', total_rows: 1, suggested_mapping: { name: 0, phone: 1 } });
  });

  it('acima de 2 MB → 413; vazio → 422', async () => {
    const o = await newOrg();
    const big = Buffer.alloc(2 * 1024 * 1024 + 10, 'a');
    expect((await upload(o.sales, '/v1/leads/imports/preview', big, {}, null)).status).toBe(413);
    const empty = await o.sales.agent.post('/v1/leads/imports/preview').set('Origin', WEB_ORIGIN).field('x', '1');
    expect(empty.status).toBe(422);
  });
});

describe('POST /v1/leads/imports', () => {
  it('cria empresa + lead NEW (fonte csv_import, lote), sem permissão de contato e sem retenção da Places', async () => {
    const o = await newOrg();
    const res = await importCsv(o.sales, EXAMPLE, { default_segment: 'sem site' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      replayed: false,
      total_rows: 8,
      counts: { created: 4, duplicates: 1, review: 0, suppressed: 0, invalid: 3 },
    });
    expect(res.body.rows).toEqual([
      { line: 5, outcome: 'duplicate', reason: 'DUPLICATE_IN_FILE', first_line: 2 },
      { line: 6, outcome: 'invalid', reason: 'NO_CONTACT_OR_LOCATION' },
      { line: 7, outcome: 'invalid', reason: 'NAME_MISSING' },
      { line: 8, outcome: 'invalid', reason: 'PHONE_INVALID' },
    ]);
    const leads = await db.lead.findMany({ where: { organizationId: o.org.id }, include: { company: true } });
    expect(leads).toHaveLength(4);
    for (const l of leads) {
      expect(l.status).toBe('NEW');
      expect(l.tags).toEqual(['sem site']);
      expect(l.confirmedName).toBe(l.company.displayName);
      expect(l.company.expiresAt).toBeNull();
      expect(l.company.detailsExpiresAt).toBeNull();
      expect(l.company.rulesVersion).toBe('score-v1');
    }
    const padaria = leads.find((l) => l.company.normalizedPhone === '+5511900000001')!;
    expect(padaria.company).toMatchObject({ websiteIsSocialOnly: true, hasWebsite: true, types: ['Padaria'] });
    const sources = await db.leadSource.findMany({ where: { organizationId: o.org.id } });
    expect(sources.map((s) => [s.source, s.leadImportId, s.expiresAt])).toEqual(
      Array(4).fill(['csv_import', res.body.import_id, null]),
    );
    expect(await db.contactPermission.count({ where: { organizationId: o.org.id } })).toBe(0);
    const note = await db.note.findFirstOrThrow({ where: { leadId: padaria.id } });
    expect(note.body).toContain('Prefere contato à tarde');
    // Auditoria só com contagens.
    const audit = await db.auditLog.findFirstOrThrow({
      where: { organizationId: o.org.id, action: 'leads.import.completed' },
    });
    expect(audit.payload).toEqual({ total_rows: 8, created: 4, duplicates: 1, review: 0, suppressed: 0, invalid: 3 });
    // Lote sem o arquivo: só impressão digital e relatório.
    const batch = await db.leadImport.findUniqueOrThrow({ where: { id: res.body.import_id } });
    expect(JSON.stringify(batch)).not.toContain('Padaria');
    // Contato continua exigindo CONTACT_ALLOWED + permissão.
    await o.sales.post(`/v1/leads/${padaria.id}/transitions`, { to: 'RESEARCHED' });
    await o.sales.post(`/v1/leads/${padaria.id}/transitions`, { to: 'QUALIFIED' });
    const allowed = await o.sales.post(`/v1/leads/${padaria.id}/transitions`, { to: 'CONTACT_ALLOWED' });
    expect(allowed.status).toBe(409);
    expect(allowed.body.code).toBe('LEAD_TRANSITION_PRECONDITION_FAILED');
  });

  it('idempotente: mesmo arquivo (outra chave) devolve o relatório; mesma chave com outro arquivo → 409', async () => {
    const o = await newOrg();
    const k = key();
    const first = await importCsv(o.sales, EXAMPLE, {}, k);
    const again = await importCsv(o.sales, EXAMPLE, {}, k);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.import_id).toBe(first.body.import_id);
    const resent = await importCsv(o.sales, EXAMPLE);
    expect(resent.body).toMatchObject({ import_id: first.body.import_id, replayed: true, counts: first.body.counts });
    expect(await db.lead.count({ where: { organizationId: o.org.id } })).toBe(4);
    const other = await importCsv(o.sales, Buffer.from('Nome;Telefone\nOutra (fictícia);(11) 90000-0077\n'), {}, k);
    expect(other.status).toBe(409);
    expect(other.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('deduplica com lead existente: place_id (alta) → duplicata; nome+endereço (baixa) → revisão; nada é fundido', async () => {
    const o = await newOrg();
    const { company, lead } = await seedLead(db, o.org.id);
    const suspect = await seedLead(db, o.org.id);
    await db.company.update({
      where: { id: suspect.company.id },
      data: { normalizedNameAddressKey: nameAddressKey('Bar Suspeito (fictício)', 'Rua E, 5') },
    });
    const csv = `nome;place_id;endereco\nPadaria (fictícia);${company.placeId};Rua X, 1\nBar Suspeito (fictício);;Rua E, 5\n`;
    const res = await upload(o.sales, '/v1/leads/imports', csv, {
      mapping: JSON.stringify({ name: 0, place_id: 1, address: 2 }),
    });
    expect(res.body.counts).toMatchObject({ created: 0, duplicates: 1, review: 1 });
    expect(res.body.rows).toEqual([
      { line: 2, outcome: 'duplicate', reason: 'ALREADY_LEAD', existing_lead_id: lead.id },
      { line: 3, outcome: 'review', reason: 'MATCH_NAME_ADDRESS', existing_lead_id: suspect.lead.id },
    ]);
    expect(await db.lead.count({ where: { organizationId: o.org.id } })).toBe(2);
  });

  it('telefone suprimido nunca vira lead (linha ignorada e contada)', async () => {
    const o = await newOrg();
    await db.contactSuppression.create({
      data: {
        organizationId: o.org.id,
        channel: 'WHATSAPP',
        normalizedContact: '+5511900000001',
        source: 'USER_ACTION',
        reason: 'opt-out',
      },
    });
    const res = await importCsv(o.sales, EXAMPLE);
    expect(res.body.counts).toMatchObject({ created: 3, suppressed: 1 });
    expect(res.body.rows).toContainEqual({ line: 2, outcome: 'suppressed', reason: 'SUPPRESSED_CONTACT' });
    expect(await db.company.count({ where: { organizationId: o.org.id, normalizedPhone: '+5511900000001' } })).toBe(0);
  });

  it('opt-out pelo CRM (supressão da empresa, sem número) bloqueia o mesmo telefone com outro endereço', async () => {
    const o = await newOrg();
    const { lead } = await seedLead(db, o.org.id, { phone: '+5511900000055' });
    expect((await o.sales.post(`/v1/leads/${lead.id}/transitions`, { to: 'OPTED_OUT', reason: 'pediu' })).status).toBe(
      200,
    );
    const csv = 'nome;telefone;endereco\nOutro Nome (fictício);(11) 90000-0055;Rua Diferente, 9\n';
    const res = await upload(o.sales, '/v1/leads/imports', csv, {
      mapping: JSON.stringify({ name: 0, phone: 1, address: 2 }),
    });
    expect(res.body.counts).toMatchObject({ created: 0, suppressed: 1 });
    expect(await db.lead.count({ where: { organizationId: o.org.id } })).toBe(1);
  });

  it('lote interrompido é retomado sem duplicar (linhas só com nome + telefone)', async () => {
    const o = await newOrg();
    const csv =
      'nome;telefone\nA (fictícia);(11) 90000-0061\nB (fictícia);(11) 90000-0062\nC (fictícia);(11) 90000-0063\n';
    const fields = { mapping: JSON.stringify({ name: 0, phone: 1 }) };
    const leads = app.get(LeadsService);
    const real = leads.createFromCompany.bind(leads);
    let calls = 0;
    const spy = vi.spyOn(leads, 'createFromCompany').mockImplementation((input, tx) => {
      if (++calls === 2) throw new Error('falha simulada');
      return real(input, tx);
    });
    try {
      expect((await upload(o.sales, '/v1/leads/imports', csv, fields)).status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    expect(await db.lead.count({ where: { organizationId: o.org.id } })).toBe(1);
    const retry = await upload(o.sales, '/v1/leads/imports', csv, fields);
    expect(retry.status).toBe(200);
    expect(retry.body).toMatchObject({ replayed: false, counts: { created: 3 } });
    expect(await db.lead.count({ where: { organizationId: o.org.id } })).toBe(3);
  });

  it('mapeamento sem nome → 422; viewer → 403', async () => {
    const o = await newOrg();
    const bad = await upload(o.sales, '/v1/leads/imports', EXAMPLE, { mapping: JSON.stringify({ phone: 1 }) });
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe('MAPPING_NAME_REQUIRED');
    expect((await importCsv(o.viewer, EXAMPLE)).status).toBe(403);
    expect((await upload(o.viewer, '/v1/leads/imports/preview', EXAMPLE, {}, null)).status).toBe(403);
    expect(await db.lead.count({ where: { organizationId: o.org.id } })).toBe(0);
  });

  it('isolamento entre organizações: mesmo arquivo em outra org cria os próprios leads', async () => {
    const a = await newOrg();
    const b = await newOrg();
    const ra = await importCsv(a.sales, EXAMPLE);
    const rb = await importCsv(b.sales, EXAMPLE);
    expect(rb.body.replayed).toBe(false);
    expect(rb.body.import_id).not.toBe(ra.body.import_id);
    expect(rb.body.counts.created).toBe(4);
    expect(await db.lead.count({ where: { organizationId: b.org.id } })).toBe(4);
    expect((await b.sales.get('/v1/leads')).body.items).toHaveLength(4);
  });
});
