import { randomUUID } from 'node:crypto';

import { Body, Controller, Get, HttpCode, Inject, Injectable, Module, OnModuleInit, Post, Put } from '@nestjs/common';
import { z } from 'zod';

import { AppError } from '../../common/errors';
import { zp } from '../../common/http';
import { logger } from '../../common/logger';
import { APP_CONFIG, type AppConfig } from '../../config/env';
import { PRISMA, type Db } from '../../infra/infra.module';
import { isOsmPlace } from '../../infra/osm/osm-places.client';
import { type DomainEventMessage, JobRegistry } from '../../infra/queue/queue.module';
import { AuditService } from '../audit/audit.module';
import { type Actor, CurrentActor, MinRole } from '../auth/auth.decorators';
import { startOfLocalDay } from '../campaigns/campaign-rules';
import { WhatsAppModule } from '../conversations/whatsapp/whatsapp.module';
import { NotificationsService } from '../notifications/notifications.module';
import {
  ALERT_EVENTS,
  ALERT_REASON,
  type AlertKind,
  alertKindFor,
  alertText,
  gateAlert,
  isAlertPhone,
} from './alert-rules';
import { InternalAlertSender } from './internal-alert';

export const AlertSettingsBody = z.strictObject({
  phone_e164: z
    .string()
    .trim()
    .refine(isAlertPhone, 'celular BR em E.164: +55, DDD e 9 dígitos (ex.: +5511987654321)')
    .nullable(),
  events: z.array(z.enum(ALERT_EVENTS)).max(ALERT_EVENTS.length),
});

/** Handoff já põe a conversa no sino: o alerta não repete a notificação. */
const BELL_ALREADY = new Set<AlertKind>(['PURCHASE_INTENT', 'HUMAN_REQUESTED']);
/** Saiu ou pode ter saído pelo WhatsApp (conta no teto do dia). */
const WA_STATUSES = ['SENDING', 'SENT', 'OUTCOME_UNKNOWN'];

export type AlertOutcome =
  'SENT' | 'FAILED' | 'OUTCOME_UNKNOWN' | 'BELL_ONLY' | 'RATE_LIMITED' | 'DISABLED' | 'NO_PHONE' | 'DUPLICATE';

interface AlertTarget {
  conversationId: string | null;
  leadId: string | null;
}

/**
 * Alertas no WhatsApp pessoal do dono (decisão do Victor, 2026-11-21). Consumidor de eventos de domínio
 * (handoff de compra/pessoa, lead de campanha respondeu, proposta aceita): manda só empresa + motivo + link,
 * no máximo 1 por conversa/evento a cada 30 min e ALERTS_PER_DAY por dia; WhatsApp fora = só no sino.
 */
@Injectable()
export class AlertsService implements OnModuleInit {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly sender: InternalAlertSender,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit() {
    for (const type of ['handoff.created', 'lead.status_changed', 'proposal.accepted'])
      this.registry.onEvent(type, (e) => this.onEvent(e));
  }

  async getSettings(actor: Actor) {
    const s = await this.db.alertSettings.findUnique({ where: { organizationId: actor.organizationId } });
    return {
      phone_e164: s?.phoneE164 ?? null,
      events: s?.events ?? [...ALERT_EVENTS],
      updated_at: s?.updatedAt.toISOString() ?? null,
    };
  }

  async putSettings(actor: Actor, b: z.infer<typeof AlertSettingsBody>) {
    const data = { phoneE164: b.phone_e164, events: [...new Set(b.events)], updatedByUserId: actor.userId };
    await this.db.$transaction(async (tx) => {
      await tx.alertSettings.upsert({
        where: { organizationId: actor.organizationId },
        create: { organizationId: actor.organizationId, ...data },
        update: data,
      });
      // Número pessoal fora da auditoria (dado pessoal desnecessário): só se há número.
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'alert_settings.updated',
        targetType: 'organization',
        targetId: actor.organizationId,
        payload: { phone_set: b.phone_e164 !== null, events: data.events },
      });
    });
    return this.getSettings(actor);
  }

  async test(actor: Actor) {
    const s = await this.db.alertSettings.findUnique({ where: { organizationId: actor.organizationId } });
    if (!s?.phoneE164) throw new AppError(422, 'ALERT_PHONE_MISSING', 'Salve o número pessoal antes de testar.');
    return {
      status: await this.dispatch(
        actor.organizationId,
        'TEST',
        { conversationId: null, leadId: null },
        `test:${randomUUID()}`,
      ),
    };
  }

  /** Falha aqui só é registrada: alerta nunca trava a fila de eventos (e nunca reenvia). */
  async onEvent(e: DomainEventMessage) {
    const kind = alertKindFor(e.eventType, e.payload);
    if (!kind) return;
    try {
      const target = await this.targetFor(e, kind);
      if (target) await this.dispatch(e.organizationId, kind, target, e.id);
    } catch (err) {
      logger.event('warn', 'owner_alert_failed', { eventId: e.id, kind, error: (err as Error).message });
    }
  }

  private async targetFor(e: DomainEventMessage, kind: AlertKind): Promise<AlertTarget | null> {
    if (kind === 'PURCHASE_INTENT' || kind === 'HUMAN_REQUESTED') {
      const conv = await this.db.conversation.findFirst({
        where: { id: e.aggregateId, organizationId: e.organizationId },
        select: { id: true, leadId: true },
      });
      return conv && { conversationId: conv.id, leadId: conv.leadId };
    }
    const leadId = kind === 'CAMPAIGN_REPLY' ? e.aggregateId : (e.payload as { lead_id?: string } | null)?.lead_id;
    if (!leadId) return null;
    // Só lead que recebeu mensagem de campanha conta como "lead de campanha respondeu".
    if (
      kind === 'CAMPAIGN_REPLY' &&
      (await this.db.campaignLead.count({ where: { organizationId: e.organizationId, leadId, status: 'SENT' } })) === 0
    )
      return null;
    const conv = await this.db.conversation.findFirst({
      where: { organizationId: e.organizationId, leadId },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });
    return { conversationId: conv?.id ?? null, leadId };
  }

  /** Nome para o alerta: confirmado pelo humano; da Google só enquanto vigente; senão o nome do WhatsApp. */
  private async companyName(organizationId: string, t: AlertTarget) {
    if (!t.leadId) return null;
    const lead = await this.db.lead.findFirst({
      where: { id: t.leadId, organizationId },
      select: { confirmedName: true, company: { select: { displayName: true, placeId: true, expiresAt: true } } },
    });
    if (!lead) return null;
    const c = lead.company;
    const fresh = isOsmPlace(c.placeId) || !c.expiresAt || c.expiresAt > new Date();
    const name = lead.confirmedName ?? (fresh ? c.displayName : null);
    if (name || !t.conversationId) return name;
    return (
      (await this.db.conversation.findUnique({ where: { id: t.conversationId }, select: { contactName: true } }))
        ?.contactName ?? null
    );
  }

  private link(kind: AlertKind, t: AlertTarget) {
    const base = this.config.WEB_ORIGIN.replace(/\/$/, '');
    if (kind === 'TEST') return `${base}/configuracoes?tab=alertas`;
    if (t.conversationId) return `${base}/conversas?c=${t.conversationId}`;
    return `${base}/crm?lead=${t.leadId}`;
  }

  async dispatch(organizationId: string, kind: AlertKind, t: AlertTarget, sourceKey: string): Promise<AlertOutcome> {
    const [settings, org] = await Promise.all([
      this.db.alertSettings.findUnique({ where: { organizationId } }),
      this.db.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { timezone: true } }),
    ]);
    const now = new Date();
    const sameKey =
      kind === 'TEST' || t.conversationId
        ? { organizationId, event: kind, ...(kind === 'TEST' ? {} : { conversationId: t.conversationId }) }
        : null;
    const [last, whatsappToday] = await Promise.all([
      sameKey
        ? this.db.alertDelivery.findFirst({
            where: { ...sameKey, status: { not: 'RATE_LIMITED' } },
            orderBy: { createdAt: 'desc' },
            select: { createdAt: true },
          })
        : null,
      this.db.alertDelivery.count({
        where: { organizationId, status: { in: WA_STATUSES }, createdAt: { gte: startOfLocalDay(now, org.timezone) } },
      }),
    ]);
    const input = {
      kind,
      enabledEvents: settings?.events ?? [...ALERT_EVENTS],
      phone: settings?.phoneE164 ?? null,
      now,
      lastSameKeyAt: last?.createdAt ?? null,
      whatsappToday,
      whatsappConnected: true,
    };
    const pre = gateAlert(input);
    // Status do gateway só é consultado quando o alerta de fato sairia.
    const gate =
      pre.action === 'SEND'
        ? gateAlert({ ...input, whatsappConnected: await this.sender.connected(organizationId) })
        : pre;
    if (gate.action === 'SKIP') return gate.reason;

    const id = randomUUID();
    const status =
      gate.action === 'SEND'
        ? 'SENDING'
        : gate.action === 'RATE_LIMITED' && gate.reason === 'SAME_CONVERSATION'
          ? 'RATE_LIMITED'
          : 'BELL_ONLY';
    const { count } = await this.db.alertDelivery.createMany({
      data: [{ id, organizationId, event: kind, conversationId: t.conversationId, sourceKey, status }],
      skipDuplicates: true,
    });
    if (count === 0) return 'DUPLICATE';
    if (status === 'RATE_LIMITED') return 'RATE_LIMITED';
    if (status === 'BELL_ONLY') {
      await this.bell(organizationId, kind, t);
      return 'BELL_ONLY';
    }

    const text = alertText(kind, await this.companyName(organizationId, t), this.link(kind, t));
    const r = await this.sender.send(organizationId, id, settings!.phoneE164!, text);
    await this.db.alertDelivery.update({
      where: { id },
      data:
        r.status === 'SENT'
          ? { status: 'SENT', externalMessageId: r.externalMessageId }
          : { status: r.status, failureCode: r.code },
    });
    // Não saiu (ou não se sabe): o dono ainda fica sabendo pelo sino.
    if (r.status !== 'SENT') await this.bell(organizationId, kind, t);
    return r.status;
  }

  private async bell(organizationId: string, kind: AlertKind, t: AlertTarget) {
    if (BELL_ALREADY.has(kind)) return;
    await this.db.$transaction((tx) =>
      this.notifications.notify(tx, {
        organizationId,
        type: 'OWNER_ALERT',
        ...(t.conversationId
          ? { resourceType: 'conversation', resourceId: t.conversationId }
          : t.leadId
            ? { resourceType: 'lead', resourceId: t.leadId }
            : {}),
        payload: { event: kind, reason: kind === 'TEST' ? 'Alerta de teste' : `Lead ${ALERT_REASON[kind]}` },
        roles: ['owner', 'admin'],
      }),
    );
  }
}

/** Configurações → Alertas (SCR-075). Só owner/admin leem e alteram (o número é pessoal). */
@MinRole('admin')
@Controller('alerts')
export class AlertsController {
  constructor(private readonly alerts: AlertsService) {}

  @Get('settings')
  get(@CurrentActor() actor: Actor) {
    return this.alerts.getSettings(actor);
  }

  @Put('settings')
  put(@CurrentActor() actor: Actor, @Body(zp(AlertSettingsBody)) b: z.infer<typeof AlertSettingsBody>) {
    return this.alerts.putSettings(actor, b);
  }

  @Post('test')
  @HttpCode(200)
  test(@CurrentActor() actor: Actor) {
    return this.alerts.test(actor);
  }
}

@Module({
  imports: [WhatsAppModule],
  controllers: [AlertsController],
  providers: [AlertsService, InternalAlertSender],
  exports: [AlertsService],
})
export class AlertsModule {}
