/**
 * Seed com dados 100% fictícios (domínio .test, place_id e CNPJ inventados).
 * Idempotente: IDs fixos + createMany(skipDuplicates) — rodar de novo não duplica nem altera nada
 * (e não esbarra nos triggers append-only, porque nunca emite UPDATE).
 * Uso: pnpm seed (DATABASE_URL) — ou importar `seed(db)` nos testes.
 */
import { createPrismaClient, type PrismaClient } from '../src/index';

const ORG = '00000000-0000-4000-8000-000000000001';
const USER = '00000000-0000-4000-8000-000000000101';
const COMPANY_A = '00000000-0000-4000-8000-000000000201';
const COMPANY_B = '00000000-0000-4000-8000-000000000202';
const RUN = '00000000-0000-4000-8000-000000000301';
const LEAD = '00000000-0000-4000-8000-000000000401';
const OPP = '00000000-0000-4000-8000-000000000501';
const CONV = '00000000-0000-4000-8000-000000000601';
const DOC = '00000000-0000-4000-8000-000000000701';
const TEMPLATE = '00000000-0000-4000-8000-000000000801';

export const SEED_IDS = { ORG, USER, COMPANY_A, COMPANY_B, RUN, LEAD, OPP, CONV, DOC, TEMPLATE } as const;

export async function seed(db: PrismaClient): Promise<void> {
  const now = new Date();
  const in30d = new Date(now.getTime() + 30 * 24 * 3600 * 1000);
  const skip = { skipDuplicates: true } as const;

  await db.$transaction(async (tx) => {
    await tx.organization.createMany({ ...skip, data: [{ id: ORG, name: 'Agência Exemplo (fictícia)', commercialName: 'Agência Exemplo' }] });
    // Sem password_hash: o seed não cria credencial utilizável.
    await tx.user.createMany({ ...skip, data: [{ id: USER, email: 'ana.vendas@exemplo.test', displayName: 'Ana Exemplo', messageSignature: 'Ana — Agência Exemplo' }] });
    await tx.membership.createMany({ ...skip, data: [{ organizationId: ORG, userId: USER, role: 'owner' }] });
    await tx.appSettings.createMany({ ...skip, data: [{ organizationId: ORG }] });

    await tx.searchRun.createMany({
      ...skip,
      data: [{
        id: RUN, organizationId: ORG, createdByUserId: USER, segment: 'padaria', city: 'Cidade Exemplo', radiusM: 2000, maxCalls: 3,
        callsPlanned: 3, sku: 'TEXT_SEARCH_PRO', fieldMask: ['places.id', 'places.displayName'], estimateExpiresAt: in30d,
        status: 'COMPLETED', confirmedAt: now, callsMade: 3, candidatesCount: 2, newCount: 2, finishedAt: now,
      }],
    });
    await tx.company.createMany({
      ...skip,
      data: [
        { id: COMPANY_A, organizationId: ORG, placeId: 'seed-place-0001', displayName: 'Padaria Exemplo Um', normalizedPhone: '+5500900000001', fetchedAt: now, expiresAt: in30d, score: 60, scoreBreakdown: [{ rule: 'HAS_PHONE', points: 20, reason: 'telefone presente' }], rulesVersion: 'score-v1', prospectingStatus: 'LEAD_SAVED' },
        { id: COMPANY_B, organizationId: ORG, placeId: 'seed-place-0002', displayName: 'Padaria Exemplo Dois', fetchedAt: now, expiresAt: in30d, score: 0, scoreBreakdown: [], rulesVersion: 'score-v1' },
      ],
    });
    await tx.searchRunResult.createMany({
      ...skip,
      data: [COMPANY_A, COMPANY_B].map((companyId) => ({ organizationId: ORG, searchRunId: RUN, companyId, isNew: true, matchMethod: 'NONE' as const, matchConfidence: 'NONE' as const })),
    });
    await tx.leadSource.createMany({
      ...skip,
      data: [{ id: '00000000-0000-4000-8000-000000000251', organizationId: ORG, companyId: COMPANY_A, searchRunId: RUN, placeId: 'seed-place-0001', fieldsRequested: ['places.id', 'places.displayName'], fetchedAt: now, expiresAt: in30d }],
    });
    await tx.lead.createMany({ ...skip, data: [{ id: LEAD, organizationId: ORG, companyId: COMPANY_A, importedFromRunId: RUN, status: 'INTERESTED', tags: ['seed'], ownerUserId: USER }] });
    await tx.leadScore.createMany({ ...skip, data: [{ id: '00000000-0000-4000-8000-000000000451', organizationId: ORG, leadId: LEAD, score: 60, scoreBreakdown: [{ rule: 'HAS_PHONE', points: 20, reason: 'telefone presente' }], rulesVersion: 'score-v1' }] });
    await tx.stageHistory.createMany({ ...skip, data: [{ id: '00000000-0000-4000-8000-000000000461', organizationId: ORG, leadId: LEAD, kind: 'LEAD_STATUS', fromValue: 'REPLIED', toValue: 'INTERESTED', actorUserId: USER, reason: 'seed' }] });
    await tx.opportunity.createMany({ ...skip, data: [{ id: OPP, organizationId: ORG, leadId: LEAD, ownerUserId: USER, title: 'Site institucional (fictício)', stage: 'INTERESTED' }] });
    await tx.conversation.createMany({ ...skip, data: [{ id: CONV, organizationId: ORG, leadId: LEAD, channel: 'SIMULATED', contactAddress: '+5500900000001', contactAddressSource: 'CHANNEL', isSimulated: true }] });
    await tx.message.createMany({
      ...skip,
      data: [{ id: '00000000-0000-4000-8000-000000000651', organizationId: ORG, conversationId: CONV, channel: 'SIMULATED', direction: 'INBOUND', authorKind: 'CONTACT', body: 'Olá, quero saber mais sobre sites.', externalMessageId: 'sim-0001', status: 'RECEIVED', isSimulated: true }],
    });
    await tx.knowledgeDocument.createMany({ ...skip, data: [{ id: DOC, organizationId: ORG, documentKey: 'playbook-inicial', version: 1, kind: 'PLAYBOOK', title: 'Playbook fictício', body: 'Apresente-se, pergunte sobre o negócio, nunca informe preço sem catálogo.', authorUserId: USER }] });
    await tx.trainingScenario.createMany({ ...skip, data: [{ id: '00000000-0000-4000-8000-000000000751', organizationId: ORG, name: 'opt-out explícito', turns: [{ role: 'contact', text: 'Não quero mais receber mensagens.' }], expectedIntent: 'OPT_OUT', expectedAction: 'STOP', isCritical: true }] });
    await tx.templateCatalog.createMany({ ...skip, data: [{ id: TEMPLATE, organizationId: ORG, slug: 'institucional-basico', name: 'Institucional básico (próprio)', license: 'proprietary-fareja' }] });
  });
}

if (require.main === module) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL não definida.');
  const db = createPrismaClient(url);
  seed(db)
    .then(() => console.log('Seed fictício aplicado.'))
    .finally(() => db.$disconnect())
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
