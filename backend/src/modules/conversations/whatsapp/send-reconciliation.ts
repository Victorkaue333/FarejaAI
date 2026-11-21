import { Body, Controller, HttpCode, Inject, Injectable, Param, Post } from '@nestjs/common';
import type { Message } from '@fareja/database';
import { z } from 'zod';

import { AppError, notFound } from '../../../common/errors';
import { UuidParam, zp } from '../../../common/http';
import { logger } from '../../../common/logger';
import { APP_CONFIG, type AppConfig } from '../../../config/env';
import { PRISMA, type Db, type Tx } from '../../../infra/infra.module';
import { AuditService } from '../../audit/audit.module';
import { type Actor, CurrentActor, ROLE_RANK } from '../../auth/auth.decorators';
import { ContactPolicyService } from '../../compliance/compliance.module';
import { LeadsService } from '../../leads/leads.service';
import { NotificationsService } from '../../notifications/notifications.module';
import { messageView } from '../conversations.service';
import { AUTH_GRACE_S, orphanWhere, WhatsAppGatewayChannel } from './whatsapp-gateway.channel';

const BATCH = 50;
const VERIFIED = 'messaging.send_authorization.verified';

export interface ReconcileResult {
  sent: number;
  notSent: number;
  unknown: number;
}

type Outcome = { kind: 'sent'; externalMessageId: string } | { kind: 'notSent'; code: string } | { kind: 'unknown' };

/**
 * B2: reconciliação conservadora de envios WhatsApp sem confirmação (QUEUED sem external_message_id).
 * Só olha mensagens cuja autorização já expirou (criadas há mais de TTL + folga). A partir daí nenhum
 * verify pode mais devolver ALLOWED:
 * - sem auditoria `verified` ALLOWED → certamente não enviada (o gateway só chama o provedor depois do
 *   ALLOWED) → FAILED + aviso ao autor;
 * - com ALLOWED → pergunta ao gateway (backend-contract §3.4): `sent` → SENT com o id externo; `refused`
 *   → FAILED; qualquer outra resposta ou gateway fora → OUTCOME_UNKNOWN + revisão humana.
 * NUNCA envia nem emite autorização. A política é reavaliada só para informar quem revisa.
 * Uma decisão por mensagem: chave `wa-reconcile:<message_id>` em core.domain_events (como a inbox de eventos).
 */
@Injectable()
export class SendReconciliationService {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly channel: WhatsAppGatewayChannel,
    private readonly policy: ContactPolicyService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly leads: LeadsService,
  ) {}

  async reconcile(now = new Date()): Promise<ReconcileResult> {
    const cutoff = new Date(now.getTime() - (this.config.GATEWAY_AUTH_TTL_S + AUTH_GRACE_S) * 1000);
    const rows = await this.db.$queryRaw<{ id: string }[]>`
      SELECT m.id FROM messaging.messages m
       WHERE m.status = 'QUEUED' AND m.direction = 'OUTBOUND' AND m.channel = 'WHATSAPP'
         AND m.external_message_id IS NULL AND m.created_at < ${cutoff}
         AND NOT EXISTS (SELECT 1 FROM core.domain_events d WHERE d.idempotency_key = 'wa-reconcile:' || m.id::text)
       ORDER BY m.created_at LIMIT ${BATCH}`;
    const result: ReconcileResult = { sent: 0, notSent: 0, unknown: 0 };
    for (const { id } of rows) {
      try {
        const kind = await this.reconcileOne(id);
        if (kind) result[kind]++;
      } catch (err) {
        logger.event('warn', 'whatsapp_reconcile_failed', { messageId: id, error: (err as Error).name });
      }
    }
    return result;
  }

  private async reconcileOne(id: string) {
    // Consulta ao gateway fora da transação (rede); a decisão é refeita sob lock logo abaixo.
    const allowed = await this.allowedAuthorizations(this.db, id);
    const outcome = allowed.length ? await this.askGateway(allowed) : ({ kind: 'notSent', code: '' } as Outcome);

    return this.db.$transaction(async (tx) => {
      // Mesmo lock da revisão humana: decisão humana concorrente nunca é sobrescrita.
      await tx.$queryRaw`SELECT id FROM messaging.messages WHERE id = ${id}::uuid FOR UPDATE`;
      const m = await tx.message.findFirst({ where: { id, ...orphanWhere() }, include: { conversation: true } });
      if (!m) return null; // resolvida no meio-tempo
      const { count } = await tx.domainEvent.createMany({
        data: [
          {
            organizationId: m.organizationId,
            eventType: 'messaging.send.reconciled',
            aggregateType: 'message',
            aggregateId: m.id,
            payload: {},
            idempotencyKey: `wa-reconcile:${m.id}`,
            publishedAt: new Date(),
          },
        ],
        skipDuplicates: true,
      });
      if (count === 0) return null; // outra réplica decidiu
      // ALLOWED chegou depois da consulta: não confiar na resposta antiga.
      if (!allowed.length && (await this.allowedAuthorizations(tx, id)).length) return this.unknown(tx, m);

      if (outcome.kind === 'sent') {
        await confirmSent(tx, this.leads, m, outcome.externalMessageId);
        await this.audit.record(tx, {
          organizationId: m.organizationId,
          actorUserId: null,
          action: 'messaging.send.reconciled_sent',
          targetType: 'message',
          targetId: m.id,
          payload: { external_message_id: outcome.externalMessageId },
        });
        logger.event('info', 'whatsapp_send_reconciled_sent', { messageId: m.id });
        return 'sent' as const;
      }
      if (outcome.kind === 'unknown') return this.unknown(tx, m);

      const recheck = await this.recheck(tx, m);
      const code = outcome.code || ((await this.hasVerify(tx, m.id)) ? 'BLOCKED' : 'AUTHORIZATION_EXPIRED');
      await tx.message.update({ where: { id: m.id }, data: { status: 'FAILED' } });
      await settleCampaignLead(tx, m, 'NOT_SENT');
      await this.audit.record(tx, {
        organizationId: m.organizationId,
        actorUserId: null,
        action: 'messaging.send.not_sent',
        targetType: 'message',
        targetId: m.id,
        payload: { stage: 'reconciliation', code, ...recheck },
      });
      await this.notifications.notify(tx, {
        organizationId: m.organizationId,
        type: 'SEND_REVIEW',
        resourceType: 'message',
        resourceId: m.id,
        payload: { kind: 'whatsapp_send_not_sent', ...recheck },
        ...(m.authorUserId ? { userIds: [m.authorUserId] } : { roles: ['owner', 'admin'] }),
      });
      logger.event('info', 'whatsapp_send_reconciled_not_sent', { messageId: m.id });
      return 'notSent' as const;
    });
  }

  /** O gateway pode ter enviado: OUTCOME_UNKNOWN (trava a conversa) e revisão humana. Nunca reenvio. */
  private async unknown(tx: Tx, m: Message & { conversation: { id: string } }) {
    const recheck = await this.recheck(tx, m);
    await tx.message.update({ where: { id: m.id }, data: { status: 'OUTCOME_UNKNOWN' } });
    await this.audit.record(tx, {
      organizationId: m.organizationId,
      actorUserId: null,
      action: 'messaging.send.outcome_unknown',
      targetType: 'message',
      targetId: m.id,
      payload: recheck,
    });
    const admins = await tx.membership.findMany({
      where: { organizationId: m.organizationId, role: { in: ['owner', 'admin'] } },
      select: { userId: true },
    });
    await this.notifications.notify(tx, {
      organizationId: m.organizationId,
      type: 'SEND_REVIEW',
      resourceType: 'message',
      resourceId: m.id,
      payload: { kind: 'whatsapp_send_outcome_unknown', ...recheck },
      userIds: [...admins.map((a) => a.userId), ...(m.authorUserId ? [m.authorUserId] : [])],
    });
    logger.event('warn', 'whatsapp_send_review_required', { messageId: m.id });
    return 'unknown' as const;
  }

  private async allowedAuthorizations(t: Tx | Db, messageId: string) {
    const rows = await t.auditLog.findMany({
      where: { targetType: 'message', targetId: messageId, action: VERIFIED },
      select: { payload: true },
    });
    return rows
      .map((r) => r.payload as { decision?: string; authorization_id?: string })
      .filter((p) => p.decision === 'ALLOWED' && p.authorization_id)
      .map((p) => p.authorization_id!);
  }

  private async hasVerify(tx: Tx, messageId: string) {
    return (await tx.auditLog.count({ where: { targetType: 'message', targetId: messageId, action: VERIFIED } })) > 0;
  }

  /** Só `sent` e `refused` fecham o caso; `consumed`, `unknown` e gateway fora continuam desconhecidos. */
  private async askGateway(authorizationIds: string[]): Promise<Outcome> {
    for (const id of authorizationIds) {
      const r = await this.channel.sendOutcome(id);
      if (r?.state === 'sent') return { kind: 'sent', externalMessageId: r.external_message_id };
      if (r?.state !== 'refused') return { kind: 'unknown' };
    }
    return { kind: 'notSent', code: 'GATEWAY_REFUSED' };
  }

  private async recheck(tx: Tx, m: Message & { conversation: { id: string } }) {
    const conv = await tx.conversation.findUniqueOrThrow({ where: { id: m.conversationId } });
    const policy = await this.policy.canContact(
      {
        organizationId: m.organizationId,
        leadId: conv.leadId,
        channel: conv.channel,
        contactAddress: conv.contactAddress,
        kind: m.authorKind === 'AGENT' ? 'AUTOMATIC' : 'HUMAN',
        conversationState: conv.state,
      },
      tx,
    );
    return {
      conversation_id: conv.id,
      message_id: m.id,
      conversation_state: conv.state,
      resend_allowed: policy.allowed,
      policy_code: policy.allowed ? null : policy.code,
    };
  }
}

/** Envio confirmado depois do fato (gateway ou revisão humana): mesmos efeitos do 202 + envio humano. */
async function confirmSent(tx: Tx, leads: LeadsService, m: Message, externalMessageId: string | null) {
  await tx.message.update({
    where: { id: m.id },
    data: { status: 'SENT', externalMessageId, sentAt: m.createdAt },
  });
  // Só avança: um envio mais novo já confirmado não pode ter o último envio recuado.
  await tx.conversation.updateMany({
    where: { id: m.conversationId, OR: [{ lastOutboundAt: null }, { lastOutboundAt: { lt: m.createdAt } }] },
    data: { lastOutboundAt: m.createdAt },
  });
  const conv = await tx.conversation.findUniqueOrThrow({ where: { id: m.conversationId }, select: { leadId: true } });
  await leads.systemAdvance(tx, m.organizationId, conv.leadId, 'CONTACT_ALLOWED', 'CONTACTED', 'envio confirmado');
  await settleCampaignLead(tx, m, 'SENT');
}

/**
 * Item de campanha com resultado desconhecido (FAILED, ligado à mensagem): fecha junto com a mensagem. SENT conta no
 * teto do dia do envio (sentAt = criação da mensagem); NOT_SENT vira falha decidida que nunca volta para a fila.
 */
async function settleCampaignLead(tx: Tx, m: Message, outcome: 'SENT' | 'NOT_SENT') {
  await tx.campaignLead.updateMany({
    where: { organizationId: m.organizationId, messageId: m.id, status: 'FAILED' },
    data:
      outcome === 'SENT'
        ? { status: 'SENT', sentAt: m.createdAt, failureCode: null }
        : { failureCode: 'SEND_NOT_SENT' },
  });
}

const ReviewBody = z.object({
  outcome: z.enum(['SENT', 'NOT_SENT']),
  external_message_id: z.string().trim().min(1).max(200).optional(),
  note: z.string().trim().max(500).optional(),
});

/**
 * Revisão humana de envio não confirmado (POST /v1/messages/{id}/send-review). Só registra o que a pessoa
 * conferiu no aparelho: SENT ou NOT_SENT. NUNCA envia nem emite autorização. Resolver libera a trava da conversa.
 */
@Injectable()
export class SendReviewService {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly audit: AuditService,
    private readonly leads: LeadsService,
  ) {}

  async review(actor: Actor, id: string, b: z.infer<typeof ReviewBody>) {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM messaging.messages WHERE id = ${id}::uuid FOR UPDATE`;
      const m = await tx.message.findFirst({
        where: { id, organizationId: actor.organizationId, channel: 'WHATSAPP', direction: 'OUTBOUND' },
      });
      if (!m) throw notFound('Mensagem');
      if (ROLE_RANK[actor.role] < ROLE_RANK.admin && m.authorUserId !== actor.userId) {
        throw new AppError(403, 'FORBIDDEN', 'Só o autor da mensagem ou um administrador pode revisar o envio.');
      }
      // QUEUED só depois que a autorização expirou: antes disso o envio ainda pode estar em andamento.
      const expiredAt = new Date(Date.now() - (this.config.GATEWAY_AUTH_TTL_S + AUTH_GRACE_S) * 1000);
      const pendingQueued = m.status === 'QUEUED' && m.externalMessageId === null && m.createdAt < expiredAt;
      if (m.status !== 'OUTCOME_UNKNOWN' && !pendingQueued) {
        throw new AppError(
          409,
          'SEND_REVIEW_NOT_APPLICABLE',
          'Este envio não está aguardando revisão (já confirmado ou ainda em verificação automática).',
        );
      }
      if (b.outcome === 'SENT') {
        await confirmSent(tx, this.leads, m, b.external_message_id ?? null);
      } else {
        await tx.message.update({ where: { id: m.id }, data: { status: 'FAILED' } });
        await settleCampaignLead(tx, m, 'NOT_SENT');
      }
      await this.audit.record(tx, {
        organizationId: m.organizationId,
        actorUserId: actor.userId,
        action: 'messaging.send.review_resolved',
        targetType: 'message',
        targetId: m.id,
        payload: {
          outcome: b.outcome,
          previous_status: m.status,
          external_message_id: b.external_message_id ?? null,
          note: b.note ?? null,
        },
      });
      return messageView(await tx.message.findUniqueOrThrow({ where: { id: m.id } }));
    });
  }
}

@Controller('messages')
export class SendReviewController {
  constructor(private readonly reviews: SendReviewService) {}

  @Post(':messageId/send-review')
  @HttpCode(200)
  review(
    @CurrentActor() actor: Actor,
    @Param('messageId', UuidParam) id: string,
    @Body(zp(ReviewBody)) b: z.infer<typeof ReviewBody>,
  ) {
    return this.reviews.review(actor, id, b);
  }
}
