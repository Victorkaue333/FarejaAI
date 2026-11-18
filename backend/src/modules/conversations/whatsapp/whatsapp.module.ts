import { timingSafeEqual } from 'node:crypto';

import { Body, Controller, HttpCode, Inject, Injectable, Module, Param, Post, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { ConversationState } from '@fareja/database';
import type { Request } from 'express';
import type Redis from 'ioredis';

import { AppError } from '../../../common/errors';
import { logger } from '../../../common/logger';
import { APP_CONFIG, type AppConfig } from '../../../config/env';
import { PRISMA, REDIS, type Db, type Tx } from '../../../infra/infra.module';
import { AuditService } from '../../audit/audit.module';
import { Public } from '../../auth/auth.decorators';
import type { PolicyBlock } from '../../compliance/contact-policy';
import { ContactPolicyService } from '../../compliance/compliance.module';
import { applyInboundOptOut } from '../../compliance/inbound-opt-out';
import { LeadsModule } from '../../leads/leads.module';
import { sanitizeContactName } from '../../leads/lead-identity';
import { LeadsService } from '../../leads/leads.service';
import { NotificationsService } from '../../notifications/notifications.module';
import {
  type BlockReason,
  type GatewayEvent,
  STATUS_RANK,
  VerifyAuthorizationRequest,
  type VerifyResponse,
} from './gateway-contract';
import {
  authConsumedKey,
  authKey,
  type SendAuthorizationRecord,
  sessionStateKey,
  WhatsAppGatewayChannel,
} from './whatsapp-gateway.channel';

const blocked = (reason: BlockReason): VerifyResponse => ({ decision: 'BLOCKED', reason });

function reasonFor(code: PolicyBlock, state: ConversationState): BlockReason {
  switch (code) {
    case 'CONTACT_SUPPRESSED':
    case 'LEAD_OPTED_OUT':
      return 'OPT_OUT';
    case 'CONVERSATION_STATE_BLOCKS_SEND':
      if (state === 'CLOSED') return 'CONVERSATION_CLOSED';
      if (state === 'AUTOMATION_PAUSED') return 'AUTOMATION_PAUSED';
      return 'HUMAN_HANDOFF';
    default:
      return 'NOT_AUTHORIZED';
  }
}

/** Callback de reconfirmação do gateway (§3.3). Sempre 200; qualquer falha interna = BLOCKED (fail closed). */
@Injectable()
export class SendAuthorizationService {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly policy: ContactPolicyService,
    private readonly audit: AuditService,
  ) {}

  async verify(authorizationId: string, rawBody: unknown): Promise<VerifyResponse> {
    try {
      return await this.verifyUnsafe(authorizationId, rawBody);
    } catch (err) {
      logger.event('error', 'send_authorization_verify_failed', { authorizationId, error: (err as Error).message });
      return blocked('NOT_AUTHORIZED');
    }
  }

  private async verifyUnsafe(authorizationId: string, rawBody: unknown): Promise<VerifyResponse> {
    const body = VerifyAuthorizationRequest.safeParse(rawBody);
    if (!body.success) return blocked('NOT_AUTHORIZED');
    if (await this.redis.exists(authConsumedKey(authorizationId))) return blocked('AUTHORIZATION_CONSUMED');
    const raw = await this.redis.get(authKey(authorizationId));
    if (!raw) return blocked('NOT_AUTHORIZED');
    const rec = JSON.parse(raw) as SendAuthorizationRecord;
    const b = body.data;
    const matches =
      rec.organization_id === b.organization_id &&
      rec.session_id === b.session_id &&
      rec.conversation_id === b.conversation_id &&
      rec.recipient === b.recipient &&
      rec.text_sha256 === b.text_sha256 &&
      rec.expires_at === b.expires_at;
    if (!matches || new Date(rec.expires_at) <= new Date()) return this.finish(rec, blocked('NOT_AUTHORIZED'));

    return this.db.$transaction(async (tx) => {
      // Lock da conversa: handoff/pausa concorrente espera este commit ou é visto aqui.
      await tx.$queryRaw`SELECT id FROM messaging.conversations WHERE id = ${rec.conversation_id}::uuid AND organization_id = ${rec.organization_id}::uuid FOR UPDATE`;
      const conv = await tx.conversation.findFirst({
        where: { id: rec.conversation_id, organizationId: rec.organization_id },
      });
      if (!conv) return this.finish(rec, blocked('NOT_AUTHORIZED'), tx);
      const policy = await this.policy.canContact(
        {
          organizationId: rec.organization_id,
          leadId: conv.leadId,
          channel: conv.channel,
          contactAddress: `+${rec.recipient}`,
          kind: rec.kind,
          conversationState: conv.state,
        },
        tx,
      );
      if (!policy.allowed) return this.finish(rec, blocked(reasonFor(policy.code, conv.state)), tx);
      // Uso único: só um verify vence (SET NX) — replay concorrente recebe AUTHORIZATION_CONSUMED.
      const won = await this.redis.set(authConsumedKey(authorizationId), '1', 'EX', 3600, 'NX');
      if (won !== 'OK') return blocked('AUTHORIZATION_CONSUMED');
      return this.finish(rec, { decision: 'ALLOWED' }, tx);
    });
  }

  private async finish(rec: SendAuthorizationRecord, res: VerifyResponse, tx?: Tx) {
    const write = (t: Tx) =>
      this.audit.record(t, {
        organizationId: rec.organization_id,
        actorUserId: null,
        action: 'messaging.send_authorization.verified',
        targetType: 'message',
        targetId: rec.message_id,
        payload: {
          authorization_id: rec.authorization_id,
          decision: res.decision,
          reason: 'reason' in res ? res.reason : null,
        },
      });
    await (tx ? write(tx) : this.db.$transaction(write));
    return res;
  }
}

/** Rota interna (rede Docker), fora de /v1 e do OpenAPI público. Bearer BACKEND_CALLBACK_TOKEN. */
@ApiExcludeController()
@Controller('internal/v1/messaging/authorizations')
export class SendAuthorizationController {
  constructor(
    private readonly auth: SendAuthorizationService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Post(':authorizationId/verify')
  @HttpCode(200)
  verify(@Param('authorizationId') id: string, @Body() body: unknown, @Req() req: Request) {
    const expected = this.config.BACKEND_CALLBACK_TOKEN;
    if (!expected) throw new AppError(404, 'NOT_FOUND', 'Recurso não encontrado.');
    const given = Buffer.from(req.header('authorization') ?? '');
    const want = Buffer.from(`Bearer ${expected}`);
    if (given.length !== want.length || !timingSafeEqual(given, want)) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Token interno inválido.');
    }
    return this.auth.verify(id, body);
  }
}

const NOTIFY_STATES = new Set(['logged_out', 'auth_failed', 'replaced', 'failed']);
const DELIVERY_FOR = {
  PENDING: 'QUEUED',
  SENT: 'SENT',
  FAILED: 'FAILED',
  DELIVERED: 'DELIVERED',
  READ: 'DELIVERED',
  PLAYED: 'DELIVERED',
} as const;

export class RetryLaterError extends Error {}

/**
 * Consumidor da fila `whatsapp-events` (§2): idempotência por event_id (linha em core.domain_events
 * com idempotency_key `wa-event:<event_id>`, já marcada publicada — inbox sem tabela nova) e pelas
 * unicidades de domínio (messages: org+canal+external_message_id; delivery_events: org+provider+id).
 */
@Injectable()
export class WhatsAppEventsService {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly leads: LeadsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  /** `false` = evento repetido (ignorado). Lança RetryLaterError para reprocessar depois (ack antes do 202). */
  async handle(e: GatewayEvent): Promise<boolean> {
    const org = await this.db.organization.findUnique({ where: { id: e.organization_id }, select: { id: true } });
    if (!org) throw new Error('organização desconhecida');
    return this.db.$transaction(async (tx) => {
      const { count } = await tx.domainEvent.createMany({
        data: [
          {
            organizationId: e.organization_id,
            eventType: e.event_type,
            aggregateType: 'whatsapp_event',
            aggregateId: e.event_id,
            payload: { session_id: e.session_id, occurred_at: e.occurred_at },
            idempotencyKey: `wa-event:${e.event_id}`,
            publishedAt: new Date(),
          },
        ],
        skipDuplicates: true,
      });
      if (count === 0) return false;
      switch (e.event_type) {
        case 'whatsapp.message.received':
          await this.received(tx, e);
          break;
        case 'whatsapp.message.status.updated':
          await this.statusUpdated(tx, e);
          break;
        case 'whatsapp.connection.updated':
          await this.redis.set(sessionStateKey(e.organization_id), e.payload.state);
          if (NOTIFY_STATES.has(e.payload.state)) await this.sessionAlert(tx, e, e.payload.state);
          break;
        case 'whatsapp.session.disconnected':
          if (!e.payload.will_reconnect) await this.sessionAlert(tx, e, e.payload.reason);
          break;
        case 'whatsapp.session.authentication_failed':
          await this.redis.set(sessionStateKey(e.organization_id), 'auth_failed');
          await this.sessionAlert(tx, e, e.payload.reason);
          break;
      }
      return true;
    });
  }

  private async received(tx: Tx, e: Extract<GatewayEvent, { event_type: 'whatsapp.message.received' }>) {
    const p = e.payload;
    if (!p.phone_e164) {
      // shortcut: JID @lid sem telefone não é resolvido para lead; mapear remote_jid quando houver cadastro de JID.
      logger.event('warn', 'whatsapp_inbound_unresolved', { eventId: e.event_id, reason: 'no_phone' });
      return;
    }
    const phone = `+${p.phone_e164}`;
    let conv = await tx.conversation.findFirst({
      where: {
        organizationId: e.organization_id,
        channel: 'WHATSAPP',
        contactAddress: phone,
        state: { not: 'CLOSED' },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!conv) {
      const lead = await tx.lead.findFirst({
        where: { organizationId: e.organization_id, company: { normalizedPhone: phone } },
      });
      if (!lead) {
        logger.event('warn', 'whatsapp_inbound_unresolved', { eventId: e.event_id, reason: 'unknown_contact' });
        return;
      }
      // Conversa aberta cujo número (da Google, sem resposta) a retenção apagou: o cliente respondeu,
      // o histórico continua na mesma conversa (o número é regravado abaixo como CHANNEL).
      conv =
        (await tx.conversation.findFirst({
          where: {
            organizationId: e.organization_id,
            leadId: lead.id,
            channel: 'WHATSAPP',
            contactAddress: null,
            state: { not: 'CLOSED' },
          },
          orderBy: { createdAt: 'desc' },
        })) ??
        (await tx.conversation.create({
          data: {
            organizationId: e.organization_id,
            leadId: lead.id,
            channel: 'WHATSAPP',
            contactAddress: phone,
            contactAddressSource: 'CHANNEL',
          },
        }));
    }
    const { count } = await tx.message.createMany({
      data: [
        {
          organizationId: e.organization_id,
          conversationId: conv.id,
          channel: 'WHATSAPP',
          direction: 'INBOUND',
          authorKind: 'CONTACT',
          body: p.text ?? `[${p.message_type}]`,
          externalMessageId: p.external_message_id,
          status: 'RECEIVED',
          sentAt: new Date(p.wa_timestamp),
        },
      ],
      skipDuplicates: true,
    });
    if (count === 0) return;
    // ADR-04: nome que o cliente usa no WhatsApp é sugestão de identidade (só exibição). O remetente
    // respondeu: o número passa a ser dado próprio do CRM (complemento 2).
    const contactName = sanitizeContactName(p.contact_name);
    await tx.conversation.update({
      where: { id: conv.id },
      data: {
        lastInboundAt: new Date(p.wa_timestamp),
        contactAddress: phone,
        contactAddressSource: 'CHANNEL',
        ...(contactName ? { contactName } : {}),
      },
    });
    if (contactName && contactName !== conv.contactName)
      await this.leads.flagContactNameForReview(tx, e.organization_id, conv.leadId, conv.id, contactName);
    await this.leads.systemAdvance(
      tx,
      e.organization_id,
      conv.leadId,
      'CONTACTED',
      'REPLIED',
      'mensagem recebida (WhatsApp)',
    );
    // Opt-out determinístico na mesma transação, independente da IA (P0 passo 1).
    const message = await tx.message.findUniqueOrThrow({
      where: {
        organizationId_channel_externalMessageId: {
          organizationId: e.organization_id,
          channel: 'WHATSAPP',
          externalMessageId: p.external_message_id,
        },
      },
      select: { id: true },
    });
    await applyInboundOptOut({ leads: this.leads, audit: this.audit, notifications: this.notifications }, tx, {
      organizationId: e.organization_id,
      leadId: conv.leadId,
      conversationId: conv.id,
      messageId: message.id,
      text: p.text ?? null,
    });
  }

  private async statusUpdated(tx: Tx, e: Extract<GatewayEvent, { event_type: 'whatsapp.message.status.updated' }>) {
    const p = e.payload;
    const msg = await tx.message.findFirst({
      where: { organizationId: e.organization_id, channel: 'WHATSAPP', externalMessageId: p.external_message_id },
    });
    // Corrida entre o 202 e o ack: reprocessa depois (backoff da fila); a transação desfaz o registro do evento.
    if (!msg) throw new RetryLaterError('mensagem ainda desconhecida');
    await tx.$queryRaw`SELECT id FROM messaging.messages WHERE id = ${msg.id}::uuid FOR UPDATE`;
    const previous = await tx.deliveryEvent.findMany({
      where: { messageId: msg.id, provider: 'whatsapp_gateway' },
      select: { payload: true },
    });
    const maxRank = Math.max(
      0,
      ...previous.map((d) => Number((d.payload as { status_rank?: number }).status_rank ?? 0)),
    );
    const rank = STATUS_RANK[p.status];
    // Evento bruto sempre gravado (auditoria); status da mensagem só avança.
    await tx.deliveryEvent.createMany({
      data: [
        {
          organizationId: e.organization_id,
          messageId: msg.id,
          provider: 'whatsapp_gateway',
          externalEventId: e.event_id,
          status: DELIVERY_FOR[p.status],
          payload: { status: p.status, status_rank: rank, applied: rank > maxRank },
          occurredAt: new Date(e.occurred_at),
        },
      ],
      skipDuplicates: true,
    });
    if (rank > maxRank) {
      await tx.message.update({ where: { id: msg.id }, data: { status: DELIVERY_FOR[p.status] } });
    }
  }

  private async sessionAlert(tx: Tx, e: GatewayEvent, state: string) {
    // shortcut: NotificationType não tem tipo de canal; usa QUEUE_FAILURE com payload.kind (pedido de schema no relatório).
    await this.notifications.notify(tx, {
      organizationId: e.organization_id,
      type: 'QUEUE_FAILURE',
      resourceType: 'whatsapp_session',
      payload: { kind: 'whatsapp_session', session_id: e.session_id, state, event_type: e.event_type },
      roles: ['owner', 'admin'],
    });
    await this.audit.record(tx, {
      organizationId: e.organization_id,
      actorUserId: null,
      action: 'whatsapp.session_alert',
      targetType: 'whatsapp_session',
      targetId: e.session_id,
      payload: { state, event_type: e.event_type },
    });
  }
}

@Module({
  imports: [LeadsModule],
  controllers: [SendAuthorizationController],
  providers: [SendAuthorizationService, WhatsAppGatewayChannel, WhatsAppEventsService],
  exports: [WhatsAppGatewayChannel, WhatsAppEventsService],
})
export class WhatsAppModule {}
