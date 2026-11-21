import { randomUUID } from 'node:crypto';

import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import type { Campaign, CampaignLead, Company, Lead, LeadStatus, Prisma } from '@fareja/database';
import type Redis from 'ioredis';
import { z } from 'zod';

import { AppError, notFound } from '../../common/errors';
import { currentRequestId, logger } from '../../common/logger';
import { PRISMA, REDIS, type Db, type Tx } from '../../infra/infra.module';
import { isOsmPlace } from '../../infra/osm/osm-places.client';
import { JobRegistry, JobsService } from '../../infra/queue/queue.module';
import { activeEngineConfig } from '../agent-config/agent-config.schema';
import { AiEngineClient, AiEngineError } from '../ai-gateway/ai-engine.client';
import { AuditService } from '../audit/audit.module';
import type { Actor } from '../auth/auth.decorators';
import { aiCatalogOf, parseCommercialCatalog } from '../conversations/commercial-guardrails';
import { ConversationsService } from '../conversations/conversations.service';
import { WhatsAppGatewayChannel } from '../conversations/whatsapp/whatsapp-gateway.channel';
import { followupSends, latest } from '../followups/followup-rules';
import { LeadsService } from '../leads/leads.service';
import { NotificationsService } from '../notifications/notifications.module';
import {
  BLOCKING_NOTES,
  DEFAULT_STATUSES,
  DEFAULT_WINDOWS,
  type DraftNote,
  ensureOptOut,
  type ExclusionCode,
  exclusionReason,
  fmtMinute,
  gapsOf,
  localClock,
  matchesWebsiteFilter,
  nextWindow,
  nicheMatches,
  planSend,
  policySkipCode,
  type SendWindow,
  sortedWindows,
  startOfLocalDay,
  templateDraft,
  validateOutreachDraft,
  WEBSITE_FILTERS,
} from './campaign-rules';

export const CAMPAIGN_DRAFTS_JOB = 'campaign.drafts';

// --- corpos (contrato: openapi.backend.v1.yaml, tag campaigns) ---

const SELECTABLE = ['NEW', 'RESEARCHED', 'QUALIFIED', 'CONTACT_ALLOWED'] as const;
const WindowZ = z
  .strictObject({ start: z.number().int().min(0).max(1439), end: z.number().int().min(1).max(1440) })
  .refine((w) => w.start < w.end, 'start < end');
export const CampaignConfigZ = z.strictObject({
  name: z.string().trim().min(3).max(120),
  filters: z
    .strictObject({
      niches: z.array(z.string().trim().min(2).max(80)).min(1).max(8).optional(),
      /** Lista explícita (seleção da Prospecção/CRM): entra direto, ainda com as exclusões obrigatórias. */
      lead_ids: z.array(z.uuid()).min(1).max(100).optional(),
      city: z.string().trim().min(2).max(120).optional(),
      statuses: z
        .array(z.enum(SELECTABLE))
        .min(1)
        .default([...DEFAULT_STATUSES] as (typeof SELECTABLE)[number][]),
      website: z.enum(WEBSITE_FILTERS).default('ANY'),
      min_score: z.number().int().min(0).max(100).default(0),
    })
    .refine((f) => f.niches || f.lead_ids, 'informe niches ou lead_ids'),
  per_niche_limit: z.number().int().min(1).max(50).default(5),
  daily_cap: z.number().int().min(1).max(200).default(20),
  send_windows: z
    .array(WindowZ)
    .min(1)
    .max(4)
    .refine((ws) => sortedWindows(ws) !== null, 'janelas não podem se sobrepor')
    .transform((ws) => sortedWindows(ws)!)
    .default(DEFAULT_WINDOWS),
  min_interval_seconds: z.number().int().min(60).max(86_400).default(180),
  send_mode: z.enum(['AUTO', 'MANUAL']).default('AUTO'),
  recontact_days: z.number().int().min(1).max(3650).default(30),
  max_daily_failures: z.number().int().min(1).max(100).default(3),
});
export type CampaignConfig = z.infer<typeof CampaignConfigZ>;
type Filters = CampaignConfig['filters'];

export const ApprovalBody = z.strictObject({
  campaign_lead_ids: z.array(z.uuid()).min(1).max(100),
  /** Decisão explícita do dono: base legal do primeiro contato (nada de permissão silenciosa). */
  legal_basis: z.strictObject({
    basis: z.literal('LEGITIMATE_INTEREST'),
    justification: z.string().trim().min(30).max(1000),
    opt_out_in_message: z.literal(true),
  }),
});
export const LeadPatchBody = z
  .strictObject({
    text: z.string().trim().min(10).max(2000).optional(),
    action: z.enum(['REJECT', 'RESTORE']).optional(),
  })
  .refine((b) => b.text !== undefined || b.action !== undefined, 'informe text ou action')
  // Descartar com texto viraria DRAFTED com motivo de rejeição: edite ou descarte, nunca os dois.
  .refine((b) => !(b.action === 'REJECT' && b.text !== undefined), 'REJECT não aceita text');

/** Falhas que contam para a pausa automática (bloqueio no verify, recusa, erro, resultado desconhecido). */
const isCountedFailure = (code: string | null) => Boolean(code && code !== 'SENDING' && !code.startsWith('SKIPPED_'));
const STALE_SENDING_MS = 10 * 60_000;
/**
 * Nunca volta para a fila: pode ter saído (resultado desconhecido) ou a revisão/reconciliação já decidiu o caso
 * (SEND_NOT_SENT: conferido como não enviado depois de um resultado desconhecido).
 */
const MAYBE_SENT = new Set(['SEND_OUTCOME_UNKNOWN', 'SEND_ERROR', 'SEND_NOT_SENT']);
const SEND_LOCK_S = 120;
/** Libera a trava só se ainda for nossa (outro worker pode tê-la pego depois do TTL). */
const RELEASE_LOCK =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

type LeadWithCompany = Lead & { company: Company; importedFromRun: { segment: string; city: string } | null };

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

const companyFresh = (c: Company, now: Date) => {
  const expiry = c.detailsExpiresAt ?? c.expiresAt;
  return isOsmPlace(c.placeId) || !expiry || expiry > now;
};
/** Telefone digitado no CRM (phone_owned_at) é dado próprio e não vence com o conteúdo da Google. */
const phoneFresh = (c: Company, now: Date) => c.phoneOwnedAt !== null || companyFresh(c, now);
const companyName = (l: Lead & { company: Company }, now: Date) =>
  l.confirmedName ??
  (isOsmPlace(l.company.placeId) || !l.company.expiresAt || l.company.expiresAt > now ? l.company.displayName : null);
const firstName = (s: string) => s.trim().split(/\s+/)[0] ?? s.trim();

export const campaignView = (c: Campaign) => ({
  id: c.id,
  name: c.name,
  channel: c.channel,
  status: c.status,
  paused: c.pausedAt !== null,
  paused_at: c.pausedAt?.toISOString() ?? null,
  pause_reason: c.pauseReason,
  filters: c.filters as Filters,
  per_niche_limit: c.perNicheLimit,
  daily_cap: c.dailyCap,
  send_windows: c.sendWindows as unknown as SendWindow[],
  min_interval_seconds: c.minIntervalSeconds,
  send_mode: c.sendMode as 'AUTO' | 'MANUAL',
  recontact_days: c.recontactDays,
  max_daily_failures: c.maxDailyFailures,
  legal_basis_note: c.legalBasisNote,
  approved_at: c.approvedAt?.toISOString() ?? null,
  approved_by_user_id: c.approvedByUserId,
  created_at: c.createdAt.toISOString(),
  updated_at: c.updatedAt.toISOString(),
});

/**
 * Campanha diária (FR-CAMP-001/002/003). Seleção "top N por nicho" → rascunho pela IA local (ou modelo) →
 * aprovação humana com base legal explícita → envio pelo worker, um por vez, dentro do teto, das janelas e do
 * intervalo, sempre pelo caminho de envio existente (autorização assinada + reconfirmação no verify).
 */
@Injectable()
export class CampaignsService implements OnModuleInit {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly ai: AiEngineClient,
    private readonly conversations: ConversationsService,
    private readonly whatsapp: WhatsAppGatewayChannel,
    private readonly leads: LeadsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly jobs: JobsService,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit() {
    this.registry.register<{ organizationId: string; campaignId: string; senderUserId: string }>(
      CAMPAIGN_DRAFTS_JOB,
      (d) => this.generateDrafts(d.organizationId, d.campaignId, d.senderUserId),
    );
  }

  private async getCampaign(organizationId: string, id: string, tx: Tx = this.db) {
    const c = await tx.campaign.findFirst({ where: { id, organizationId } });
    if (!c) throw notFound('Campanha');
    return c;
  }

  // --- seleção ---

  /**
   * Fatos de elegibilidade de um lote de leads (consultas em lote). Mesmo predicado na seleção e no envio.
   * `exceptCampaignLeadId`: o próprio item no envio não conta como "em outra campanha".
   */
  private async eligibility(
    tx: Tx,
    organizationId: string,
    leads: LeadWithCompany[],
    opts: {
      allowedStatuses: readonly LeadStatus[];
      filters?: Filters;
      recontactDays: number;
      now: Date;
      exceptCampaignLeadId?: string;
    },
  ) {
    const ids = leads.map((l) => l.id);
    const phones = leads.map((l) => l.company.normalizedPhone).filter((p): p is string => Boolean(p));
    const [suppressions, won, convs, live, sentManual] = await Promise.all([
      tx.contactSuppression.findMany({
        where: {
          organizationId,
          revokedAt: null,
          OR: [
            { companyId: { in: leads.map((l) => l.companyId) }, normalizedContact: null },
            { leadId: { in: ids }, normalizedContact: null },
            { normalizedContact: { in: phones } },
          ],
        },
        select: { companyId: true, leadId: true, normalizedContact: true },
      }),
      tx.opportunity.findMany({
        where: { organizationId, leadId: { in: ids }, stage: 'WON' },
        select: { leadId: true },
      }),
      tx.conversation.findMany({
        where: { organizationId, leadId: { in: ids } },
        select: { leadId: true, state: true, lastOutboundAt: true },
      }),
      tx.campaignLead.findMany({
        where: {
          organizationId,
          leadId: { in: ids },
          status: { in: ['PENDING_DRAFT', 'DRAFTED', 'APPROVED'] },
          campaign: { status: { notIn: ['CANCELLED', 'COMPLETED'] } },
          ...(opts.exceptCampaignLeadId ? { id: { not: opts.exceptCampaignLeadId } } : {}),
        },
        select: { leadId: true },
      }),
      tx.campaignLead.findMany({
        where: { organizationId, leadId: { in: ids }, status: 'SENT' },
        select: { leadId: true, sentAt: true },
      }),
    ]);
    const supp = (l: LeadWithCompany) =>
      suppressions.some(
        (s) =>
          (s.normalizedContact === null && (s.companyId === l.companyId || s.leadId === l.id)) ||
          (s.normalizedContact !== null && s.normalizedContact === l.company.normalizedPhone),
      );
    const f = opts.filters;
    return new Map(
      leads.map((l) => {
        const mine = convs.filter((c) => c.leadId === l.id);
        const outbound = [
          ...mine.map((c) => c.lastOutboundAt),
          ...sentManual.filter((s) => s.leadId === l.id).map((s) => s.sentAt),
        ].filter((d): d is Date => d !== null);
        const code: ExclusionCode | null = exclusionReason({
          leadStatus: l.status,
          allowedStatuses: opts.allowedStatuses,
          suppressed: supp(l),
          doNotContact: l.company.prospectingStatus === 'DO_NOT_CONTACT',
          client: won.some((w) => w.leadId === l.id),
          // AUTOMATION_PAUSED também: o envio AUTOMATIC da campanha exige conversa em AI_ACTIVE.
          humanConversation: mine.some((c) => ['HUMAN_PENDING', 'HUMAN_ACTIVE', 'AUTOMATION_PAUSED'].includes(c.state)),
          lastOutboundAt: outbound.length ? new Date(Math.max(...outbound.map((d) => d.getTime()))) : null,
          recontactDays: opts.recontactDays,
          now: opts.now,
          inOtherLiveCampaign: live.some((c) => c.leadId === l.id),
          phone: phoneFresh(l.company, opts.now) ? l.company.normalizedPhone : null,
          score: l.company.score,
          minScore: f?.min_score ?? 0,
          websiteOk: f
            ? matchesWebsiteFilter(
                {
                  hasWebsite: l.company.hasWebsite,
                  websiteIsSocialOnly: l.company.websiteIsSocialOnly,
                  rating: l.company.rating === null ? null : Number(l.company.rating),
                  userRatingCount: l.company.userRatingCount,
                },
                f.website,
              )
            : true,
        });
        return [l.id, code];
      }),
    );
  }

  /** Nicho do lead: segmento da busca que o trouxe ou etiqueta do CRM (palavra inteira, sem acento). */
  private nicheOf(l: LeadWithCompany, niches: string[]) {
    return niches.find((n) => nicheMatches(l.importedFromRun?.segment ?? null, l.tags, n)) ?? null;
  }

  /** "Top N por nicho" pelo score do lead, com motivos de exclusão contados. Não grava nada. */
  async select(
    organizationId: string,
    cfg: Pick<CampaignConfig, 'filters' | 'per_niche_limit' | 'recontact_days'>,
    now = new Date(),
    campaignId?: string,
  ) {
    const f = cfg.filters;
    if (f.lead_ids) return this.selectList(organizationId, f, f.lead_ids, cfg.recontact_days, now, campaignId);
    const niches = f.niches ?? [];
    const candidates = (await this.db.lead.findMany({
      where: {
        organizationId,
        status: { in: f.statuses },
        company: { normalizedPhone: { not: null } },
        ...(campaignId ? { campaignLeads: { none: { campaignId } } } : {}),
      },
      include: { company: true, importedFromRun: { select: { segment: true, city: true } } },
      orderBy: [{ company: { score: { sort: 'desc', nulls: 'last' } } }, { createdAt: 'asc' }],
      take: 3000,
    })) as LeadWithCompany[];
    const city = f.city ? norm(f.city) : null;
    const inScope = candidates
      .map((l) => ({ l, niche: this.nicheOf(l, niches) }))
      .filter(
        ({ l, niche }) =>
          niche &&
          (!city ||
            (l.importedFromRun && norm(l.importedFromRun.city).includes(city)) ||
            (companyFresh(l.company, now) && norm(l.company.formattedAddress ?? '').includes(city))),
      );
    const facts = await this.eligibility(
      this.db,
      organizationId,
      inScope.map((x) => x.l),
      {
        allowedStatuses: f.statuses,
        filters: f,
        recontactDays: cfg.recontact_days,
        now,
      },
    );
    const excluded: Partial<Record<ExclusionCode | 'NO_NICHE', number>> = {};
    // Lead sem segmento de busca nem etiqueta nunca casa com nicho: conta para a prévia não ficar vazia sem motivo.
    const noNiche = candidates.filter((l) => !l.importedFromRun && l.tags.length === 0).length;
    if (noNiche) excluded.NO_NICHE = noNiche;
    const byNiche = new Map<string, LeadWithCompany[]>(niches.map((n) => [n, []]));
    for (const { l, niche } of inScope) {
      const code = facts.get(l.id);
      if (code) excluded[code] = (excluded[code] ?? 0) + 1;
      else if (byNiche.get(niche!)!.length < cfg.per_niche_limit) byNiche.get(niche!)!.push(l);
    }
    return {
      niches: [...byNiche].map(([niche, ls]) => ({
        niche,
        leads: ls.map((l) => this.selectionItem(l, niche, now)),
      })),
      excluded,
    };
  }

  private selectionItem(l: LeadWithCompany, niche: string | null, now: Date) {
    return {
      lead_id: l.id,
      company_name: companyName(l, now),
      score: l.company.score,
      status: l.status,
      niche,
      gaps: gapsOf(this.signals(l.company)),
    };
  }

  /**
   * Lista explícita: todos os leads escolhidos entram, sem nicho nem limite por nicho, mas com as MESMAS exclusões
   * obrigatórias (supressão/opt-out, DO_NOT_CONTACT, cliente, conversa com humano, recontato, outra campanha, sem
   * celular válido). Quem fica de fora volta um a um com o motivo. Ids de outra organização = NOT_FOUND.
   */
  private async selectList(
    organizationId: string,
    f: Filters,
    leadIds: string[],
    recontactDays: number,
    now: Date,
    campaignId?: string,
  ) {
    const ids = [...new Set(leadIds)];
    const [found, already] = await Promise.all([
      this.db.lead.findMany({
        where: { organizationId, id: { in: ids } },
        include: { company: true, importedFromRun: { select: { segment: true, city: true } } },
        orderBy: [{ company: { score: { sort: 'desc', nulls: 'last' } } }, { createdAt: 'asc' }],
      }) as Promise<LeadWithCompany[]>,
      campaignId
        ? this.db.campaignLead.findMany({ where: { campaignId, leadId: { in: ids } }, select: { leadId: true } })
        : Promise.resolve([]),
    ]);
    const inCampaign = new Set(already.map((r) => r.leadId));
    const leads = found.filter((l) => !inCampaign.has(l.id));
    const facts = await this.eligibility(this.db, organizationId, leads, {
      allowedStatuses: [...new Set<LeadStatus>([...f.statuses, 'CONTACT_ALLOWED'])],
      filters: f,
      recontactDays,
      now,
    });
    const excluded: Partial<Record<ExclusionCode | 'NOT_FOUND', number>> = {};
    const excludedLeads: { lead_id: string; company_name: string | null; reason: ExclusionCode | 'NOT_FOUND' }[] = [];
    const known = new Set(found.map((l) => l.id));
    for (const id of ids.filter((i) => !known.has(i))) {
      excluded.NOT_FOUND = (excluded.NOT_FOUND ?? 0) + 1;
      excludedLeads.push({ lead_id: id, company_name: null, reason: 'NOT_FOUND' });
    }
    const byNiche = new Map<string, ReturnType<CampaignsService['selectionItem']>[]>();
    for (const l of leads) {
      const code = facts.get(l.id);
      if (code) {
        excluded[code] = (excluded[code] ?? 0) + 1;
        excludedLeads.push({ lead_id: l.id, company_name: companyName(l, now), reason: code });
        continue;
      }
      const niche = l.importedFromRun?.segment ?? null;
      const key = niche ?? 'Sem nicho';
      byNiche.set(key, [...(byNiche.get(key) ?? []), this.selectionItem(l, niche, now)]);
    }
    return {
      niches: [...byNiche].map(([niche, ls]) => ({ niche, leads: ls })),
      excluded,
      excluded_leads: excludedLeads,
    };
  }

  private signals(c: Company) {
    return {
      hasWebsite: c.hasWebsite,
      websiteIsSocialOnly: c.websiteIsSocialOnly,
      rating: c.rating === null ? null : Number(c.rating),
      userRatingCount: c.userRatingCount,
    };
  }

  // --- CRUD ---

  async list(actor: Actor) {
    const rows = await this.db.campaign.findMany({
      where: { organizationId: actor.organizationId },
      orderBy: [{ createdAt: 'desc' }],
      take: 100,
    });
    const counts = await this.db.campaignLead.groupBy({
      by: ['campaignId', 'status'],
      where: { organizationId: actor.organizationId, campaignId: { in: rows.map((r) => r.id) } },
      _count: { _all: true },
    });
    return {
      items: rows.map((c) => ({
        ...campaignView(c),
        counts: Object.fromEntries(counts.filter((x) => x.campaignId === c.id).map((x) => [x.status, x._count._all])),
      })),
    };
  }

  async create(actor: Actor, cfg: CampaignConfig) {
    return this.db.$transaction(async (tx) => {
      const c = await tx.campaign.create({
        data: {
          organizationId: actor.organizationId,
          name: cfg.name,
          channel: this.conversations.channelFor(actor.organizationId),
          createdByUserId: actor.userId,
          filters: cfg.filters as Prisma.InputJsonValue,
          perNicheLimit: cfg.per_niche_limit,
          dailyCap: cfg.daily_cap,
          sendWindows: cfg.send_windows as unknown as Prisma.InputJsonValue,
          minIntervalSeconds: cfg.min_interval_seconds,
          sendMode: cfg.send_mode,
          recontactDays: cfg.recontact_days,
          maxDailyFailures: cfg.max_daily_failures,
        },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'campaign.created',
        targetType: 'campaign',
        targetId: c.id,
        payload: {
          channel: c.channel,
          send_mode: c.sendMode,
          daily_cap: c.dailyCap,
          niches: cfg.filters.niches ?? null,
          lead_list: cfg.filters.lead_ids?.length ?? null,
        },
      });
      return campaignView(c);
    });
  }

  async detail(actor: Actor, id: string, now = new Date()) {
    const c = await this.getCampaign(actor.organizationId, id);
    const org = await this.db.organization.findUniqueOrThrow({ where: { id: actor.organizationId } });
    const rows = await this.db.campaignLead.findMany({
      where: { organizationId: actor.organizationId, campaignId: id },
      include: { lead: { include: { company: true, conversations: { select: { lastInboundAt: true } } } } },
      orderBy: [{ createdAt: 'asc' }],
    });
    const dayStart = startOfLocalDay(now, org.timezone);
    const sentToday = rows.filter((r) => r.status === 'SENT' && r.sentAt && r.sentAt >= dayStart);
    const windows = c.sendWindows as unknown as SendWindow[];
    const nw = nextWindow(windows, localClock(now, org.timezone).minute);
    return {
      ...campaignView(c),
      leads: rows.map((r) => {
        const text = r.editedText ?? r.draftText;
        return {
          id: r.id,
          lead_id: r.leadId,
          niche: r.niche,
          status: r.status,
          company_name: companyName(r.lead, now),
          phone: phoneFresh(r.lead.company, now) ? r.lead.company.normalizedPhone : null,
          score: r.lead.company.score,
          lead_status: r.lead.status,
          gaps: gapsOf(this.signals(r.lead.company)),
          text,
          edited: r.editedText !== null,
          draft_source: r.draftSource,
          needs_review: r.needsReview,
          review_notes: r.reviewNotes,
          approved_at: r.approvedAt?.toISOString() ?? null,
          sent_at: r.sentAt?.toISOString() ?? null,
          sent_manually: r.sentManually,
          failure_code: r.failureCode === 'SENDING' ? null : r.failureCode,
          sending: r.failureCode === 'SENDING',
          replied: Boolean(
            r.sentAt && r.lead.conversations.some((cv) => cv.lastInboundAt && cv.lastInboundAt > r.sentAt!),
          ),
        };
      }),
      today: {
        date: localClock(now, org.timezone).dateKey,
        timezone: org.timezone,
        sent: sentToday.length,
        daily_cap: c.dailyCap,
        scheduled: rows.filter((r) => r.status === 'APPROVED').length,
        awaiting_review: rows.filter((r) => r.status === 'DRAFTED').length,
        generating: rows.filter((r) => r.status === 'PENDING_DRAFT').length,
        replies: sentToday.filter((r) =>
          r.lead.conversations.some((cv) => cv.lastInboundAt && cv.lastInboundAt > r.sentAt!),
        ).length,
        opt_outs: sentToday.filter((r) => r.lead.status === 'OPTED_OUT').length,
        failures: rows.filter(
          (r) => r.status === 'FAILED' && isCountedFailure(r.failureCode) && r.updatedAt >= dayStart,
        ).length,
        next_window: nw ? { today: nw.today, start: fmtMinute(nw.start) } : null,
      },
    };
  }

  // --- rascunhos ---

  /** Lote do dia: seleciona os melhores por nicho (fora os já na campanha) e enfileira a geração. */
  async requestDrafts(actor: Actor, id: string, now = new Date()) {
    const c = await this.getCampaign(actor.organizationId, id);
    if (c.status === 'CANCELLED' || c.status === 'COMPLETED')
      throw new AppError(409, 'CAMPAIGN_CLOSED', 'Campanha encerrada.');
    const filters = c.filters as Filters;
    const sel = await this.select(
      actor.organizationId,
      { filters, per_niche_limit: c.perNicheLimit, recontact_days: c.recontactDays },
      now,
      c.id,
    );
    const picked = sel.niches.flatMap((n) => n.leads.map((l) => ({ leadId: l.lead_id, niche: l.niche })));
    const created = await this.db.$transaction(async (tx) => {
      const { count } = await tx.campaignLead.createMany({
        data: picked.map((p) => ({
          organizationId: actor.organizationId,
          campaignId: c.id,
          leadId: p.leadId,
          niche: p.niche,
        })),
        skipDuplicates: true,
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'campaign.batch_selected',
        targetType: 'campaign',
        targetId: c.id,
        payload: { selected: count, excluded: sel.excluded as Prisma.InputJsonValue },
      });
      return count;
    });
    const pending = await this.db.campaignLead.count({ where: { campaignId: c.id, status: 'PENDING_DRAFT' } });
    if (pending > 0) {
      await this.jobs.enqueue(
        CAMPAIGN_DRAFTS_JOB,
        { organizationId: actor.organizationId, campaignId: c.id, senderUserId: actor.userId },
        // Um job por campanha: clique repetido não duplica a geração. Removido ao terminar (o BullMQ ignora jobId
        // ainda guardado), então o lote do dia seguinte enfileira de novo; o job relê os pendentes até zerar.
        { jobId: `campaign-drafts-${c.id}`, removeOnComplete: true, removeOnFail: true },
      );
    }
    return {
      status: 'DRAFTS_QUEUED' as const,
      selected: created,
      pending,
      by_niche: sel.niches.map((n) => ({ niche: n.niche, count: n.leads.length })),
      excluded: sel.excluded,
      ...('excluded_leads' in sel ? { excluded_leads: sel.excluded_leads } : {}),
    };
  }

  /**
   * Gera os rascunhos pendentes (job do worker). Um texto diferente por lead pela IA local; IA fora → modelo
   * com variáveis, marcado para revisão. Nunca envia. Primeira pessoa, assinado pelo nome do Perfil.
   */
  async generateDrafts(organizationId: string, campaignId: string, senderUserId: string) {
    const c = await this.getCampaign(organizationId, campaignId);
    const [org, sender, settings, agentConfig] = await Promise.all([
      this.db.organization.findUniqueOrThrow({ where: { id: organizationId } }),
      this.db.user.findUniqueOrThrow({ where: { id: senderUserId } }),
      this.db.appSettings.findUnique({ where: { organizationId } }),
      activeEngineConfig(this.db, organizationId),
    ]);
    const catalog = parseCommercialCatalog(settings?.serviceCatalog).catalog;
    const profileCompany = (agentConfig as { profile?: { company_name?: string } } | undefined)?.profile?.company_name;
    const senderCompany = org.commercialName ?? profileCompany ?? org.name;
    const senderName = firstName(sender.displayName);
    const city = (c.filters as Filters).city ?? null;
    const now = new Date();
    let aiUp = true;
    let done = 0;
    let index = -1;
    const seen = new Set<string>();
    // Relê até não sobrar pendente: item selecionado com o job já rodando entra na mesma geração (jobId único).
    for (;;) {
      const pending = (
        await this.db.campaignLead.findMany({
          where: { organizationId, campaignId, status: 'PENDING_DRAFT' },
          include: {
            lead: { include: { company: true, importedFromRun: { select: { segment: true, city: true } } } },
          },
          orderBy: { createdAt: 'asc' },
        })
      ).filter((r) => !seen.has(r.id));
      if (pending.length === 0) break;
      for (const row of pending) {
        seen.add(row.id);
        index++;
        const l = row.lead as LeadWithCompany;
        const name = companyName(l, now) ?? 'sua empresa';
        const leadCity = city ?? l.importedFromRun?.city ?? null;
        const gaps = gapsOf(this.signals(l.company));
        let text: string | null = null;
        let source: 'AI' | 'TEMPLATE' = 'TEMPLATE';
        let aiRunId: string | null = null;
        const notes: string[] = [];
        if (aiUp) {
          const input = {
            organization_id: organizationId,
            lead: {
              company_name: name.slice(0, 120),
              ...(row.niche ? { niche: row.niche.slice(0, 80) } : {}),
              ...(leadCity ? { city: leadCity.slice(0, 120) } : {}),
              gaps,
              ...(l.company.rating !== null ? { rating: Number(l.company.rating) } : {}),
              ...(l.company.userRatingCount !== null ? { review_count: l.company.userRatingCount } : {}),
            },
            sender: { name: senderName, ...(senderCompany ? { company: senderCompany.slice(0, 120) } : {}) },
            catalog: aiCatalogOf(catalog),
            ...(agentConfig ? { agent_config: agentConfig } : {}),
            variation: index,
          };
          const started = Date.now();
          try {
            const out = await this.ai.outreachDraft(input);
            text = ensureOptOut(out.text);
            source = 'AI';
            if (out.guardrail_flags.length) notes.push(...out.guardrail_flags);
            aiRunId = (
              await this.recordRun(
                organizationId,
                input,
                out,
                'SUCCEEDED',
                null,
                out.latency_ms ?? Date.now() - started,
              )
            ).id;
          } catch (err) {
            const e = err instanceof AiEngineError ? err : null;
            await this.recordRun(
              organizationId,
              input,
              null,
              e?.kind === 'invalid_output' ? 'INVALID_OUTPUT' : 'FAILED',
              e ? `${e.kind}: ${e.message}` : 'erro inesperado',
              Date.now() - started,
            );
            // IA fora: não espera o timeout de novo para cada lead do lote.
            if (!e || e.kind === 'unavailable') aiUp = false;
            notes.push('AI_UNAVAILABLE');
          }
        }
        if (!text) {
          text = templateDraft({
            leadId: l.id,
            companyName: name,
            niche: row.niche,
            city: leadCity,
            gaps,
            senderName,
            senderCompany,
            index,
          });
          if (!notes.includes('AI_UNAVAILABLE')) notes.push('AI_UNAVAILABLE');
        }
        const v = validateOutreachDraft(text, catalog, senderName, [name, senderCompany]);
        notes.push(...v.notes);
        const updated = await this.db.campaignLead.updateMany({
          where: { id: row.id, status: 'PENDING_DRAFT' },
          data: {
            status: 'DRAFTED',
            draftText: text,
            draftSource: source,
            aiRunId,
            needsReview: source === 'TEMPLATE' || notes.length > 0,
            reviewNotes: [...new Set(notes)],
          },
        });
        done += updated.count;
      }
    }
    logger.event('info', 'campaign_drafts_generated', { campaignId, count: done, ai: aiUp });
    return { drafted: done };
  }

  /** Nome do lead e da empresa do remetente: números neles não são preço/prazo para o validador. */
  private async knownNames(organizationId: string, lead: Lead & { company: Company }) {
    const org = await this.db.organization.findUniqueOrThrow({ where: { id: organizationId } });
    return [companyName(lead, new Date()), lead.company.displayName, org.commercialName, org.name];
  }

  private recordRun(
    organizationId: string,
    input: object,
    output: object | null,
    status: 'SUCCEEDED' | 'INVALID_OUTPUT' | 'FAILED',
    error: string | null,
    latencyMs: number,
  ) {
    const { agent_config: config, ...rest } = input as { agent_config?: { config_version: number } };
    const meta = (output as { prompt_meta?: { prompt_template_version?: string } } | null)?.prompt_meta;
    return this.db.aiRun.create({
      data: {
        organizationId,
        kind: 'CAMPAIGN_DRAFT',
        model: (output as { model?: string } | null)?.model ?? 'unknown',
        schemaVersion: output ? '1' : null,
        input: { ...rest, ...(config ? { agent_config_version: config.config_version } : {}) } as Prisma.InputJsonValue,
        output: (output ?? undefined) as Prisma.InputJsonValue | undefined,
        promptTemplateVersion: meta?.prompt_template_version ?? null,
        orgConfigVersion: config?.config_version ?? null,
        promptMeta: (meta ?? undefined) as Prisma.InputJsonValue | undefined,
        status,
        error,
        latencyMs,
        requestId: currentRequestId() ?? null,
      },
      select: { id: true },
    });
  }

  /** Editar texto (volta a exigir aprovação), descartar ou restaurar um rascunho. */
  async patchLead(actor: Actor, campaignId: string, rowId: string, b: z.infer<typeof LeadPatchBody>) {
    const c = await this.getCampaign(actor.organizationId, campaignId);
    const row = await this.db.campaignLead.findFirst({
      where: { id: rowId, campaignId: c.id, organizationId: actor.organizationId },
      include: { lead: { include: { company: true } } },
    });
    if (!row) throw notFound('Rascunho');
    const restorable = row.status === 'FAILED' && b.action === 'RESTORE' && !MAYBE_SENT.has(row.failureCode ?? '');
    if ((!['DRAFTED', 'APPROVED', 'REJECTED'].includes(row.status) && !restorable) || row.failureCode === 'SENDING')
      throw new AppError(409, 'CAMPAIGN_LEAD_LOCKED', `Item em ${row.status} não pode ser alterado.`);
    let data: Prisma.CampaignLeadUncheckedUpdateInput = {};
    if (b.action === 'REJECT') data = { status: 'REJECTED', rejectionReason: 'descartado na revisão' };
    else if (b.action === 'RESTORE') {
      if (row.status !== 'REJECTED' && !restorable)
        throw new AppError(409, 'CAMPAIGN_LEAD_NOT_REJECTED', 'Só rascunho descartado ou envio que não saiu volta.');
      // Volta para revisão: exige nova aprovação (e revalidação) antes de sair.
      data = { status: 'DRAFTED', rejectionReason: null, failureCode: null, approvedAt: null, approvedByUserId: null };
    }
    if (b.text !== undefined) {
      if (row.status === 'REJECTED' && b.action !== 'RESTORE')
        throw new AppError(409, 'CAMPAIGN_LEAD_LOCKED', 'Restaure o rascunho antes de editar.');
      const catalog = parseCommercialCatalog(
        (await this.db.appSettings.findUnique({ where: { organizationId: actor.organizationId } }))?.serviceCatalog,
      ).catalog;
      const v = validateOutreachDraft(b.text, catalog, null, await this.knownNames(actor.organizationId, row.lead));
      // Edição de item aprovado volta para revisão: o que sai é sempre o texto aprovado.
      data = {
        ...data,
        editedText: b.text,
        status: 'DRAFTED',
        approvedAt: null,
        approvedByUserId: null,
        needsReview: !v.ok,
        reviewNotes: v.notes,
      };
    }
    // Falha que já contou para a pausa: o rastro fica na auditoria, senão restaurar zeraria o contador do dia.
    const countedFailure = row.status === 'FAILED' && isCountedFailure(row.failureCode);
    return this.db.$transaction(async (tx) => {
      // Só grava se o item ainda está como foi lido: o worker pode tê-lo reivindicado (SENDING) no meio-tempo.
      const { count } = await tx.campaignLead.updateMany({
        where: { id: row.id, status: row.status, failureCode: row.failureCode },
        data,
      });
      if (count !== 1)
        throw new AppError(
          409,
          'CAMPAIGN_LEAD_CHANGED',
          'O item mudou enquanto você editava: recarregue e tente de novo.',
        );
      const updated = await tx.campaignLead.findUniqueOrThrow({ where: { id: row.id } });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action:
          b.action === 'REJECT'
            ? 'campaign_lead.rejected'
            : b.text !== undefined
              ? 'campaign_lead.edited'
              : 'campaign_lead.restored',
        targetType: 'campaign_lead',
        targetId: row.id,
        payload: {
          campaign_id: c.id,
          ...(countedFailure && { counted_failure: row.failureCode, failed_at: row.updatedAt.toISOString() }),
        },
      });
      return {
        id: updated.id,
        status: updated.status,
        text: updated.editedText ?? updated.draftText,
        review_notes: updated.reviewNotes,
      };
    });
  }

  // --- aprovação humana (FR-CAMP-002) ---

  /**
   * Aprova os rascunhos conferidos pelo dono. Para cada um, na mesma transação: texto final validado (sem link,
   * com saída, sem preço/prazo/desconto fora do catálogo), lead ainda elegível, permissão LEGITIMATE_INTEREST
   * registrada com a justificativa do dono (auditada) e lead levado a CONTACT_ALLOWED pela FSM, como o próprio
   * aprovador. Falha de um item não derruba os outros: volta em `rejected` com o motivo.
   */
  async approve(actor: Actor, campaignId: string, b: z.infer<typeof ApprovalBody>, now = new Date()) {
    const c = await this.getCampaign(actor.organizationId, campaignId);
    if (c.status === 'CANCELLED' || c.status === 'COMPLETED')
      throw new AppError(409, 'CAMPAIGN_CLOSED', 'Campanha encerrada.');
    const catalog = parseCommercialCatalog(
      (await this.db.appSettings.findUnique({ where: { organizationId: actor.organizationId } }))?.serviceCatalog,
    ).catalog;
    this.assertChannel(c);
    const approver = firstName(
      (await this.db.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { displayName: true } }))
        .displayName,
    );
    const filters = c.filters as Filters;
    const approved: string[] = [];
    const rejected: { id: string; code: string; detail: string }[] = [];
    for (const id of new Set(b.campaign_lead_ids)) {
      try {
        await this.db.$transaction(async (tx) => {
          const row = await tx.campaignLead.findFirst({
            where: { id, campaignId: c.id, organizationId: actor.organizationId },
            include: {
              lead: { include: { company: true, importedFromRun: { select: { segment: true, city: true } } } },
            },
          });
          if (!row) throw notFound('Rascunho');
          if (row.status !== 'DRAFTED') throw new AppError(409, 'CAMPAIGN_LEAD_NOT_DRAFTED', `Item em ${row.status}.`);
          const text = row.editedText ?? row.draftText ?? '';
          // A mensagem sai como quem aprova (primeira pessoa): precisa estar assinada com o nome do Perfil dele.
          const v = validateOutreachDraft(
            text,
            catalog,
            approver,
            await this.knownNames(actor.organizationId, row.lead),
          );
          if (v.notes.includes('UNSIGNED'))
            throw new AppError(
              422,
              'DRAFT_UNSIGNED',
              `O texto não está assinado com o seu nome do Perfil (${approver}): edite antes de aprovar.`,
            );
          const blocking = v.notes.filter((n: DraftNote) => BLOCKING_NOTES.has(n));
          if (blocking.length)
            throw new AppError(
              422,
              'DRAFT_INVALID',
              `Corrija o texto antes de aprovar: ${[...blocking, ...v.commercial].join('; ')}`,
            );
          const lead = row.lead as LeadWithCompany;
          const code = (
            await this.eligibility(tx, actor.organizationId, [lead], {
              allowedStatuses: [...new Set<LeadStatus>([...filters.statuses, 'CONTACT_ALLOWED'])],
              recontactDays: c.recontactDays,
              now,
              exceptCampaignLeadId: row.id,
            })
          ).get(lead.id);
          if (code) throw new AppError(409, `LEAD_${code}`, `Lead não pode ser contatado agora (${code}).`);
          await this.leads.grantLegitimateInterest(tx, actor, {
            leadId: lead.id,
            channel: c.channel,
            contact: lead.company.normalizedPhone!,
            evidence: `Campanha "${c.name}" (${c.id}): ${b.legal_basis.justification}. Opção de sair na mensagem.`,
            evidenceType: 'CAMPAIGN_B2B_LEGITIMATE_INTEREST',
            reason: `aprovado na campanha ${c.name}`,
            auditPayload: { campaign_id: c.id },
          });
          // Aprova exatamente o texto validado: edição concorrente (mesmo DRAFTED) muda o texto e aborta aqui.
          const { count } = await tx.campaignLead.updateMany({
            where: { id: row.id, status: 'DRAFTED', editedText: row.editedText, draftText: row.draftText },
            data: { status: 'APPROVED', approvedAt: now, approvedByUserId: actor.userId, failureCode: null },
          });
          if (count !== 1)
            throw new AppError(409, 'CAMPAIGN_LEAD_CHANGED', 'O texto mudou enquanto você aprovava: confira de novo.');
          await this.audit.record(tx, {
            organizationId: actor.organizationId,
            actorUserId: actor.userId,
            action: 'campaign_lead.approved',
            targetType: 'campaign_lead',
            targetId: row.id,
            payload: { campaign_id: c.id, lead_id: lead.id, edited: row.editedText !== null },
          });
        });
        approved.push(id);
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        rejected.push({ id, code: err.code, detail: err.message });
      }
    }
    if (approved.length) {
      await this.db.$transaction(async (tx) => {
        await tx.campaign.update({
          where: { id: c.id },
          data: {
            legalBasisNote: b.legal_basis.justification,
            ...(c.approvedAt ? {} : { approvedAt: now, approvedByUserId: actor.userId }),
            ...(c.status === 'DRAFT' ? { status: 'APPROVED' } : {}),
          },
        });
        await this.audit.record(tx, {
          organizationId: actor.organizationId,
          actorUserId: actor.userId,
          action: 'campaign.approved',
          targetType: 'campaign',
          targetId: c.id,
          payload: { approved: approved.length, rejected: rejected.length, legal_basis: 'LEGITIMATE_INTEREST' },
        });
      });
    }
    return { approved, rejected };
  }

  // --- agenda, pausa e retomada (FR-CAMP-003) ---

  async schedule(actor: Actor, campaignId: string) {
    const c = await this.getCampaign(actor.organizationId, campaignId);
    if (!c.approvedAt)
      throw new AppError(409, 'CAMPAIGN_NOT_APPROVED', 'Aprove ao menos um rascunho antes de agendar.');
    if (c.status === 'CANCELLED' || c.status === 'COMPLETED')
      throw new AppError(409, 'CAMPAIGN_CLOSED', 'Campanha encerrada.');
    this.assertChannel(c);
    if (c.status === 'SCHEDULED' || c.status === 'RUNNING') return campaignView(c); // reagendar é idempotente
    const approved = await this.db.campaignLead.count({ where: { campaignId: c.id, status: 'APPROVED' } });
    if (approved === 0) throw new AppError(409, 'NOTHING_APPROVED', 'Nenhum rascunho aprovado para enviar.');
    return this.db.$transaction(async (tx) => {
      const u = await tx.campaign.update({
        where: { id: c.id },
        data: { status: 'SCHEDULED', scheduledAt: new Date() },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'campaign.scheduled',
        targetType: 'campaign',
        targetId: c.id,
        payload: { approved, send_mode: c.sendMode },
      });
      return campaignView(u);
    });
  }

  async setPaused(actor: Actor, campaignId: string, paused: boolean, reason?: string) {
    const c = await this.getCampaign(actor.organizationId, campaignId);
    return this.db.$transaction(async (tx) => {
      const u = await tx.campaign.update({
        where: { id: c.id },
        data: paused
          ? { pausedAt: new Date(), pauseReason: reason ?? 'MANUAL' }
          : { pausedAt: null, pauseReason: null, resumedAt: new Date() },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: paused ? 'campaign.paused' : 'campaign.resumed',
        targetType: 'campaign',
        targetId: c.id,
        payload: { reason: paused ? (reason ?? 'MANUAL') : null },
      });
      return campaignView(u);
    });
  }

  /** Pausa automática (sistema): auditada e avisada a owner/admin. */
  /**
   * O canal é fixado na criação (permissão e conversa são por canal). Se o servidor mudou de simulado para real (ou o
   * contrário) depois, a campanha não aprova nem envia: crie outra.
   */
  private assertChannel(c: Campaign) {
    if (c.channel !== this.conversations.channelFor(c.organizationId))
      throw new AppError(
        409,
        'CAMPAIGN_CHANNEL_CHANGED',
        `Campanha criada no canal ${c.channel}, mas o servidor agora usa ${this.conversations.channelFor(c.organizationId)}. Crie uma nova campanha.`,
      );
  }

  private async autoPause(c: Campaign, reason: 'FAILURE_LIMIT' | 'WHATSAPP_DISCONNECTED' | 'CHANNEL_CHANGED') {
    await this.db.$transaction(async (tx) => {
      const moved = await tx.campaign.updateMany({
        where: { id: c.id, pausedAt: null },
        data: { pausedAt: new Date(), pauseReason: reason },
      });
      if (moved.count === 0) return;
      await this.audit.record(tx, {
        organizationId: c.organizationId,
        actorUserId: null,
        action: 'campaign.paused',
        targetType: 'campaign',
        targetId: c.id,
        payload: { reason, automatic: true },
      });
      // shortcut: NotificationType não tem tipo de campanha; usa QUEUE_FAILURE com payload.kind (como o canal WhatsApp).
      await this.notifications.notify(tx, {
        organizationId: c.organizationId,
        type: 'QUEUE_FAILURE',
        resourceType: 'campaign',
        resourceId: c.id,
        payload: { kind: 'campaign_paused', reason },
        roles: ['owner', 'admin'],
      });
    });
    logger.event('warn', 'campaign_auto_paused', { campaignId: c.id, reason });
  }

  // --- envio manual ---

  /** Modo manual: o dono mandou o texto aprovado pelo app; marca como enviado (mesmas travas, sem transporte). */
  async markManualSent(actor: Actor, campaignId: string, rowId: string, now = new Date()) {
    const c = await this.getCampaign(actor.organizationId, campaignId);
    if (c.sendMode !== 'MANUAL') throw new AppError(409, 'CAMPAIGN_NOT_MANUAL', 'Campanha em envio automático.');
    if (c.status !== 'SCHEDULED' && c.status !== 'RUNNING')
      throw new AppError(409, 'CAMPAIGN_NOT_SCHEDULED', 'Agende a campanha antes de enviar.');
    if (c.pausedAt) throw new AppError(409, 'CAMPAIGN_PAUSED', 'Campanha pausada.');
    const org = await this.db.organization.findUniqueOrThrow({ where: { id: actor.organizationId } });
    await this.db.$transaction(async (tx) => {
      // Trava a campanha: duas marcações simultâneas não passam juntas pelo teto.
      await tx.$queryRaw`SELECT id FROM crm.campaigns WHERE id = ${c.id}::uuid FOR UPDATE`;
      const sentToday = await tx.campaignLead.count({
        where: { campaignId: c.id, status: 'SENT', sentAt: { gte: startOfLocalDay(now, org.timezone) } },
      });
      if (sentToday >= c.dailyCap)
        throw new AppError(409, 'DAILY_CAP_REACHED', `Teto diário de ${c.dailyCap} atingido.`);
      const row = await tx.campaignLead.findFirst({
        where: { id: rowId, campaignId: c.id, organizationId: actor.organizationId },
        include: { lead: { include: { company: true, importedFromRun: { select: { segment: true, city: true } } } } },
      });
      if (!row) throw notFound('Rascunho');
      if (row.status !== 'APPROVED') throw new AppError(409, 'CAMPAIGN_LEAD_NOT_APPROVED', `Item em ${row.status}.`);
      const code = (
        await this.eligibility(tx, actor.organizationId, [row.lead as LeadWithCompany], {
          allowedStatuses: ['CONTACT_ALLOWED'],
          recontactDays: c.recontactDays,
          now,
          exceptCampaignLeadId: row.id,
        })
      ).get(row.leadId);
      if (code) throw new AppError(409, `LEAD_${code}`, `Lead não pode ser contatado agora (${code}).`);
      const { count } = await tx.campaignLead.updateMany({
        where: { id: row.id, status: 'APPROVED', failureCode: null },
        data: { status: 'SENT', sentAt: now, sentManually: true },
      });
      if (count !== 1) throw new AppError(409, 'CAMPAIGN_LEAD_NOT_APPROVED', 'O item mudou: recarregue.');
      await this.leads.systemAdvance(
        tx,
        actor.organizationId,
        row.leadId,
        'CONTACT_ALLOWED',
        'CONTACTED',
        'enviado manualmente (campanha)',
      );
      if (c.status === 'SCHEDULED') await tx.campaign.update({ where: { id: c.id }, data: { status: 'RUNNING' } });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'campaign_lead.sent_manually',
        targetType: 'campaign_lead',
        targetId: row.id,
        payload: { campaign_id: c.id, lead_id: row.leadId },
      });
    });
    return { id: rowId, status: 'SENT' as const, sent_at: now.toISOString() };
  }

  // --- worker: envio agendado ---

  /**
   * Um ciclo do envio (worker). Por organização: no máximo UM envio por ciclo, sob trava no Redis (um número =
   * um envio por vez, mesmo com várias réplicas). Item reivindicado (failureCode SENDING) antes do transporte e
   * nunca reenviado: resultado desconhecido vira FAILED para revisão e conta para a pausa automática.
   */
  async tick(now = new Date()) {
    // Reivindicado e sem desfecho (worker caiu no meio): nunca reenvia, vai para revisão.
    await this.db.campaignLead.updateMany({
      where: {
        status: 'APPROVED',
        failureCode: 'SENDING',
        updatedAt: { lt: new Date(now.getTime() - STALE_SENDING_MS) },
      },
      data: { status: 'FAILED', failureCode: 'SEND_OUTCOME_UNKNOWN' },
    });
    const campaigns = await this.db.campaign.findMany({
      where: {
        status: { in: ['SCHEDULED', 'RUNNING'] },
        pausedAt: null,
        sendMode: 'AUTO',
        campaignLeads: { some: { status: 'APPROVED' } },
      },
      include: { organization: { select: { timezone: true } } },
      orderBy: { scheduledAt: 'asc' },
    });
    const sent: string[] = [];
    for (const orgId of new Set(campaigns.map((c) => c.organizationId))) {
      const lockKey = `campaign:send-lock:${orgId}`;
      const token = randomUUID();
      if ((await this.redis.set(lockKey, token, 'EX', SEND_LOCK_S, 'NX')) !== 'OK') continue;
      try {
        for (const c of campaigns.filter((x) => x.organizationId === orgId)) {
          const r = await this.trySend(c, c.organization.timezone, now);
          if (r) {
            sent.push(r);
            break;
          }
        }
      } catch (err) {
        // Uma organização com problema (ex.: fuso inválido gravado antes da validação) não para as outras.
        logger.event('error', 'campaign_tick_org_failed', { organizationId: orgId, error: err as Error });
      } finally {
        await this.redis.eval(RELEASE_LOCK, 1, lockKey, token).catch(() => undefined);
      }
    }
    return sent;
  }

  private async trySend(c: Campaign, tz: string, now: Date): Promise<string | null> {
    const dayStart = startOfLocalDay(now, tz);
    const since = c.resumedAt && c.resumedAt > dayStart ? c.resumedAt : dayStart;
    const [sentToday, lastOrg, failed, optOuts, followups, restored] = await Promise.all([
      this.db.campaignLead.findMany({
        where: { campaignId: c.id, status: 'SENT', sentAt: { gte: dayStart } },
        select: { sentAt: true },
      }),
      this.db.campaignLead.findFirst({
        where: { organizationId: c.organizationId, sentAt: { not: null } },
        orderBy: { sentAt: 'desc' },
        select: { sentAt: true },
      }),
      this.db.campaignLead.findMany({
        where: { campaignId: c.id, status: 'FAILED', updatedAt: { gte: since } },
        select: { failureCode: true },
      }),
      this.db.campaignLead.count({
        where: { campaignId: c.id, status: 'SENT', sentAt: { gte: since }, lead: { status: 'OPTED_OUT' } },
      }),
      // Follow-ups contam no teto do dia e no intervalo (mesmo número; módulo followups).
      followupSends(this.db, c.organizationId, c.id, dayStart),
      // Falhas contadas que o dono restaurou (patchLead): continuam no contador do período em que falharam.
      this.db.auditLog.findMany({
        where: {
          organizationId: c.organizationId,
          targetType: 'campaign_lead',
          action: { in: ['campaign_lead.restored', 'campaign_lead.edited'] },
          createdAt: { gte: since },
          payload: { path: ['campaign_id'], equals: c.id },
        },
        select: { payload: true },
      }),
    ]);
    const restoredFailures = restored.filter((a) => {
      const p = a.payload as { counted_failure?: string; failed_at?: string };
      return Boolean(p.counted_failure && p.failed_at && new Date(p.failed_at) >= since);
    }).length;
    const plan = planSend({
      now,
      tz,
      windows: c.sendWindows as unknown as SendWindow[],
      dailyCap: c.dailyCap,
      minIntervalSeconds: c.minIntervalSeconds,
      sentTodayAt: [...sentToday.map((s) => s.sentAt!), ...followups.todayAt],
      lastOrgSendAt: latest(lastOrg?.sentAt ?? null, followups.lastOrgAt),
      failuresToday: failed.filter((f) => isCountedFailure(f.failureCode)).length + optOuts + restoredFailures,
      maxDailyFailures: c.maxDailyFailures,
    });
    if (plan.action === 'PAUSE') {
      await this.autoPause(c, plan.reason);
      return null;
    }
    if (plan.action === 'WAIT') return null;
    if (c.channel !== this.conversations.channelFor(c.organizationId)) {
      await this.autoPause(c, 'CHANNEL_CHANGED');
      return null;
    }
    if (c.channel === 'WHATSAPP') {
      const s = await this.whatsapp.status(c.organizationId);
      // Reconexão rápida: espera o próximo ciclo em vez de pausar.
      if (s.connection === 'connecting') return null;
      if (s.connection !== 'connected') {
        await this.autoPause(c, 'WHATSAPP_DISCONNECTED');
        return null;
      }
    }
    const next = await this.db.campaignLead.findFirst({
      where: { campaignId: c.id, status: 'APPROVED', failureCode: null },
      orderBy: [{ approvedAt: 'asc' }, { id: 'asc' }],
    });
    if (!next) return null;
    const claimed = await this.db.campaignLead.updateMany({
      where: { id: next.id, status: 'APPROVED', failureCode: null },
      data: { failureCode: 'SENDING' },
    });
    if (claimed.count === 0) return null;
    // Relido depois do claim: sai o texto aprovado agora (pode ter sido editado e reaprovado no meio-tempo).
    const row = await this.db.campaignLead.findUniqueOrThrow({ where: { id: next.id } });
    if (row.status !== 'APPROVED' || row.failureCode !== 'SENDING') return null;
    return this.sendOne(c, row, now);
  }

  private async sendOne(c: Campaign, row: CampaignLead, now: Date): Promise<string | null> {
    const finish = (
      data: Prisma.CampaignLeadUncheckedUpdateManyInput,
      action: string,
      payload: Prisma.InputJsonObject,
    ) =>
      this.db.$transaction(async (tx) => {
        await tx.campaignLead.updateMany({ where: { id: row.id, failureCode: 'SENDING' }, data });
        if (data.status === 'SENT' && c.status === 'SCHEDULED')
          await tx.campaign.update({ where: { id: c.id }, data: { status: 'RUNNING' } });
        await this.audit.record(tx, {
          organizationId: c.organizationId,
          actorUserId: null,
          action,
          targetType: 'campaign_lead',
          targetId: row.id,
          payload: { campaign_id: c.id, lead_id: row.leadId, ...payload },
        });
      });
    // Revalidação no momento do envio (opt-out, supressão, cliente, humano, recontato, telefone).
    const lead = (await this.db.lead.findFirst({
      where: { id: row.leadId, organizationId: c.organizationId },
      include: { company: true, importedFromRun: { select: { segment: true, city: true } } },
    })) as LeadWithCompany | null;
    const code = lead
      ? (
          await this.eligibility(this.db, c.organizationId, [lead], {
            allowedStatuses: ['CONTACT_ALLOWED'],
            recontactDays: c.recontactDays,
            now,
            exceptCampaignLeadId: row.id,
          })
        ).get(lead.id)
      : 'STATUS_NOT_ALLOWED';
    if (code) {
      await finish({ status: 'FAILED', failureCode: `SKIPPED_${code}` }, 'campaign_lead.skipped', { code });
      return null;
    }
    const text = row.editedText ?? row.draftText!;
    try {
      const m = await this.conversations.sendCampaignMessage({
        organizationId: c.organizationId,
        leadId: row.leadId,
        approverUserId: row.approvedByUserId!,
        text,
      });
      await finish({ status: 'SENT', sentAt: now, messageId: m.id, failureCode: null }, 'campaign_lead.sent', {
        message_id: m.id,
      });
      return row.id;
    } catch (err) {
      const errCode = err instanceof AppError ? err.code : 'SEND_ERROR';
      // Bloqueio da política (ex.: conversa pausada entre a revalidação e o envio): pulo, não conta para a pausa.
      const skip = policySkipCode(errCode);
      if (err instanceof AppError && skip) {
        await finish({ status: 'FAILED', failureCode: skip }, 'campaign_lead.skipped', { code: errCode });
        return null;
      }
      // Resultado desconhecido: guarda a mensagem para a reconciliação/revisão fechar o item depois.
      const messageId = err instanceof AppError ? err.details?.find((d) => d.message_id)?.message_id : undefined;
      await finish(
        { status: 'FAILED', failureCode: errCode, ...(typeof messageId === 'string' ? { messageId } : {}) },
        'campaign_lead.send_failed',
        { code: errCode },
      );
      logger.event('warn', 'campaign_send_failed', { campaignId: c.id, campaignLeadId: row.id, code: errCode });
      if (errCode === 'CHANNEL_NOT_CONNECTED') await this.autoPause(c, 'WHATSAPP_DISCONNECTED');
      return null;
    }
  }
}
