/**
 * Restrições do banco (FR-LEAD-001/005, FR-COMP-002, FR-MSG-002/003, FR-LEAD-004, FR-ACCESS-002).
 * Cada teste usa organização nova e não limpa nada: várias tabelas bloqueiam DELETE por design.
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { createPrismaClient, type PrismaClient } from '../src/index';

let db: PrismaClient;

beforeAll(() => {
  db = createPrismaClient(inject('databaseUrl'));
});
afterAll(async () => {
  await db.$disconnect();
});

const UNIQUE = /Unique constraint failed|unique constraint/i;

async function newOrg() {
  return db.organization.create({ data: { name: `Org ${randomUUID()}` } });
}
async function newUser() {
  return db.user.create({ data: { email: `u-${randomUUID()}@exemplo.test`, displayName: 'Teste' } });
}
async function newCompany(organizationId: string, extra: Record<string, unknown> = {}) {
  return db.company.create({ data: { organizationId, placeId: `p-${randomUUID()}`, ...extra } });
}
async function newLead(organizationId: string) {
  const company = await newCompany(organizationId);
  return db.lead.create({ data: { organizationId, companyId: company.id } });
}
async function newConversation(organizationId: string) {
  const lead = await newLead(organizationId);
  return db.conversation.create({ data: { organizationId, leadId: lead.id, channel: 'SIMULATED', isSimulated: true } });
}

describe('companies: deduplicação global por organização', () => {
  it('place_id é único dentro da organização', async () => {
    const org = await newOrg();
    await newCompany(org.id, { placeId: 'dup-place' });
    await expect(newCompany(org.id, { placeId: 'dup-place' })).rejects.toThrow(UNIQUE);
  });

  it('o mesmo place_id é permitido em organizações diferentes', async () => {
    const [a, b] = [await newOrg(), await newOrg()];
    await newCompany(a.id, { placeId: 'shared-place' });
    await expect(newCompany(b.id, { placeId: 'shared-place' })).resolves.toMatchObject({ organizationId: b.id });
  });

  it('cnpj é único dentro da organização e livre entre organizações', async () => {
    const [a, b] = [await newOrg(), await newOrg()];
    await newCompany(a.id, { cnpj: '00000000000191' });
    await expect(newCompany(a.id, { cnpj: '00000000000191' })).rejects.toThrow(UNIQUE);
    await expect(newCompany(b.id, { cnpj: '00000000000191' })).resolves.toBeTruthy();
  });

  it('várias empresas sem place_id/cnpj convivem (NULL não colide)', async () => {
    const org = await newOrg();
    await newCompany(org.id, { placeId: null });
    await expect(newCompany(org.id, { placeId: null })).resolves.toBeTruthy();
  });

  it('sinais de baixa confiança (domínio, telefone, nome+endereço) não são únicos', async () => {
    const org = await newOrg();
    const weak = { normalizedDomain: 'exemplo.test', normalizedPhone: '+5500900000009', normalizedNameAddressKey: 'padaria|rua x' };
    await newCompany(org.id, weak);
    await expect(newCompany(org.id, weak)).resolves.toBeTruthy();
  });

  it('telefone fora de E.164 é rejeitado', async () => {
    const org = await newOrg();
    await expect(newCompany(org.id, { normalizedPhone: '(11) 9999-0000' })).rejects.toThrow(/companies_phone_e164_check/);
  });
});

describe('leads', () => {
  it('um lead por empresa', async () => {
    const org = await newOrg();
    const company = await newCompany(org.id);
    await db.lead.create({ data: { organizationId: org.id, companyId: company.id } });
    await expect(db.lead.create({ data: { organizationId: org.id, companyId: company.id } })).rejects.toThrow(UNIQUE);
  });

  it('lead não pode apontar para empresa de outra organização (FK composta)', async () => {
    const [a, b] = [await newOrg(), await newOrg()];
    const companyOfA = await newCompany(a.id);
    await expect(db.lead.create({ data: { organizationId: b.id, companyId: companyOfA.id } })).rejects.toThrow(/Foreign key constraint/i);
  });

  it('LOST exige lost_reason', async () => {
    const lead = await newLead((await newOrg()).id);
    await expect(db.lead.update({ where: { id: lead.id }, data: { status: 'LOST' } })).rejects.toThrow(/leads_lost_reason_check/);
    await expect(db.lead.update({ where: { id: lead.id }, data: { status: 'LOST', lostReason: 'PROPOSAL_REJECTED' } })).resolves.toMatchObject({ status: 'LOST' });
  });
});

describe('search_run_results', () => {
  it('uma linha por execução × empresa', async () => {
    const org = await newOrg();
    const run = await db.searchRun.create({
      data: { organizationId: org.id, segment: 'padaria', city: 'X', radiusM: 1000, maxCalls: 1, callsPlanned: 1, sku: 'S', fieldMask: ['places.id'], estimateExpiresAt: new Date() },
    });
    const company = await newCompany(org.id);
    const row = { organizationId: org.id, searchRunId: run.id, companyId: company.id, isNew: true, matchMethod: 'NONE', matchConfidence: 'NONE' } as const;
    await db.searchRunResult.create({ data: row });
    await expect(db.searchRunResult.create({ data: row })).rejects.toThrow(UNIQUE);
  });
});

describe('contact_suppressions: opt-out permanente', () => {
  async function suppress(organizationId: string, normalizedContact = '+5500900000777') {
    return db.contactSuppression.create({ data: { organizationId, channel: 'WHATSAPP', normalizedContact, source: 'CONTACT_REQUEST' } });
  }

  it('DELETE é bloqueado pelo trigger', async () => {
    const s = await suppress((await newOrg()).id);
    await expect(db.contactSuppression.delete({ where: { id: s.id } })).rejects.toThrow(/append-only: DELETE/);
    await expect(db.$executeRawUnsafe(`DELETE FROM core.contact_suppressions WHERE id = '${s.id}'`)).rejects.toThrow(/append-only/);
    await expect(db.contactSuppression.findUnique({ where: { id: s.id } })).resolves.toBeTruthy();
  });

  it('TRUNCATE é bloqueado', async () => {
    await expect(db.$executeRawUnsafe('TRUNCATE core.contact_suppressions')).rejects.toThrow(/append-only: TRUNCATE/);
  });

  it('supressão ativa duplicada é rejeitada; outra organização é independente', async () => {
    const [a, b] = [await newOrg(), await newOrg()];
    await suppress(a.id);
    await expect(suppress(a.id)).rejects.toThrow(UNIQUE);
    await expect(suppress(b.id)).resolves.toBeTruthy();
  });

  it('só a revogação altera a linha; revogada fica imutável; nova supressão depois é permitida', async () => {
    const org = await newOrg();
    const s = await suppress(org.id);
    await expect(db.contactSuppression.update({ where: { id: s.id }, data: { normalizedContact: '+5500900000778' } })).rejects.toThrow(/UPDATE só é permitido para revogar/);
    await expect(db.contactSuppression.update({ where: { id: s.id }, data: { revokedAt: new Date(), revokeReason: 'registro indevido' } })).resolves.toBeTruthy();
    await expect(db.contactSuppression.update({ where: { id: s.id }, data: { revokedAt: null, revokeReason: null } })).rejects.toThrow(/já revogada/);
    await expect(suppress(org.id)).resolves.toBeTruthy();
  });

  it('exige contato (canal + identificador) ou empresa', async () => {
    const org = await newOrg();
    await expect(db.contactSuppression.create({ data: { organizationId: org.id, source: 'USER_ACTION' } })).rejects.toThrow(/contact_suppressions_target_check/);
    const company = await newCompany(org.id);
    await db.contactSuppression.create({ data: { organizationId: org.id, companyId: company.id, source: 'USER_ACTION' } });
    await expect(db.contactSuppression.create({ data: { organizationId: org.id, companyId: company.id, source: 'USER_ACTION' } })).rejects.toThrow(UNIQUE);
  });
});

describe('messages: ingestão idempotente', () => {
  it('external_message_id é único por organização + canal', async () => {
    const org = await newOrg();
    const conv = await newConversation(org.id);
    const msg = { organizationId: org.id, conversationId: conv.id, channel: 'SIMULATED', direction: 'INBOUND', authorKind: 'CONTACT', body: 'oi', status: 'RECEIVED', externalMessageId: 'ext-1' } as const;
    await db.message.create({ data: msg });
    await expect(db.message.create({ data: msg })).rejects.toThrow(UNIQUE);
    await expect(db.message.create({ data: { ...msg, channel: 'WHATSAPP' } })).resolves.toBeTruthy();
    await expect(db.message.create({ data: { ...msg, externalMessageId: null } })).resolves.toBeTruthy();
    await expect(db.message.create({ data: { ...msg, externalMessageId: null } })).resolves.toBeTruthy();

    const other = await newOrg();
    const conv2 = await newConversation(other.id);
    await expect(db.message.create({ data: { ...msg, organizationId: other.id, conversationId: conv2.id } })).resolves.toBeTruthy();
  });

  it('createMany com skipDuplicates absorve reentrega', async () => {
    const org = await newOrg();
    const conv = await newConversation(org.id);
    const msg = { organizationId: org.id, conversationId: conv.id, channel: 'SIMULATED', direction: 'INBOUND', authorKind: 'CONTACT', body: 'oi', status: 'RECEIVED', externalMessageId: 'ext-dup' } as const;
    expect((await db.message.createMany({ data: [msg], skipDuplicates: true })).count).toBe(1);
    expect((await db.message.createMany({ data: [msg], skipDuplicates: true })).count).toBe(0);
  });
});

describe('conversations.contact_name (ADR-04: contato da conversa)', () => {
  it('aceita nulo e até 120 caracteres; recusa vazio e acima de 120', async () => {
    const org = await newOrg();
    const conv = await newConversation(org.id);
    expect(conv.contactName).toBeNull();
    await expect(db.conversation.update({ where: { id: conv.id }, data: { contactName: 'x'.repeat(120) } })).resolves.toBeTruthy();
    await expect(db.conversation.update({ where: { id: conv.id }, data: { contactName: 'x'.repeat(121) } })).rejects.toThrow(/conversations_contact_name_check/);
    await expect(db.conversation.update({ where: { id: conv.id }, data: { contactName: '' } })).rejects.toThrow(/conversations_contact_name_check/);
  });
});

describe('ADR-04 complemento 2: origem do número e nome confirmado', () => {
  it('conversa nasce sem origem; aceita GOOGLE_PLACES e CHANNEL', async () => {
    const org = await newOrg();
    const conv = await newConversation(org.id);
    expect(conv.contactAddressSource).toBeNull();
    const up = await db.conversation.update({ where: { id: conv.id }, data: { contactAddress: '+5511999990000', contactAddressSource: 'GOOGLE_PLACES' } });
    expect(up.contactAddressSource).toBe('GOOGLE_PLACES');
  });

  it('lead: name_review_required falso por padrão; confirmed_name entre 1 e 120', async () => {
    const org = await newOrg();
    const lead = await newLead(org.id);
    expect(lead).toMatchObject({ confirmedName: null, nameReviewRequired: false });
    await expect(db.lead.update({ where: { id: lead.id }, data: { confirmedName: 'x'.repeat(120) } })).resolves.toBeTruthy();
    await expect(db.lead.update({ where: { id: lead.id }, data: { confirmedName: 'x'.repeat(121) } })).rejects.toThrow(/leads_confirmed_name_check/);
    await expect(db.lead.update({ where: { id: lead.id }, data: { confirmedName: '' } })).rejects.toThrow(/leads_confirmed_name_check/);
  });

  it('notificação NAME_REVIEW aceita pelo enum', async () => {
    const org = await newOrg();
    const user = await newUser();
    const n = await db.notification.create({ data: { organizationId: org.id, userId: user.id, type: 'NAME_REVIEW', payload: {} } });
    expect(n.type).toBe('NAME_REVIEW');
  });
});

describe('tabelas append-only', () => {
  it('stage_history não aceita UPDATE nem DELETE', async () => {
    const org = await newOrg();
    const lead = await newLead(org.id);
    const h = await db.stageHistory.create({ data: { organizationId: org.id, leadId: lead.id, kind: 'LEAD_STATUS', fromValue: 'NEW', toValue: 'RESEARCHED' } });
    await expect(db.stageHistory.update({ where: { id: h.id }, data: { toValue: 'WON' } })).rejects.toThrow(/append-only: UPDATE/);
    await expect(db.stageHistory.delete({ where: { id: h.id } })).rejects.toThrow(/append-only: DELETE/);
  });

  it('audit_log não aceita UPDATE', async () => {
    const a = await db.auditLog.create({ data: { action: 'test', targetType: 'none' } });
    await expect(db.auditLog.update({ where: { id: a.id }, data: { action: 'x' } })).rejects.toThrow(/append-only/);
  });
});

describe('outras invariantes', () => {
  it('no máximo um owner por organização', async () => {
    const org = await newOrg();
    const [u1, u2] = [await newUser(), await newUser()];
    await db.membership.create({ data: { organizationId: org.id, userId: u1.id, role: 'owner' } });
    await expect(db.membership.create({ data: { organizationId: org.id, userId: u2.id, role: 'owner' } })).rejects.toThrow(UNIQUE);
    await expect(db.membership.create({ data: { organizationId: org.id, userId: u2.id, role: 'admin' } })).resolves.toBeTruthy();
  });

  it('e-mail precisa estar em minúsculas', async () => {
    await expect(db.user.create({ data: { email: `Maiuscula-${randomUUID()}@Exemplo.test`, displayName: 'x' } })).rejects.toThrow(/users_email_lowercase_check/);
  });

  it('no máximo um handoff aberto por conversa', async () => {
    const org = await newOrg();
    const conv = await newConversation(org.id);
    const h = { organizationId: org.id, conversationId: conv.id, leadId: conv.leadId, reason: 'MANUAL', triggeredByKind: 'SYSTEM', summary: 's' } as const;
    const first = await db.handoff.create({ data: h });
    await expect(db.handoff.create({ data: h })).rejects.toThrow(UNIQUE);
    await db.handoff.update({ where: { id: first.id }, data: { state: 'CANCELLED', closedAt: new Date() } });
    await expect(db.handoff.create({ data: h })).resolves.toBeTruthy();
  });

  it('campanha não sai de DRAFT sem aprovação', async () => {
    const org = await newOrg();
    await expect(db.campaign.create({ data: { organizationId: org.id, name: 'c', channel: 'SIMULATED', status: 'SCHEDULED' } })).rejects.toThrow(/campaigns_approval_check/);
  });
});
