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
import { internalAlertAllowed } from '../../alerts/internal-alert';
import { AuditService, OutboxService } from '../../audit/audit.module';
import { Public } from '../../auth/auth.decorators';
import type { PolicyBlock } from '../../compliance/contact-policy';
import { ContactPolicyService } from '../../compliance/compliance.module';
import { applyInboundOptOut } from '../../compliance/inbound-opt-out';
import { detectOptOut } from '../../compliance/opt-out-detector';
import { isSuppressed } from '../../compliance/suppression';
import { LeadsModule } from '../../leads/leads.module';
import { sanitizeContactName } from '../../leads/lead-identity';
import { LeadsService } from '../../leads/leads.service';
import { NotificationsService } from '../../notifications/notifications.module';
import { createHandoff } from '../handoff';
import { inboundBody, isSignalOnly, needsHumanForMedia, phoneVariants } from '../inbound-scenarios';
import { clientFacts, type PhoneMatch, POST_SALE_LABEL, postSaleCategory, resolveLeadByPhone } from '../post-sale';
import {
  type BlockReason,
  type GatewayEvent,
  STATUS_RANK,
  VerifyAuthorizationRequest,
  type VerifyResponse,
} from './gateway-contract';
import { SendReconciliationService, SendReviewController, SendReviewService } from './send-reconciliation';
import { WhatsAppConnectionService } from './whatsapp-connection';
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
    if (rec.kind === 'INTERNAL') {
      if (!(await internalAlertAllowed(this.db, rec))) return this.finish(rec, blocked('NOT_AUTHORIZED'));
      const won = await this.redis.set(authConsumedKey(authorizationId), '1', 'EX', 3600, 'NX');
      return won === 'OK' ? this.finish(rec, { decision: 'ALLOWED' }) : blocked('AUTHORIZATION_CONSUMED');
    }
    const kind = rec.kind;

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
          kind,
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
    private readonly outbox: OutboxService,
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
    // shortcut: JID @lid sem telefone não é resolvido para lead; mapear remote_jid quando houver cadastro de JID.
    // Critério determinístico (B3): ver resolveLeadByPhone; número de mais de um lead vai para humano. Tenta o
    // número como veio e a forma com/sem nono dígito (o lead fica no formato em que foi cadastrado).
    const received = p.phone_e164 ? `+${p.phone_e164}` : null;
    let match: (PhoneMatch & { phone: string }) | null = null;
    for (const v of received ? phoneVariants(received) : []) {
      const m = await resolveLeadByPhone(tx, e.organization_id, v);
      if (m) {
        match = { ...m, phone: v };
        break;
      }
    }
    if (!match) {
      await this.unknownContact(tx, e);
      return;
    }
    const phone = match.phone;
    // Reação/apagamento: só registro na conversa existente (nunca cria conversa, funil, opt-out, IA ou alerta).
    if (isSignalOnly(p.message_type)) {
      await this.signalOnly(tx, e, match.leadId, phone);
      return;
    }
    // Opt-out/supressão anterior (lead, empresa ou este número): a mensagem só é registrada (§5.8 do DESIGN-B).
    const lead = await tx.lead.findFirstOrThrow({
      where: { id: match.leadId, organizationId: e.organization_id },
      select: { status: true, companyId: true },
    });
    const blocked =
      lead.status === 'OPTED_OUT' ||
      (await isSuppressed(tx, e.organization_id, {
        companyId: lead.companyId,
        leadId: match.leadId,
        channel: 'WHATSAPP',
        contact: phone,
      })) ||
      (phone !== received && (await isSuppressed(tx, e.organization_id, { channel: 'WHATSAPP', contact: received })));
    // Conversa aberta do lead neste número; senão a aberta cujo número (da Google, sem resposta) a retenção
    // apagou: o cliente respondeu, o histórico continua na mesma conversa (o número é regravado abaixo como
    // CHANNEL). Encerrada (ex.: venda ganha) nunca reabre: conversa nova, histórico preservado no lead.
    // Contato bloqueado: nunca abre conversa ativa; guarda na última encerrada do número (ou cria já CLOSED).
    const open = { organizationId: e.organization_id, leadId: match.leadId, channel: 'WHATSAPP' as const };
    const conv =
      (await tx.conversation.findFirst({
        where: { ...open, contactAddress: phone, state: { not: 'CLOSED' } },
        orderBy: { createdAt: 'desc' },
      })) ??
      (await tx.conversation.findFirst({
        where: { ...open, contactAddress: null, state: { not: 'CLOSED' } },
        orderBy: { createdAt: 'desc' },
      })) ??
      (blocked
        ? await tx.conversation.findFirst({
            where: { ...open, contactAddress: phone, state: 'CLOSED' },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          })
        : null) ??
      (await tx.conversation.create({
        data: {
          ...open,
          contactAddress: phone,
          contactAddressSource: 'CHANNEL',
          ...(blocked ? { state: 'CLOSED' as const, closedAt: new Date() } : {}),
        },
      }));
    const { count } = await tx.message.createMany({
      data: [
        {
          organizationId: e.organization_id,
          conversationId: conv.id,
          channel: 'WHATSAPP',
          direction: 'INBOUND',
          authorKind: 'CONTACT',
          body: inboundBody(p),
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
    // Número de mais de um lead: não avança o funil de um lead que talvez não seja o remetente.
    if (!match.ambiguous)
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
    // Contato bloqueado: sem alerta de "possível opt-out" (sem notificação); pedido explícito ainda é aplicado.
    const optOut =
      blocked && detectOptOut(p.text ?? '').verdict !== 'OPT_OUT'
        ? 'NONE'
        : await applyInboundOptOut({ leads: this.leads, audit: this.audit, notifications: this.notifications }, tx, {
            organizationId: e.organization_id,
            leadId: conv.leadId,
            conversationId: conv.id,
            messageId: message.id,
            text: p.text ?? null,
          });
    // Opt-out vence tudo. Número de mais de um lead: suprime também o número no canal, não só a empresa escolhida.
    if (optOut === 'OPT_OUT') {
      if (match.ambiguous)
        await tx.contactSuppression.createMany({
          data: [
            {
              organizationId: e.organization_id,
              channel: 'WHATSAPP',
              normalizedContact: phone,
              leadId: conv.leadId,
              source: 'CONTACT_REQUEST',
              reason: 'opt-out pedido pelo contato (número de mais de um lead)',
            },
          ],
          skipDuplicates: true,
        });
      return;
    }
    if (blocked) return; // ninguém responde a quem pediu para não ser contatado
    await this.routeToHuman(tx, e.organization_id, conv.id, conv.leadId, match, p.text ?? null);
    if (needsHumanForMedia(p.message_type, p.text))
      await this.mediaToHuman(tx, e.organization_id, conv.id, p.message_type);
  }

  /** Áudio, imagem, documento… sem texto: a IA não entende (sem transcrição); com a IA ativa, vai para humano. */
  private async mediaToHuman(tx: Tx, organizationId: string, conversationId: string, media: string) {
    const { state } = await tx.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { state: true },
    });
    if (state !== 'AI_ACTIVE') return; // humano já está na conversa (ou pausada/encerrada): a mensagem fica visível
    await createHandoff({ audit: this.audit, outbox: this.outbox, notifications: this.notifications }, tx, {
      organizationId,
      conversationId,
      reason: 'LOW_CONFIDENCE',
      userId: null,
      summary:
        media === 'audio'
          ? 'O contato mandou um áudio. A IA não ouve áudio: ouça no WhatsApp e responda.'
          : 'O contato mandou mídia sem texto. A IA não vê o conteúdo: confira no WhatsApp e responda.',
      signal: { signal: 'MEDIA', media },
    });
  }

  /** Reação ou apagamento: aviso do sistema na conversa mais recente do lead neste número. */
  private async signalOnly(
    tx: Tx,
    e: Extract<GatewayEvent, { event_type: 'whatsapp.message.received' }>,
    leadId: string,
    phone: string,
  ) {
    const p = e.payload;
    const conv = await tx.conversation.findFirst({
      where: {
        organizationId: e.organization_id,
        leadId,
        channel: 'WHATSAPP',
        // mesma regra das mensagens: a do número, ou a aberta cujo número a retenção apagou
        OR: [{ contactAddress: phone }, { contactAddress: null, state: { not: 'CLOSED' } }],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });
    if (!conv) {
      logger.event('info', 'whatsapp_inbound_signal_ignored', { eventId: e.event_id, type: p.message_type });
      return;
    }
    await tx.message.createMany({
      data: [
        {
          organizationId: e.organization_id,
          conversationId: conv.id,
          channel: 'WHATSAPP',
          direction: 'INBOUND',
          authorKind: 'SYSTEM',
          body: inboundBody(p),
          externalMessageId: p.external_message_id,
          status: 'RECEIVED',
          sentAt: new Date(p.wa_timestamp),
        },
      ],
      skipDuplicates: true,
    });
  }

  /**
   * Número sem lead (formato diferente, @lid sem telefone, contato novo): nada de lead automático. Uma
   * notificação não lida por remetente para o humano ver; pedido explícito de opt-out vira supressão do número.
   */
  private async unknownContact(tx: Tx, e: Extract<GatewayEvent, { event_type: 'whatsapp.message.received' }>) {
    const p = e.payload;
    const organizationId = e.organization_id;
    logger.event('warn', 'whatsapp_inbound_unresolved', {
      eventId: e.event_id,
      reason: p.phone_e164 ? 'unknown_contact' : 'no_phone',
    });
    if (isSignalOnly(p.message_type)) return;
    const phone = p.phone_e164 ? `+${p.phone_e164}` : null;
    const optOut = phone !== null && p.text !== null && detectOptOut(p.text).verdict === 'OPT_OUT';
    if (phone && optOut)
      await tx.contactSuppression.createMany({
        data: phoneVariants(phone).map((normalizedContact) => ({
          organizationId,
          channel: 'WHATSAPP' as const,
          normalizedContact,
          source: 'CONTACT_REQUEST' as const,
          reason: 'opt-out pedido por número sem lead',
        })),
        skipDuplicates: true,
      });
    const pending = await tx.notification.findFirst({
      where: {
        organizationId,
        type: 'UNKNOWN_CONTACT',
        readAt: null,
        payload: { path: ['remote_jid'], equals: p.remote_jid },
      },
      select: { id: true },
    });
    if (pending) return;
    await this.notifications.notify(tx, {
      organizationId,
      type: 'UNKNOWN_CONTACT',
      resourceType: 'whatsapp_contact',
      payload: {
        phone,
        remote_jid: p.remote_jid,
        contact_name: sanitizeContactName(p.contact_name),
        preview: inboundBody(p).slice(0, 280),
        opt_out: optOut,
        received_at: p.wa_timestamp,
      },
    });
  }

  /**
   * Pós-venda (B3): cliente com negócio ganho (ou número de mais de um lead) não volta ao funil e não passa
   * pela IA comercial. AI_ACTIVE → handoff POST_SALE/AMBIGUOUS_CONTACT; pausada fica pausada (um humano a pausou) e só
   * notifica; HUMAN_* já está com humano. Oportunidades e status do lead não são tocados.
   */
  private async routeToHuman(
    tx: Tx,
    organizationId: string,
    conversationId: string,
    leadId: string,
    match: PhoneMatch,
    text: string | null,
  ) {
    const { client, wonOpportunityIds } = await clientFacts(tx, organizationId, leadId);
    if (!client && !match.ambiguous) return;
    // Estado lido agora (o opt-out acima pode ter mudado a conversa na mesma transação).
    const { state } = await tx.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { state: true },
    });
    const signal = client ? 'POST_SALE' : 'AMBIGUOUS_CONTACT';
    const category = client ? postSaleCategory(text) : null;
    // Auditoria guarda categoria e ids, nunca o texto.
    await this.audit.record(tx, {
      organizationId,
      actorUserId: null,
      action: client ? 'post_sale.inbound' : 'whatsapp.inbound_ambiguous_contact',
      targetType: 'conversation',
      targetId: conversationId,
      payload: { category, state, won_opportunity_ids: wonOpportunityIds, candidate_lead_ids: match.candidateLeadIds },
    });
    const notice = { signal, ...(category ? { category } : {}) };
    // Cliente: a conversa passa a ser de pós-venda (finalidade; o estado segue a tabela de ConversationState).
    if (client) await tx.conversation.update({ where: { id: conversationId }, data: { purpose: 'POST_SALE' } });
    const head = category
      ? `Cliente (negócio ganho) — ${POST_SALE_LABEL[category]}. Não é prospecção: não reabrir a venda encerrada.`
      : `Número associado a ${match.candidateLeadIds.length} leads: confirmar a empresa antes de responder.`;
    if (state === 'AI_ACTIVE') {
      await createHandoff({ audit: this.audit, outbox: this.outbox, notifications: this.notifications }, tx, {
        organizationId,
        conversationId,
        reason: signal,
        userId: null,
        summary: text ? `${head} Última mensagem do contato: ${text}` : head,
        signal: notice,
      });
    } else if (state === 'AUTOMATION_PAUSED') {
      // No máximo uma notificação aberta (não lida) por conversa e sinal: cada mensagem nova não repete o alerta.
      const pending = await tx.notification.findFirst({
        where: {
          organizationId,
          type: 'HANDOFF',
          resourceId: conversationId,
          readAt: null,
          payload: { path: ['signal'], equals: signal },
        },
        select: { id: true },
      });
      if (pending) return;
      await this.notifications.notify(tx, {
        organizationId,
        type: 'HANDOFF',
        resourceType: 'conversation',
        resourceId: conversationId,
        payload: { ...notice, reason: signal },
      });
    }
  }

  private async statusUpdated(tx: Tx, e: Extract<GatewayEvent, { event_type: 'whatsapp.message.status.updated' }>) {
    const p = e.payload;
    const msg = await tx.message.findFirst({
      where: { organizationId: e.organization_id, channel: 'WHATSAPP', externalMessageId: p.external_message_id },
    });
    // Corrida entre o 202 e o ack: reprocessa depois (backoff da fila); a transação desfaz o registro do evento.
    if (!msg) {
      // Alerta interno ao dono (sem linha em messages): status do gateway não interessa.
      const alert = await tx.alertDelivery.count({
        where: { organizationId: e.organization_id, externalMessageId: p.external_message_id },
      });
      if (alert > 0) return;
      throw new RetryLaterError('mensagem ainda desconhecida');
    }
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
  controllers: [SendAuthorizationController, SendReviewController],
  providers: [
    SendAuthorizationService,
    WhatsAppGatewayChannel,
    WhatsAppEventsService,
    SendReconciliationService,
    SendReviewService,
    WhatsAppConnectionService,
  ],
  exports: [WhatsAppGatewayChannel, WhatsAppEventsService, SendReconciliationService, WhatsAppConnectionService],
})
export class WhatsAppModule {}
