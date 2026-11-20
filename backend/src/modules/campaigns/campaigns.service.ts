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
import { hasValidPermission } from '../compliance/suppression';
import { aiCatalogOf, parseCommercialCatalog } from '../conversations/commercial-guardrails';
import { ConversationsService } from '../conversations/conversations.service';
import { WhatsAppGatewayChannel } from '../conversations/whatsapp/whatsapp-gateway.channel';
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
  planSend,
  type SendWindow,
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
  filters: z.strictObject({
    niches: z.array(z.string().trim().min(2).max(80)).min(1).max(8),
    city: z.string().trim().min(2).max(120).optional(),
    statuses: z
      .array(z.enum(SELECTABLE))
      .min(1)
      .default([...DEFAULT_STATUSES] as (typeof SELECTABLE)[number][]),
    website: z.enum(WEBSITE_FILTERS).default('ANY'),
    min_score: z.number().int().min(0).max(100).default(0),
  }),
  per_niche_limit: z.number().int().min(1).max(50).default(5),
  daily_cap: z.number().int().min(1).max(200).default(20),
  send_windows: z.array(WindowZ).min(1).max(4).default(DEFAULT_WINDOWS),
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
  .refine((b) => b.text !== undefined || b.action !== undefined, 'informe text ou action');

/** Falhas que contam para a pausa automática (bloqueio no verify, recusa, erro, resultado desconhecido). */
const isCountedFailure = (code: string | null) => Boolean(code && code !== 'SENDING' && !code.startsWith('SKIPPED_'));
const STALE_SENDING_MS = 10 * 60_000;
/** Pode ter saído (resultado desconhecido): nunca volta para a fila. */
const MAYBE_SENT = new Set(['SEND_OUTCOME_UNKNOWN', 'SEND_ERROR']);
const SEND_LOCK_S = 120;

type LeadWithCompany = Lead & { company: Company; importedFromRun: { segment: string; city: string } | null };

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

const companyFresh = (c: Company, now: Date) => {
  const expiry = c.detailsExpiresAt ?? c.expiresAt;
  return isOsmPlace(c.placeId) || !expiry || expiry > now;
};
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
          humanConversation: mine.some((c) => c.state === 'HUMAN_PENDING' || c.state === 'HUMAN_ACTIVE'),
          lastOutboundAt: outbound.length ? new Date(Math.max(...outbound.map((d) => d.getTime()))) : null,
          recontactDays: opts.recontactDays,
          now: opts.now,
          inOtherLiveCampaign: live.some((c) => c.leadId === l.id),
          phone: companyFresh(l.company, opts.now) ? l.company.normalizedPhone : null,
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

  /** Nicho do lead: segmento da busca que o trouxe ou etiqueta do CRM (comparação sem acento). */
  private nicheOf(l: LeadWithCompany, niches: string[]) {
    const seg = l.importedFromRun ? norm(l.importedFromRun.segment) : '';
    const tags = l.tags.map(norm);
    return niches.find((n) => (seg && seg.includes(norm(n))) || tags.includes(norm(n))) ?? null;
  }

  /** "Top N por nicho" pelo score do lead, com motivos de exclusão contados. Não grava nada. */
  async select(
    organizationId: string,
    cfg: Pick<CampaignConfig, 'filters' | 'per_niche_limit' | 'recontact_days'>,
    now = new Date(),
    campaignId?: string,
  ) {
    const f = cfg.filters;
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
      .map((l) => ({ l, niche: this.nicheOf(l, f.niches) }))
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
    const byNiche = new Map<string, LeadWithCompany[]>(f.niches.map((n) => [n, []]));
    for (const { l, niche } of inScope) {
      const code = facts.get(l.id);
      if (code) excluded[code] = (excluded[code] ?? 0) + 1;
      else if (byNiche.get(niche!)!.length < cfg.per_niche_limit) byNiche.get(niche!)!.push(l);
    }
    return {
      niches: [...byNiche].map(([niche, ls]) => ({
        niche,
        leads: ls.map((l) => ({
          lead_id: l.id,
          company_name: companyName(l, now),
          score: l.company.score,
          status: l.status,
          gaps: gapsOf(this.signals(l.company)),
        })),
      })),
      excluded,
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
          sendWindows: cfg.send_windows as Prisma.InputJsonValue,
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
        payload: { channel: c.channel, send_mode: c.sendMode, daily_cap: c.dailyCap, niches: cfg.filters.niches },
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
          phone: companyFresh(r.lead.company, now) ? r.lead.company.normalizedPhone : null,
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
    const picked = sel.niches.flatMap((n) => n.leads.map((l) => ({ leadId: l.lead_id, niche: n.niche })));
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
        { jobId: `campaign-drafts-${c.id}-${now.getTime()}` },
      );
    }
    return {
      status: 'DRAFTS_QUEUED' as const,
      selected: created,
      pending,
      by_niche: sel.niches.map((n) => ({ niche: n.niche, count: n.leads.length })),
      excluded: sel.excluded,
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
    const pending = await this.db.campaignLead.findMany({
      where: { organizationId, campaignId, status: 'PENDING_DRAFT' },
      include: { lead: { include: { company: true, importedFromRun: { select: { segment: true, city: true } } } } },
      orderBy: { createdAt: 'asc' },
    });
    const now = new Date();
    let aiUp = true;
    let done = 0;
    for (const [index, row] of pending.entries()) {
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
            await this.recordRun(organizationId, input, out, 'SUCCEEDED', null, out.latency_ms ?? Date.now() - started)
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
    return this.db.$transaction(async (tx) => {
      const updated = await tx.campaignLead.update({ where: { id: row.id }, data });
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
        payload: { campaign_id: c.id },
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
          if (!(await hasValidPermission(tx, actor.organizationId, lead.id, c.channel))) {
            const p = await tx.contactPermission.create({
              data: {
                organizationId: actor.organizationId,
                leadId: lead.id,
                channel: c.channel,
                normalizedContact: lead.company.normalizedPhone!,
                legalBasis: 'LEGITIMATE_INTEREST',
                evidence:
                  `Campanha "${c.name}" (${c.id}): ${b.legal_basis.justification}. Opção de sair na mensagem.`.slice(
                    0,
                    2000,
                  ),
                evidenceType: 'CAMPAIGN_B2B_LEGITIMATE_INTEREST',
                recordedByUserId: actor.userId,
              },
            });
            await this.audit.record(tx, {
              organizationId: actor.organizationId,
              actorUserId: actor.userId,
              action: 'contact_permission.granted',
              targetType: 'contact_permission',
              targetId: p.id,
              payload: { lead_id: lead.id, channel: c.channel, legal_basis: 'LEGITIMATE_INTEREST', campaign_id: c.id },
            });
          }
          // FSM: NEW → RESEARCHED → QUALIFIED (exige score) → CONTACT_ALLOWED (exige permissão), como o aprovador.
          const path: LeadStatus[] = ['RESEARCHED', 'QUALIFIED', 'CONTACT_ALLOWED'];
          const user = { kind: 'USER' as const, role: actor.role, userId: actor.userId };
          for (const to of path.slice(Math.max(0, path.indexOf(lead.status) + 1))) {
            await this.leads.transition(
              {
                organizationId: actor.organizationId,
                leadId: lead.id,
                to,
                actor: user,
                reason: `aprovado na campanha ${c.name}`,
              },
              tx,
            );
          }
          await tx.campaignLead.update({
            where: { id: row.id },
            data: { status: 'APPROVED', approvedAt: now, approvedByUserId: actor.userId, failureCode: null },
          });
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
    const sentToday = await this.db.campaignLead.count({
      where: { campaignId: c.id, status: 'SENT', sentAt: { gte: startOfLocalDay(now, org.timezone) } },
    });
    if (sentToday >= c.dailyCap) throw new AppError(409, 'DAILY_CAP_REACHED', `Teto diário de ${c.dailyCap} atingido.`);
    await this.db.$transaction(async (tx) => {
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
      await tx.campaignLead.update({
        where: { id: row.id },
        data: { status: 'SENT', sentAt: now, sentManually: true },
      });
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
      if ((await this.redis.set(lockKey, '1', 'EX', SEND_LOCK_S, 'NX')) !== 'OK') continue;
      try {
        for (const c of campaigns.filter((x) => x.organizationId === orgId)) {
          const r = await this.trySend(c, c.organization.timezone, now);
          if (r) {
            sent.push(r);
            break;
          }
        }
      } finally {
        await this.redis.del(lockKey).catch(() => undefined);
      }
    }
    return sent;
  }

  private async trySend(c: Campaign, tz: string, now: Date): Promise<string | null> {
    const dayStart = startOfLocalDay(now, tz);
    const since = c.resumedAt && c.resumedAt > dayStart ? c.resumedAt : dayStart;
    const [sentToday, lastOrg, failed, optOuts] = await Promise.all([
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
    ]);
    const plan = planSend({
      now,
      tz,
      windows: c.sendWindows as unknown as SendWindow[],
      dailyCap: c.dailyCap,
      minIntervalSeconds: c.minIntervalSeconds,
      sentTodayAt: sentToday.map((s) => s.sentAt!),
      lastOrgSendAt: lastOrg?.sentAt ?? null,
      failuresToday: failed.filter((f) => isCountedFailure(f.failureCode)).length + optOuts,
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
    return this.sendOne(c, next, now);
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
      await finish({ status: 'FAILED', failureCode: errCode }, 'campaign_lead.send_failed', { code: errCode });
      logger.event('warn', 'campaign_send_failed', { campaignId: c.id, campaignLeadId: row.id, code: errCode });
      if (errCode === 'CHANNEL_NOT_CONNECTED') await this.autoPause(c, 'WHATSAPP_DISCONNECTED');
      return null;
    }
  }
}
