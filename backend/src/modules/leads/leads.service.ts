import { Inject, Injectable } from '@nestjs/common';
import type {
  Channel,
  Company,
  Conversation,
  Lead,
  LeadStatus,
  LostReason,
  Prisma,
  SuppressionSource,
} from '@fareja/database';

import { AppError, notFound } from '../../common/errors';
import { PRISMA, type Db, type Tx } from '../../infra/infra.module';
import { AuditService, OutboxService } from '../audit/audit.module';
import type { Actor } from '../auth/auth.decorators';
import { hasValidPermission, isSuppressed, normalizeContact } from '../compliance/suppression';
import { NotificationsService } from '../notifications/notifications.module';
import { normalizePhone, phoneKind } from '../prospecting/prospecting.rules';
import { reviewContactName } from './contact-name-review';
import { isOsmPlace } from '../../infra/osm/osm-places.client';
import { resolveLeadIdentity, sanitizeContactName } from './lead-identity';
import { checkLeadTransition, type Precondition, prospectingStatusFor, type TransitionActor } from './lead-status.fsm';

export interface TransitionRequest {
  organizationId: string;
  leadId: string;
  to: LeadStatus;
  /** `userId` nulo = sistema. */
  actor: TransitionActor & { userId: string | null };
  reason?: string | null;
  lostReason?: LostReason | null;
  /** Origem da supressão criada em OPTED_OUT; padrão: SYSTEM → AI_CLASSIFICATION_CONFIRMED, usuário → USER_ACTION. */
  suppressionSource?: SuppressionSource;
}

export interface CreateLeadInput {
  organizationId: string;
  companyId: string;
  importedFromRunId?: string | null;
  /** Nulo quando criado por job. */
  actorUserId?: string | null;
  tags?: string[];
}

const LOST_REASONS: readonly LostReason[] = [
  'PROPOSAL_REJECTED',
  'NO_INTEREST',
  'NO_RESPONSE',
  'NOT_A_FIT',
  'DUPLICATE',
  'OTHER',
];

/**
 * Conteúdo do Google só é exibido dentro do prazo (expires_at; retenção exata PENDENTE, ADR-04). Conteúdo do
 * OpenStreetMap (place_id `osm:`, ODbL) não vence: expires_at dele só marca revalidação.
 */
export function companyView(c: Company, now = new Date()) {
  const osm = isOsmPlace(c.placeId);
  const fresh = osm || !c.expiresAt || c.expiresAt > now;
  const detailsFresh = osm || !c.detailsExpiresAt || c.detailsExpiresAt > now;
  return {
    id: c.id,
    place_id: c.placeId,
    display_name: fresh ? c.displayName : null,
    formatted_address: fresh ? c.formattedAddress : null,
    location: fresh && c.latitude !== null && c.longitude !== null ? { lat: c.latitude, lng: c.longitude } : null,
    types: fresh ? c.types : [],
    website_uri: detailsFresh ? c.websiteUri : null,
    national_phone_number: detailsFresh ? c.nationalPhoneNumber : null,
    rating: detailsFresh && c.rating !== null ? Number(c.rating) : null,
    user_rating_count: detailsFresh ? c.userRatingCount : null,
    signals: {
      has_website: c.hasWebsite,
      website_is_social_only: c.websiteIsSocialOnly,
      has_phone: c.hasPhone,
      website_reachable: c.websiteReachable,
    },
    prospecting_status: c.prospectingStatus,
    expires_at: c.expiresAt?.toISOString() ?? null,
  };
}

/** Conversa mais recente do lead: dá o contato (nome/número do próprio cliente no canal). */
export type LeadContactConversation = Pick<
  Conversation,
  'id' | 'contactName' | 'contactAddress' | 'contactAddressSource' | 'isSimulated'
>;
const LEAD_CONTACT_SELECT = {
  id: true,
  contactName: true,
  contactAddress: true,
  contactAddressSource: true,
  isSimulated: true,
} as const;
const LATEST_CONVERSATION = {
  select: LEAD_CONTACT_SELECT,
  orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  take: 1,
} satisfies Prisma.Lead$conversationsArgs;

export function leadView(l: Lead & { company: Company }, conv: LeadContactConversation | null = null) {
  const company = companyView(l.company);
  const contact = conv
    ? {
        conversation_id: conv.id,
        name: conv.contactName,
        address: conv.contactAddress,
        // GOOGLE_PLACES: número da Google, apagado com ela se o cliente não responder; CHANNEL: dado próprio.
        address_source: conv.contactAddressSource,
        is_simulated: conv.isSimulated,
      }
    : null;
  return {
    id: l.id,
    company_id: l.companyId,
    status: l.status,
    lost_reason: l.lostReason,
    lost_note: l.lostNote,
    tags: l.tags,
    owner_user_id: l.ownerUserId,
    imported_from_run_id: l.importedFromRunId,
    score: l.company.score,
    rules_version: l.company.rulesVersion,
    company,
    // ADR-04: confirmado por humano → Google no prazo → contato da conversa → null ('unidentified').
    ...resolveLeadIdentity(l.confirmedName, company.display_name, contact),
    confirmed_name: l.confirmedName,
    confirmed_name_at: l.confirmedNameAt?.toISOString() ?? null,
    name_review_required: l.nameReviewRequired,
    // Sugestões para o humano confirmar; Google só no prazo (lidas na hora, nunca copiadas).
    name_candidates: { whatsapp: contact?.name ?? null, google: company.display_name },
    contact,
    created_at: l.createdAt.toISOString(),
    updated_at: l.updatedAt.toISOString(),
  };
}

/**
 * Leads (FR-LEAD-002..004). Única porta de escrita de LeadStatus: toda transição passa pela FSM e
 * grava stage_history + audit_log + outbox na mesma transação.
 *
 * API para o módulo prospecting (Agent F):
 *   - `createFromCompany(input, tx?)` — idempotente por (organization_id, company_id);
 *   - `importCompanies(organizationId, companyIds, opts)` — lote, devolve { created, duplicates };
 *   - `transition(req, tx?)` — ex.: NEW → RESEARCHED pelo job de detalhamento (actor SYSTEM).
 */
@Injectable()
export class LeadsService {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly notifications: NotificationsService,
  ) {}

  private inTx<T>(tx: Tx | undefined, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return tx ? fn(tx) : this.db.$transaction(fn);
  }

  /** Cria o lead da empresa ou devolve o existente (`created: false`). Seguro dentro de transação. */
  async createFromCompany(input: CreateLeadInput, tx?: Tx): Promise<{ lead: Lead; created: boolean }> {
    return this.inTx(tx, async (t) => {
      const company = await t.company.findFirst({
        where: { id: input.companyId, organizationId: input.organizationId },
      });
      if (!company) throw notFound('Empresa');
      // ON CONFLICT DO NOTHING: não aborta a transação em corrida (único organization_id+company_id).
      const { count } = await t.lead.createMany({
        data: [
          {
            organizationId: input.organizationId,
            companyId: input.companyId,
            importedFromRunId: input.importedFromRunId ?? null,
            ownerUserId: input.actorUserId ?? null,
            tags: input.tags ?? [],
          },
        ],
        skipDuplicates: true,
      });
      const lead = await t.lead.findUniqueOrThrow({
        where: { organizationId_companyId: { organizationId: input.organizationId, companyId: input.companyId } },
      });
      if (count === 0) return { lead, created: false };
      if (company.prospectingStatus === 'NEW') {
        await t.company.update({ where: { id: company.id }, data: { prospectingStatus: 'LEAD_SAVED' } });
      }
      await t.stageHistory.create({
        data: {
          organizationId: lead.organizationId,
          leadId: lead.id,
          kind: 'LEAD_STATUS',
          fromValue: null,
          toValue: lead.status,
          actorUserId: input.actorUserId ?? null,
          reason: 'lead criado',
        },
      });
      await this.audit.record(t, {
        organizationId: lead.organizationId,
        actorUserId: input.actorUserId ?? null,
        action: 'lead.created',
        targetType: 'lead',
        targetId: lead.id,
        payload: { company_id: lead.companyId, imported_from_run_id: lead.importedFromRunId },
      });
      await this.outbox.emit(t, {
        organizationId: lead.organizationId,
        eventType: 'lead.created',
        aggregateType: 'lead',
        aggregateId: lead.id,
        payload: { company_id: lead.companyId },
        idempotencyKey: `lead.created:${lead.id}`,
      });
      return { lead, created: true };
    });
  }

  async importCompanies(
    organizationId: string,
    companyIds: string[],
    opts: { importedFromRunId?: string | null; actorUserId?: string | null } = {},
  ) {
    let created = 0;
    for (const companyId of new Set(companyIds)) {
      const r = await this.createFromCompany({ organizationId, companyId, ...opts });
      if (r.created) created++;
    }
    return { created, duplicates: companyIds.length - created };
  }

  /** Aplica uma transição validada. Bloqueia a linha do lead até o commit. */
  async transition(req: TransitionRequest, tx?: Tx): Promise<Lead> {
    return this.inTx(tx, async (t) => {
      await t.$queryRaw`SELECT id FROM prospecting.leads WHERE id = ${req.leadId}::uuid AND organization_id = ${req.organizationId}::uuid FOR UPDATE`;
      const lead = await t.lead.findFirst({ where: { id: req.leadId, organizationId: req.organizationId } });
      if (!lead) throw notFound('Lead');
      const check = checkLeadTransition(lead.status, req.to, req.actor);
      if (!check.ok) throw new AppError(check.code === 'FORBIDDEN' ? 403 : 409, check.code, check.detail);
      if (check.pre) await this.assertPrecondition(t, lead, check.pre, req);

      const leavingLost = lead.status === 'LOST';
      const lostReason = req.to === 'LOST' ? (req.lostReason ?? 'OTHER') : null;
      const updated = await t.lead.update({
        where: { id: lead.id },
        data: {
          status: req.to,
          ...(req.to === 'LOST'
            ? { lostReason, lostNote: req.reason ?? null }
            : leavingLost
              ? { lostReason: null, lostNote: null }
              : {}),
        },
      });
      const ps = prospectingStatusFor(req.to, lostReason);
      if (ps) await t.company.update({ where: { id: lead.companyId }, data: { prospectingStatus: ps } });
      await t.stageHistory.create({
        data: {
          organizationId: lead.organizationId,
          leadId: lead.id,
          kind: 'LEAD_STATUS',
          fromValue: lead.status,
          toValue: req.to,
          actorUserId: req.actor.userId,
          reason: req.reason ?? null,
        },
      });
      await this.audit.record(t, {
        organizationId: lead.organizationId,
        actorUserId: req.actor.userId,
        action: 'lead.transitioned',
        targetType: 'lead',
        targetId: lead.id,
        payload: { from: lead.status, to: req.to, actor: req.actor.kind, lost_reason: lostReason },
      });
      await this.outbox.emit(t, {
        organizationId: lead.organizationId,
        eventType: 'lead.status_changed',
        aggregateType: 'lead',
        aggregateId: lead.id,
        payload: { from: lead.status, to: req.to },
      });

      if (req.to === 'OPTED_OUT') {
        // Supressão na mesma transação (FR-COMP-002): empresa inteira, todos os canais.
        if (!(await isSuppressed(t, lead.organizationId, { companyId: lead.companyId }))) {
          await t.contactSuppression.create({
            data: {
              organizationId: lead.organizationId,
              companyId: lead.companyId,
              leadId: lead.id,
              source:
                req.suppressionSource ?? (req.actor.kind === 'SYSTEM' ? 'AI_CLASSIFICATION_CONFIRMED' : 'USER_ACTION'),
              reason: req.reason ?? 'opt-out',
              createdByUserId: req.actor.userId,
            },
          });
        }
      }
      if (req.to === 'OPTED_OUT' || req.to === 'WON' || req.to === 'LOST') {
        await this.closeConversations(t, lead.organizationId, lead.id, req.actor.userId, req.to);
      }
      return updated;
    });
  }

  /**
   * Transição automática do sistema só se o lead estiver em `from` (ex.: CONTACT_ALLOWED → CONTACTED no
   * primeiro envio, CONTACTED → REPLIED na primeira resposta). Fora disso é no-op.
   */
  async systemAdvance(t: Tx, organizationId: string, leadId: string, from: LeadStatus, to: LeadStatus, reason: string) {
    const lead = await t.lead.findFirst({ where: { id: leadId, organizationId }, select: { status: true } });
    if (lead?.status !== from) return false;
    await this.transition({ organizationId, leadId, to, actor: { kind: 'SYSTEM', userId: null }, reason }, t);
    return true;
  }

  /**
   * Base legal B2B (interesse legítimo, FR-COMP-001) decidida por quem aprova: registra a permissão no canal se ainda
   * não houver uma válida (auditada) e leva o lead NEW/RESEARCHED/QUALIFIED até CONTACT_ALLOWED pela FSM, como o
   * próprio usuário. Tudo em `t`: um passo que falha (ex.: lead sem score) desfaz os outros. Opt-out/supressão: 409
   * antes de gravar. Lead já em CONTACT_ALLOWED ou adiante, com permissão válida: nada muda (idempotente).
   */
  async grantLegitimateInterest(
    t: Tx,
    actor: Actor,
    p: {
      leadId: string;
      channel: Channel;
      contact: string;
      evidence: string;
      evidenceType: string;
      reason: string;
      auditPayload?: Prisma.InputJsonObject;
    },
  ) {
    await t.$queryRaw`SELECT id FROM prospecting.leads WHERE id = ${p.leadId}::uuid AND organization_id = ${actor.organizationId}::uuid FOR UPDATE`;
    const lead = await t.lead.findFirst({ where: { id: p.leadId, organizationId: actor.organizationId } });
    if (!lead) throw notFound('Lead');
    const target = { companyId: lead.companyId, leadId: lead.id, channel: p.channel, contact: p.contact };
    if (lead.status === 'OPTED_OUT' || (await isSuppressed(t, actor.organizationId, target)))
      throw new AppError(
        409,
        'CONTACT_SUPPRESSED',
        'Contato com opt-out/supressão: base legal não pode ser registrada.',
      );
    let permissionId: string | null = null;
    if (!(await hasValidPermission(t, actor.organizationId, lead.id, p.channel))) {
      const perm = await t.contactPermission.create({
        data: {
          organizationId: actor.organizationId,
          leadId: lead.id,
          channel: p.channel,
          normalizedContact: normalizeContact(p.channel, p.contact),
          legalBasis: 'LEGITIMATE_INTEREST',
          evidence: p.evidence.slice(0, 2000),
          evidenceType: p.evidenceType,
          recordedByUserId: actor.userId,
        },
      });
      permissionId = perm.id;
      await this.audit.record(t, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'contact_permission.granted',
        targetType: 'contact_permission',
        targetId: perm.id,
        payload: { lead_id: lead.id, channel: p.channel, legal_basis: 'LEGITIMATE_INTEREST', ...p.auditPayload },
      });
    }
    // FSM: NEW → RESEARCHED → QUALIFIED (exige score) → CONTACT_ALLOWED (exige permissão).
    const path: LeadStatus[] = ['NEW', 'RESEARCHED', 'QUALIFIED', 'CONTACT_ALLOWED'];
    const from = path.indexOf(lead.status);
    let status: LeadStatus = lead.status;
    if (from >= 0) {
      for (const to of path.slice(from + 1)) {
        status = (
          await this.transition(
            {
              organizationId: actor.organizationId,
              leadId: lead.id,
              to,
              actor: { kind: 'USER', role: actor.role, userId: actor.userId },
              reason: p.reason,
            },
            t,
          )
        ).status;
      }
    }
    return { permissionId, status };
  }

  /** "qualquer → CLOSED" (WON/LOST/opt-out) e handoffs abertos cancelados, na mesma transação. */
  private async closeConversations(
    t: Tx,
    organizationId: string,
    leadId: string,
    actorUserId: string | null,
    cause: LeadStatus,
  ) {
    const open = await t.conversation.findMany({
      where: { organizationId, leadId, state: { not: 'CLOSED' } },
      select: { id: true, state: true },
    });
    if (open.length === 0) return;
    const now = new Date();
    await t.handoff.updateMany({
      where: { organizationId, conversationId: { in: open.map((c) => c.id) }, state: { in: ['PENDING', 'ACCEPTED'] } },
      data: { state: 'CANCELLED', closedAt: now },
    });
    await t.conversation.updateMany({
      where: { id: { in: open.map((c) => c.id) } },
      data: { state: 'CLOSED', closedAt: now },
    });
    for (const c of open) {
      await this.audit.record(t, {
        organizationId,
        actorUserId,
        action: 'conversation.state_changed',
        targetType: 'conversation',
        targetId: c.id,
        payload: { from: c.state, to: 'CLOSED', cause },
      });
    }
  }

  private async assertPrecondition(t: Tx, lead: Lead, pre: Precondition, req: TransitionRequest) {
    const fail = (detail: string) => new AppError(409, 'LEAD_TRANSITION_PRECONDITION_FAILED', detail);
    switch (pre) {
      case 'REASON':
        if (!req.reason?.trim()) throw fail('Motivo obrigatório para LOST.');
        if (req.lostReason && !LOST_REASONS.includes(req.lostReason)) throw fail('lost_reason inválido.');
        return;
      case 'SCORE': {
        const company = await t.company.findUniqueOrThrow({ where: { id: lead.companyId } });
        const score = await t.leadScore.findFirst({ where: { leadId: lead.id }, select: { id: true } });
        if (!score && (company.score === null || !company.rulesVersion))
          throw fail('Score com rules_version ainda não calculado.');
        return;
      }
      case 'PERMISSION':
        if (await isSuppressed(t, lead.organizationId, { companyId: lead.companyId, leadId: lead.id })) {
          throw fail('Contato com supressão ativa.');
        }
        if (!(await hasValidPermission(t, lead.organizationId, lead.id)))
          throw fail('Não há permissão de contato válida.');
        return;
      case 'PROPOSAL': {
        const p = await t.proposal.findFirst({
          where: { organizationId: lead.organizationId, opportunity: { leadId: lead.id } },
          select: { id: true },
        });
        if (!p) throw fail('Registre uma proposta (FR-CRM-003) antes de mover para PROPOSAL.');
        return;
      }
    }
  }

  /**
   * ADR-04 (complemento 2): chamado na mesma transação quando o nome do contato no canal chega ou muda.
   * Suspeito ou divergente da empresa → "nome a confirmar" + alerta ao dono do lead e owner/admin.
   * Lead com nome confirmado: nada (o nome do canal só aparece em name_candidates). Alerta só na virada
   * para "a confirmar". O alerta leva o nome do canal (dado próprio); nunca número nem nome da Google, que
   * expira (lido no lead, em name_candidates). Auditoria sem nomes.
   */
  async flagContactNameForReview(t: Tx, organizationId: string, leadId: string, conversationId: string, name: string) {
    const lead = await t.lead.findFirst({ where: { id: leadId, organizationId }, include: { company: true } });
    if (!lead || lead.confirmedName) return false;
    const check = reviewContactName(name, companyView(lead.company).display_name);
    if (!check.review) return false;
    const { count } = await t.lead.updateMany({
      where: { id: lead.id, nameReviewRequired: false },
      data: { nameReviewRequired: true },
    });
    if (count === 0) return true;
    const admins = await t.membership.findMany({
      where: { organizationId, role: { in: ['owner', 'admin'] } },
      select: { userId: true },
    });
    const payload = { kind: 'name_review', lead_id: lead.id, conversation_id: conversationId, reasons: check.reasons };
    await this.notifications.notify(t, {
      organizationId,
      type: 'NAME_REVIEW',
      resourceType: 'lead',
      resourceId: lead.id,
      payload: { ...payload, candidates: { whatsapp: name } },
      userIds: [...(lead.ownerUserId ? [lead.ownerUserId] : []), ...admins.map((m) => m.userId)],
    });
    await this.audit.record(t, {
      organizationId,
      actorUserId: null,
      action: 'lead.name_review_required',
      targetType: 'lead',
      targetId: lead.id,
      payload,
    });
    return true;
  }

  /** PATCH /leads/{id}/name: nome confirmado por humano vira a identidade do lead e encerra a revisão. */
  async confirmName(actor: Actor, leadId: string, rawName: string) {
    const name = sanitizeContactName(rawName);
    if (!name) throw new AppError(422, 'VALIDATION_FAILED', 'Nome vazio depois da limpeza.');
    await this.db.$transaction(async (t) => {
      const lead = await t.lead.findFirst({ where: { id: leadId, organizationId: actor.organizationId } });
      if (!lead) throw notFound('Lead');
      await t.lead.update({
        where: { id: lead.id },
        data: {
          confirmedName: name,
          confirmedNameByUserId: actor.userId,
          confirmedNameAt: new Date(),
          nameReviewRequired: false,
        },
      });
      // Sem o nome no payload: audit/outbox ficam mínimos.
      const payload = { replaced_previous: lead.confirmedName !== null, review_cleared: lead.nameReviewRequired };
      await this.audit.record(t, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'lead.name_confirmed',
        targetType: 'lead',
        targetId: lead.id,
        payload,
      });
      await this.outbox.emit(t, {
        organizationId: actor.organizationId,
        eventType: 'lead.name_confirmed',
        aggregateType: 'lead',
        aggregateId: lead.id,
        payload,
      });
    });
    return this.detail(actor.organizationId, leadId);
  }

  /** POST /leads/{id}/name/dismiss-review: humano mantém a identidade atual sem confirmar um nome. */
  async dismissNameReview(actor: Actor, leadId: string) {
    await this.db.$transaction(async (t) => {
      const lead = await t.lead.findFirst({ where: { id: leadId, organizationId: actor.organizationId } });
      if (!lead) throw notFound('Lead');
      if (!lead.nameReviewRequired) return;
      await t.lead.update({ where: { id: lead.id }, data: { nameReviewRequired: false } });
      await this.audit.record(t, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'lead.name_review_dismissed',
        targetType: 'lead',
        targetId: lead.id,
        payload: {},
      });
    });
    return this.detail(actor.organizationId, leadId);
  }

  // --- leitura e edição (rotas) ---

  async list(actor: Actor, q: { status?: LeadStatus; tag?: string; cursor?: string; limit: number }) {
    const rows = await this.db.lead.findMany({
      where: {
        organizationId: actor.organizationId,
        ...(q.status ? { status: q.status } : {}),
        ...(q.tag ? { tags: { has: q.tag } } : {}),
      },
      // Conversa mais recente no mesmo findMany (sem N+1).
      include: { company: true, conversations: LATEST_CONVERSATION },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      take: q.limit + 1,
    });
    const items = rows.slice(0, q.limit);
    return {
      items: items.map((l) => leadView(l, l.conversations[0] ?? null)),
      next_cursor: rows.length > q.limit ? (items.at(-1)?.id ?? null) : null,
    };
  }

  async detail(organizationId: string, leadId: string) {
    const lead = await this.db.lead.findFirst({
      where: { id: leadId, organizationId },
      include: { company: true, conversations: LATEST_CONVERSATION },
    });
    if (!lead) throw notFound('Lead');
    const [score, history, notes, opportunities] = await Promise.all([
      this.db.leadScore.findFirst({ where: { organizationId, leadId }, orderBy: { createdAt: 'desc' } }),
      this.db.stageHistory.findMany({ where: { organizationId, leadId }, orderBy: { createdAt: 'asc' }, take: 200 }),
      this.db.note.findMany({ where: { organizationId, leadId }, orderBy: { createdAt: 'desc' }, take: 50 }),
      this.db.opportunity.findMany({
        where: { organizationId, leadId },
        select: { id: true, stage: true, title: true },
      }),
    ]);
    return {
      ...leadView(lead, lead.conversations[0] ?? null),
      // Score vigente: último crm.lead_scores; antes da importação, o do candidato (companies).
      score: score?.score ?? lead.company.score,
      score_breakdown: (score?.scoreBreakdown ?? lead.company.scoreBreakdown ?? []) as Prisma.JsonArray,
      rules_version: score?.rulesVersion ?? lead.company.rulesVersion,
      history: history.map((h) => ({
        id: h.id,
        kind: h.kind,
        from: h.fromValue,
        to: h.toValue,
        actor_user_id: h.actorUserId,
        reason: h.reason,
        opportunity_id: h.opportunityId,
        created_at: h.createdAt.toISOString(),
      })),
      notes: notes.map((n) => ({
        id: n.id,
        body: n.body,
        author_user_id: n.authorUserId,
        created_at: n.createdAt.toISOString(),
      })),
      opportunities,
    };
  }

  /**
   * POST /leads/{id}/legal-basis: base legal (interesse legítimo B2B) registrada na conversa numa ação só — permissão
   * + FSM até CONTACT_ALLOWED na mesma transação (antes o frontend fazia várias chamadas e podia parar no meio).
   * Contato: o da conversa mais recente no canal; sem ela, o telefone normalizado da empresa.
   */
  async registerLegalBasis(actor: Actor, leadId: string, b: { channel: Channel; justification: string }) {
    const r = await this.db.$transaction(async (t) => {
      const lead = await t.lead.findFirst({
        where: { id: leadId, organizationId: actor.organizationId },
        include: { company: true },
      });
      if (!lead) throw notFound('Lead');
      const conv = await t.conversation.findFirst({
        where: { organizationId: actor.organizationId, leadId, channel: b.channel, contactAddress: { not: null } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { contactAddress: true },
      });
      const contact = conv?.contactAddress ?? lead.company.normalizedPhone;
      if (!contact) throw new AppError(422, 'CONTACT_ADDRESS_MISSING', 'Lead sem telefone: corrija o telefone antes.');
      return this.grantLegitimateInterest(t, actor, {
        leadId,
        channel: b.channel,
        contact,
        evidence: `${b.justification.trim()} (registrado na conversa)`,
        evidenceType: 'CONVERSATION_B2B_LEGITIMATE_INTEREST',
        reason: 'base legal registrada na conversa',
      });
    });
    return { lead_id: leadId, status: r.status, permission_created: r.permissionId !== null };
  }

  /**
   * PATCH /leads/{id}/phone: telefone corrigido por humano (ex.: lead só com fixo). Normaliza (DDD 55 incluso), aceita
   * celular ou fixo BR e grava como dado próprio do CRM: empresa (deduplicação, supressão, campanha) e conversas cujo
   * número veio da Google/OSM (origem CHANNEL fica: é o número que o próprio cliente usou). Histórico intacto. Lead
   * com opt-out ou qualquer supressão ativa (empresa, lead, número antigo ou novo) → 409: nunca reabre contato.
   */
  async updatePhone(actor: Actor, leadId: string, raw: string) {
    const phone = normalizePhone(raw);
    const kind = phoneKind(phone);
    if (!phone || !kind)
      throw new AppError(422, 'PHONE_INVALID', 'Informe um celular ou fixo brasileiro com DDD, ex.: (55) 99123-4567.');
    const changed = await this.db.$transaction(async (t) => {
      await t.$queryRaw`SELECT id FROM prospecting.leads WHERE id = ${leadId}::uuid AND organization_id = ${actor.organizationId}::uuid FOR UPDATE`;
      const lead = await t.lead.findFirst({
        where: { id: leadId, organizationId: actor.organizationId },
        include: { company: true, conversations: { where: { channel: { in: ['WHATSAPP', 'SIMULATED', 'PHONE'] } } } },
      });
      if (!lead) throw notFound('Lead');
      const known = [phone, lead.company.normalizedPhone, ...lead.conversations.map((c) => c.contactAddress)].filter(
        (x): x is string => Boolean(x),
      );
      const suppressed = await t.contactSuppression.findFirst({
        where: {
          organizationId: actor.organizationId,
          revokedAt: null,
          OR: [{ companyId: lead.companyId }, { leadId: lead.id }, { normalizedContact: { in: known } }],
        },
        select: { id: true },
      });
      if (lead.status === 'OPTED_OUT' || suppressed)
        throw new AppError(
          409,
          'CONTACT_SUPPRESSED',
          'Contato com opt-out/supressão: o telefone não pode ser trocado.',
        );
      await t.company.update({
        where: { id: lead.companyId },
        data: { normalizedPhone: phone, hasPhone: true, phoneOwnedAt: new Date() },
      });
      // CHANNEL = dado próprio do CRM (ADR-04, complemento 2): a retenção da Google não apaga o número digitado.
      const conversations = await t.conversation.updateMany({
        where: {
          id: { in: lead.conversations.filter((c) => c.contactAddressSource !== 'CHANNEL').map((c) => c.id) },
        },
        data: { contactAddress: phone, contactAddressSource: 'CHANNEL' },
      });
      // Sem o número no payload (dado pessoal).
      await this.audit.record(t, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'lead.phone_updated',
        targetType: 'lead',
        targetId: lead.id,
        payload: { kind, conversations_updated: conversations.count, had_phone: lead.company.normalizedPhone !== null },
      });
      return conversations.count;
    });
    return {
      ...(await this.detail(actor.organizationId, leadId)),
      phone: { e164: phone, kind, conversations_updated: changed },
    };
  }

  /** PATCH: só tags e notas; status nunca muda por aqui (FR-LEAD-003). */
  async update(actor: Actor, leadId: string, body: { tags?: string[]; note?: string }) {
    await this.db.$transaction(async (t) => {
      const lead = await t.lead.findFirst({ where: { id: leadId, organizationId: actor.organizationId } });
      if (!lead) throw notFound('Lead');
      if (body.tags) await t.lead.update({ where: { id: lead.id }, data: { tags: [...new Set(body.tags)] } });
      if (body.note) {
        await t.note.create({
          data: { organizationId: actor.organizationId, leadId: lead.id, authorUserId: actor.userId, body: body.note },
        });
      }
      await this.audit.record(t, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'lead.updated',
        targetType: 'lead',
        targetId: lead.id,
        payload: { tags_changed: Boolean(body.tags), note_added: Boolean(body.note) },
      });
    });
    return this.detail(actor.organizationId, leadId);
  }
}
