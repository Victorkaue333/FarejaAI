import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Module,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import type { Campaign, CampaignFollowup, Prisma } from '@fareja/database';
import type Redis from 'ioredis';
import { z } from 'zod';

import { AppError, notFound } from '../../common/errors';
import { UuidParam, zp } from '../../common/http';
import { logger } from '../../common/logger';
import { PRISMA, REDIS, type Db } from '../../infra/infra.module';
import { isOsmPlace } from '../../infra/osm/osm-places.client';
import { AuditService } from '../audit/audit.module';
import { type Actor, CurrentActor, MinRole } from '../auth/auth.decorators';
import {
  BLOCKING_NOTES,
  type DraftNote,
  localClock,
  planSend,
  type SendWindow,
  startOfLocalDay,
  validateOutreachDraft,
} from '../campaigns/campaign-rules';
import { isSuppressed } from '../compliance/suppression';
import { parseCommercialCatalog } from '../conversations/commercial-guardrails';
import { ConversationsModule } from '../conversations/conversations.module';
import { ConversationsService } from '../conversations/conversations.service';
import { WhatsAppGatewayChannel } from '../conversations/whatsapp/whatsapp-gateway.channel';
import { WhatsAppModule } from '../conversations/whatsapp/whatsapp.module';
import {
  type FollowupCancel,
  followupCancelReason,
  followupSends,
  followupTemplate,
  isFollowupDue,
  latest,
  MAX_FOLLOWUP_AGE_DAYS,
} from './followup-rules';

export const FollowupSettingsBody = z.strictObject({ after_business_days: z.number().int().min(0).max(10) });
export const FollowupApprovalBody = z.strictObject({ followup_ids: z.array(z.uuid()).min(1).max(100) });
export const FollowupPatchBody = z.strictObject({ text: z.string().trim().min(10).max(2000) });
const ListQuery = z.object({ campaign_id: z.uuid().optional() });

/** Resposta de verdade do lead (exclui avisos SYSTEM como "Reagiu com 👍"). */
export const CONTACT_REPLY = { direction: 'INBOUND', authorKind: 'CONTACT' } as const;
const STALE_SENDING_MS = 10 * 60_000;
/** Mesma trava do envio da campanha: um número = um envio por vez (campanha e follow-up não se atropelam). */
const sendLockKey = (orgId: string) => `campaign:send-lock:${orgId}`;
const SEND_LOCK_S = 120;
const DAY_MS = 86_400_000;

/** O mínimo para revalidar: item da 1ª mensagem, lead e estado da campanha. */
type FactsKey = Pick<CampaignFollowup, 'organizationId' | 'leadId' | 'campaignLeadId'>;

const view = (f: CampaignFollowup, companyName: string | null) => ({
  id: f.id,
  campaign_id: f.campaignId,
  campaign_lead_id: f.campaignLeadId,
  lead_id: f.leadId,
  company_name: companyName,
  status: f.status,
  text: f.editedText ?? f.draftText,
  draft_source: f.draftSource,
  needs_review: f.needsReview,
  review_notes: f.reviewNotes,
  due_on: f.dueOn,
  approved_at: f.approvedAt?.toISOString() ?? null,
  sent_at: f.sentAt?.toISOString() ?? null,
  failure_code: f.failureCode,
  cancel_reason: f.cancelReason,
  created_at: f.createdAt.toISOString(),
});

/**
 * Follow-up de campanha (FR-CAMP-004): item ENVIADO sem resposta depois de N dias úteis (fuso da organização)
 * ganha UM rascunho curto e diferente da 1ª mensagem; humano aprova (em lote, se quiser); o envio passa pelo
 * agendador da campanha (janelas, intervalo e teto diário, contando os follow-ups) e pelo caminho de envio de
 * sempre (política + autorização assinada). Cancela se o lead responder, sair, for para humano ou mudar de estado.
 */
@Injectable()
export class FollowupsService {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly conversations: ConversationsService,
    private readonly whatsapp: WhatsAppGatewayChannel,
    private readonly audit: AuditService,
  ) {}

  // --- configuração por campanha ---

  private async campaign(organizationId: string, id: string) {
    const c = await this.db.campaign.findFirst({ where: { id, organizationId } });
    if (!c) throw notFound('Campanha');
    return c;
  }

  async getSettings(actor: Actor, campaignId: string) {
    const c = await this.campaign(actor.organizationId, campaignId);
    return { campaign_id: c.id, after_business_days: c.followupAfterBusinessDays };
  }

  async putSettings(actor: Actor, campaignId: string, b: z.infer<typeof FollowupSettingsBody>) {
    await this.campaign(actor.organizationId, campaignId);
    await this.db.$transaction(async (tx) => {
      await tx.campaign.update({
        where: { id: campaignId },
        data: { followupAfterBusinessDays: b.after_business_days },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'campaign.followup_settings_updated',
        targetType: 'campaign',
        targetId: campaignId,
        payload: { after_business_days: b.after_business_days },
      });
    });
    return this.getSettings(actor, campaignId);
  }

  // --- lista do dia, edição, descarte, aprovação ---

  async list(actor: Actor, campaignId?: string, now = new Date()) {
    const org = await this.db.organization.findUniqueOrThrow({ where: { id: actor.organizationId } });
    const dayStart = startOfLocalDay(now, org.timezone);
    const rows = await this.db.campaignFollowup.findMany({
      where: {
        organizationId: actor.organizationId,
        ...(campaignId ? { campaignId } : {}),
        OR: [{ status: { in: ['DRAFTED', 'APPROVED'] } }, { updatedAt: { gte: dayStart } }],
      },
      include: { campaignLead: { include: { lead: { include: { company: true } } } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    return {
      items: rows.map((r) => {
        const l = r.campaignLead.lead;
        return view(r, l.confirmedName ?? (this.fresh(l.company, now) ? l.company.displayName : null));
      }),
    };
  }

  private fresh(c: { placeId: string | null; expiresAt: Date | null }, now: Date) {
    return isOsmPlace(c.placeId) || !c.expiresAt || c.expiresAt > now;
  }

  private async row(organizationId: string, id: string) {
    const f = await this.db.campaignFollowup.findFirst({ where: { id, organizationId } });
    if (!f) throw notFound('Follow-up');
    return f;
  }

  async patch(actor: Actor, id: string, b: z.infer<typeof FollowupPatchBody>) {
    const f = await this.row(actor.organizationId, id);
    if (f.status !== 'DRAFTED') throw new AppError(409, 'FOLLOWUP_NOT_EDITABLE', 'Só rascunho pode ser editado.');
    const notes = await this.validate(actor.organizationId, b.text, f.approvedByUserId ?? actor.userId);
    const { count } = await this.db.campaignFollowup.updateMany({
      where: { id, status: 'DRAFTED' },
      data: { editedText: b.text, needsReview: true, reviewNotes: notes },
    });
    if (count === 0) throw new AppError(409, 'FOLLOWUP_NOT_EDITABLE', 'Só rascunho pode ser editado.');
    return { id, text: b.text, review_notes: notes };
  }

  async discard(actor: Actor, id: string) {
    const { count } = await this.db.$transaction(async (tx) => {
      const r = await tx.campaignFollowup.updateMany({
        where: { id, organizationId: actor.organizationId, status: { in: ['DRAFTED', 'APPROVED'] }, failureCode: null },
        data: { status: 'DISCARDED' },
      });
      if (r.count > 0)
        await this.audit.record(tx, {
          organizationId: actor.organizationId,
          actorUserId: actor.userId,
          action: 'campaign_followup.discarded',
          targetType: 'campaign_followup',
          targetId: id,
        });
      return r;
    });
    if (count === 0)
      throw new AppError(409, 'FOLLOWUP_NOT_DISCARDABLE', 'Follow-up já enviado, em envio ou encerrado.');
    return { id, status: 'DISCARDED' };
  }

  /** Aprovação humana (em lote): texto sem bloqueios e fatos revalidados agora; o resto volta com o motivo. */
  async approve(actor: Actor, b: z.infer<typeof FollowupApprovalBody>, now = new Date()) {
    const rows = await this.db.campaignFollowup.findMany({
      where: { id: { in: b.followup_ids }, organizationId: actor.organizationId },
    });
    const approved: string[] = [];
    const skipped: { id: string; reason: string }[] = [];
    for (const id of b.followup_ids.filter((x) => !rows.some((r) => r.id === x)))
      skipped.push({ id, reason: 'NOT_FOUND' });
    for (const r of rows) {
      if (r.status !== 'DRAFTED') {
        skipped.push({ id: r.id, reason: `STATUS_${r.status}` });
        continue;
      }
      const notes = await this.validate(actor.organizationId, r.editedText ?? r.draftText, actor.userId);
      const blocking = notes.find((n) => BLOCKING_NOTES.has(n as DraftNote));
      if (blocking) {
        skipped.push({ id: r.id, reason: blocking });
        continue;
      }
      const cancel = await this.cancelReason(r, now);
      if (cancel) {
        await this.cancel(r, cancel);
        skipped.push({ id: r.id, reason: cancel });
        continue;
      }
      await this.db.$transaction(async (tx) => {
        const u = await tx.campaignFollowup.updateMany({
          where: { id: r.id, status: 'DRAFTED' },
          data: { status: 'APPROVED', approvedAt: now, approvedByUserId: actor.userId, reviewNotes: notes },
        });
        if (u.count === 0) return;
        approved.push(r.id);
        await this.audit.record(tx, {
          organizationId: actor.organizationId,
          actorUserId: actor.userId,
          action: 'campaign_followup.approved',
          targetType: 'campaign_followup',
          targetId: r.id,
          payload: { campaign_id: r.campaignId, lead_id: r.leadId },
        });
      });
    }
    return { approved, skipped };
  }

  private async validate(organizationId: string, text: string, signerUserId: string) {
    const [settings, user, org] = await Promise.all([
      this.db.appSettings.findUnique({ where: { organizationId } }),
      this.db.user.findUnique({ where: { id: signerUserId }, select: { displayName: true } }),
      this.db.organization.findUniqueOrThrow({ where: { id: organizationId } }),
    ]);
    const catalog = parseCommercialCatalog(settings?.serviceCatalog).catalog;
    const first = user?.displayName.trim().split(/\s+/)[0] ?? null;
    return validateOutreachDraft(text, catalog, first, [org.commercialName, org.name]).notes;
  }

  // --- fatos e cancelamento ---

  private async cancelReason(r: FactsKey, now: Date): Promise<FollowupCancel | null> {
    const first = await this.db.campaignLead.findUniqueOrThrow({
      where: { id: r.campaignLeadId },
      include: { campaign: { select: { status: true } } },
    });
    const lead = await this.db.lead.findFirstOrThrow({ where: { id: r.leadId, organizationId: r.organizationId } });
    const since = first.sentAt ?? now;
    const msgWhere = {
      organizationId: r.organizationId,
      conversation: { leadId: r.leadId },
      createdAt: { gte: since },
    };
    const [suppressed, replied, outbound, conv] = await Promise.all([
      isSuppressed(this.db, r.organizationId, { companyId: lead.companyId, leadId: lead.id }),
      // Só mensagem do contato conta como resposta: reação/apagamento entram como INBOUND SYSTEM (aviso).
      this.db.message.count({ where: { ...msgWhere, ...CONTACT_REPLY } }),
      this.db.message.count({
        where: {
          ...msgWhere,
          direction: 'OUTBOUND',
          status: { notIn: ['FAILED', 'DRAFT'] },
          ...(first.messageId ? { id: { not: first.messageId } } : {}),
        },
      }),
      this.db.conversation.findFirst({
        where: { organizationId: r.organizationId, leadId: r.leadId },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        select: { state: true },
      }),
    ]);
    return followupCancelReason({
      leadStatus: lead.status,
      suppressed,
      replied: replied > 0,
      conversationState: conv?.state ?? null,
      outboundAfterFirst: outbound,
      campaignStatus: first.campaign.status,
    });
  }

  private async cancel(r: CampaignFollowup, reason: FollowupCancel) {
    await this.db.$transaction(async (tx) => {
      const u = await tx.campaignFollowup.updateMany({
        where: { id: r.id, status: { in: ['DRAFTED', 'APPROVED'] } },
        data: { status: 'CANCELLED', cancelReason: reason, failureCode: null },
      });
      if (u.count > 0)
        await this.audit.record(tx, {
          organizationId: r.organizationId,
          actorUserId: null,
          action: 'campaign_followup.cancelled',
          targetType: 'campaign_followup',
          targetId: r.id,
          payload: { reason, campaign_id: r.campaignId, lead_id: r.leadId },
        });
    });
  }

  // --- worker: geração e limpeza (a cada poucos minutos) ---

  /** Gera os rascunhos vencidos e cancela os pendentes que perderam o sentido. Idempotente. */
  async maintain(now = new Date()) {
    const pending = await this.db.campaignFollowup.findMany({
      where: { status: { in: ['DRAFTED', 'APPROVED'] }, failureCode: null },
      take: 500,
    });
    for (const r of pending) {
      const reason = await this.cancelReason(r, now);
      if (reason) await this.cancel(r, reason);
    }
    return { drafted: await this.generateDue(now), checked: pending.length };
  }

  async generateDue(now = new Date()) {
    const due = await this.db.campaignLead.findMany({
      where: {
        status: 'SENT',
        sentManually: false,
        sentAt: {
          gte: new Date(now.getTime() - MAX_FOLLOWUP_AGE_DAYS * DAY_MS),
          lte: new Date(now.getTime() - DAY_MS),
        },
        followup: { is: null },
        lead: { status: 'CONTACTED' },
        campaign: { followupAfterBusinessDays: { gt: 0 }, sendMode: 'AUTO', status: { in: ['SCHEDULED', 'RUNNING'] } },
      },
      include: {
        campaign: { include: { organization: true } },
        lead: { include: { company: true } },
      },
      orderBy: { sentAt: 'asc' },
      take: 200,
    });
    let drafted = 0;
    for (const row of due) {
      const org = row.campaign.organization;
      const todayKey = localClock(now, org.timezone).dateKey;
      if (
        !isFollowupDue(localClock(row.sentAt!, org.timezone).dateKey, todayKey, row.campaign.followupAfterBusinessDays)
      )
        continue;
      const blocked = await this.cancelReason({ ...row, campaignLeadId: row.id }, now);
      if (blocked) continue;
      const signer = await this.db.user.findUnique({
        where: { id: row.approvedByUserId! },
        select: { displayName: true },
      });
      const senderName = signer?.displayName.trim().split(/\s+/)[0] ?? 'Equipe';
      const l = row.lead;
      // shortcut: o ai_engine não tem rota de follow-up; sempre modelo com variação, marcado para revisão.
      // Trocar por IA local quando existir /v1/followup-draft (pedido ao dono do ai_engine).
      const text = followupTemplate({
        leadId: l.id,
        companyName: l.confirmedName ?? (this.fresh(l.company, now) ? l.company.displayName : null),
        senderName,
        senderCompany: org.commercialName ?? org.name,
      });
      const notes = await this.validate(org.id, text, row.approvedByUserId!);
      const { count } = await this.db.campaignFollowup.createMany({
        data: [
          {
            organizationId: org.id,
            campaignId: row.campaignId,
            campaignLeadId: row.id,
            leadId: row.leadId,
            draftText: text,
            draftSource: 'TEMPLATE',
            needsReview: true,
            reviewNotes: ['TEMPLATE', ...notes],
            dueOn: todayKey,
          },
        ],
        skipDuplicates: true,
      });
      drafted += count;
    }
    if (drafted) logger.event('info', 'campaign_followups_drafted', { count: drafted });
    return drafted;
  }

  // --- worker: envio (mesmo agendador da campanha) ---

  async tick(now = new Date()) {
    await this.db.campaignFollowup.updateMany({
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
        id: {
          in: (
            await this.db.campaignFollowup.findMany({
              where: { status: 'APPROVED', failureCode: null },
              select: { campaignId: true },
              distinct: ['campaignId'],
            })
          ).map((r) => r.campaignId),
        },
      },
      include: { organization: { select: { timezone: true } } },
    });
    const sent: string[] = [];
    for (const orgId of new Set(campaigns.map((c) => c.organizationId))) {
      if ((await this.redis.set(sendLockKey(orgId), '1', 'EX', SEND_LOCK_S, 'NX')) !== 'OK') continue;
      try {
        for (const c of campaigns.filter((x) => x.organizationId === orgId)) {
          const r = await this.trySend(c, c.organization.timezone, now);
          if (r) {
            sent.push(r);
            break;
          }
        }
      } finally {
        await this.redis.del(sendLockKey(orgId)).catch(() => undefined);
      }
    }
    return sent;
  }

  private async trySend(c: Campaign, tz: string, now: Date): Promise<string | null> {
    const dayStart = startOfLocalDay(now, tz);
    const [firstToday, lastFirst, fu, failures] = await Promise.all([
      this.db.campaignLead.findMany({
        where: { campaignId: c.id, status: 'SENT', sentAt: { gte: dayStart } },
        select: { sentAt: true },
      }),
      this.db.campaignLead.findFirst({
        where: { organizationId: c.organizationId, sentAt: { not: null } },
        orderBy: { sentAt: 'desc' },
        select: { sentAt: true },
      }),
      followupSends(this.db, c.organizationId, c.id, dayStart),
      this.db.campaignFollowup.count({ where: { campaignId: c.id, status: 'FAILED', updatedAt: { gte: dayStart } } }),
    ]);
    const plan = planSend({
      now,
      tz,
      windows: c.sendWindows as unknown as SendWindow[],
      dailyCap: c.dailyCap,
      minIntervalSeconds: c.minIntervalSeconds,
      sentTodayAt: [...firstToday.map((s) => s.sentAt!), ...fu.todayAt],
      lastOrgSendAt: latest(lastFirst?.sentAt ?? null, fu.lastOrgAt),
      failuresToday: failures,
      maxDailyFailures: c.maxDailyFailures,
    });
    // Falhas demais: follow-ups param por hoje; pausar a campanha continua com o agendador da campanha.
    if (plan.action !== 'SEND') return null;
    if (c.channel !== this.conversations.channelFor(c.organizationId)) return null;
    if (c.channel === 'WHATSAPP' && (await this.whatsapp.status(c.organizationId)).connection !== 'connected')
      return null;
    const next = await this.db.campaignFollowup.findFirst({
      where: { campaignId: c.id, status: 'APPROVED', failureCode: null },
      orderBy: [{ approvedAt: 'asc' }, { id: 'asc' }],
    });
    if (!next) return null;
    const claimed = await this.db.campaignFollowup.updateMany({
      where: { id: next.id, status: 'APPROVED', failureCode: null },
      data: { failureCode: 'SENDING' },
    });
    if (claimed.count === 0) return null;
    return this.sendOne(c, next, now);
  }

  private async sendOne(c: Campaign, f: CampaignFollowup, now: Date): Promise<string | null> {
    const finish = (
      data: Prisma.CampaignFollowupUncheckedUpdateManyInput,
      action: string,
      payload: Prisma.InputJsonObject,
    ) =>
      this.db.$transaction(async (tx) => {
        await tx.campaignFollowup.updateMany({ where: { id: f.id, failureCode: 'SENDING' }, data });
        await this.audit.record(tx, {
          organizationId: c.organizationId,
          actorUserId: null,
          action,
          targetType: 'campaign_followup',
          targetId: f.id,
          payload: { campaign_id: c.id, lead_id: f.leadId, ...payload },
        });
      });
    // Revalidação no momento do envio: resposta, opt-out, humano, estado do lead, outra mensagem já enviada.
    const reason = await this.cancelReason(f, now);
    if (reason) {
      await finish({ status: 'CANCELLED', cancelReason: reason, failureCode: null }, 'campaign_followup.cancelled', {
        reason,
      });
      return null;
    }
    try {
      const m = await this.conversations.sendCampaignMessage({
        organizationId: c.organizationId,
        leadId: f.leadId,
        approverUserId: f.approvedByUserId!,
        text: f.editedText ?? f.draftText,
      });
      await finish({ status: 'SENT', sentAt: now, messageId: m.id, failureCode: null }, 'campaign_followup.sent', {
        message_id: m.id,
      });
      return f.id;
    } catch (err) {
      const code = err instanceof AppError ? err.code : 'SEND_ERROR';
      await finish({ status: 'FAILED', failureCode: code }, 'campaign_followup.send_failed', { code });
      logger.event('warn', 'campaign_followup_send_failed', { campaignId: c.id, followupId: f.id, code });
      return null;
    }
  }
}

/** Follow-ups (FR-CAMP-004). GET: viewer. Editar, descartar e configurar: sales. Aprovar: admin. */
@Controller()
export class FollowupsController {
  constructor(private readonly followups: FollowupsService) {}

  @Get('followups')
  list(@CurrentActor() actor: Actor, @Query(zp(ListQuery)) q: z.infer<typeof ListQuery>) {
    return this.followups.list(actor, q.campaign_id);
  }

  @MinRole('admin')
  @Post('followups/approval')
  @HttpCode(200)
  approve(@CurrentActor() actor: Actor, @Body(zp(FollowupApprovalBody)) b: z.infer<typeof FollowupApprovalBody>) {
    return this.followups.approve(actor, b);
  }

  @Patch('followups/:followupId')
  patch(
    @CurrentActor() actor: Actor,
    @Param('followupId', UuidParam) id: string,
    @Body(zp(FollowupPatchBody)) b: z.infer<typeof FollowupPatchBody>,
  ) {
    return this.followups.patch(actor, id, b);
  }

  @Post('followups/:followupId/discard')
  @HttpCode(200)
  discard(@CurrentActor() actor: Actor, @Param('followupId', UuidParam) id: string) {
    return this.followups.discard(actor, id);
  }

  @Get('campaigns/:campaignId/followup-settings')
  getSettings(@CurrentActor() actor: Actor, @Param('campaignId', UuidParam) id: string) {
    return this.followups.getSettings(actor, id);
  }

  @Put('campaigns/:campaignId/followup-settings')
  putSettings(
    @CurrentActor() actor: Actor,
    @Param('campaignId', UuidParam) id: string,
    @Body(zp(FollowupSettingsBody)) b: z.infer<typeof FollowupSettingsBody>,
  ) {
    return this.followups.putSettings(actor, id, b);
  }
}

@Module({
  imports: [ConversationsModule, WhatsAppModule],
  controllers: [FollowupsController],
  providers: [FollowupsService],
  exports: [FollowupsService],
})
export class FollowupsModule {}
