import type { Handoff, HandoffReason } from '@fareja/database';

import { AppError, notFound } from '../../common/errors';
import type { Tx } from '../../infra/infra.module';
import type { AuditService, OutboxService } from '../audit/audit.module';
import type { NotificationsService } from '../notifications/notifications.module';
import { HANDOFF_FROM } from './conversation-state.fsm';

export interface HandoffDeps {
  audit: Pick<AuditService, 'record'>;
  outbox: Pick<OutboxService, 'emit'>;
  notifications: Pick<NotificationsService, 'notify'>;
}

export interface HandoffInput {
  organizationId: string;
  conversationId: string;
  reason: HandoffReason;
  userId: string | null;
  summary?: string;
  classificationRunId?: string | null;
  /** Campos extras no payload da notificação (ex.: { signal: 'POST_SALE', category }). */
  signal?: Record<string, string>;
}

/**
 * Handoff atômico: conversa → HUMAN_PENDING + HumanHandoff PENDING + outbox + auditoria + notificação.
 * Função solta (como applyInboundOptOut) para o consumidor whatsapp-events usar sem depender do service.
 */
export async function createHandoff(deps: HandoffDeps, tx: Tx, h: HandoffInput): Promise<Handoff> {
  const conv = await tx.conversation.findFirst({ where: { id: h.conversationId, organizationId: h.organizationId } });
  if (!conv) throw notFound('Conversa');
  const moved = await tx.conversation.updateMany({
    where: { id: conv.id, organizationId: h.organizationId, state: { in: [...HANDOFF_FROM] } },
    data: { state: 'HUMAN_PENDING' },
  });
  if (moved.count === 0) {
    throw new AppError(409, 'CONVERSATION_STATE_INVALID', `Handoff não permitido com a conversa em ${conv.state}.`);
  }
  const last = await tx.message.findMany({
    where: { organizationId: h.organizationId, conversationId: conv.id },
    orderBy: { createdAt: 'desc' },
    take: 5,
  });
  // Reação/apagamento (SYSTEM) não é "mensagem do contato" para o resumo.
  const lastInbound = last.find((m) => m.direction === 'INBOUND' && m.authorKind !== 'SYSTEM');
  // Sem IA: resumo montado das últimas mensagens (SDD §10.3).
  const summary = (
    h.summary ?? (lastInbound ? `Última mensagem do contato: ${lastInbound.body}` : 'Handoff solicitado.')
  ).slice(0, 1000);
  const handoff = await tx.handoff.create({
    data: {
      organizationId: h.organizationId,
      conversationId: conv.id,
      leadId: conv.leadId,
      reason: h.reason,
      triggeredByKind: h.userId ? 'USER' : 'SYSTEM',
      triggeredByUserId: h.userId,
      summary,
      context: { last_message_ids: last.map((m) => m.id), classification_run_id: h.classificationRunId ?? null },
      assigneeUserId: conv.assigneeUserId,
    },
  });
  await deps.audit.record(tx, {
    organizationId: h.organizationId,
    actorUserId: h.userId,
    action: 'handoff.created',
    targetType: 'handoff',
    targetId: handoff.id,
    payload: { conversation_id: conv.id, reason: h.reason, from: conv.state, to: 'HUMAN_PENDING' },
  });
  await deps.outbox.emit(tx, {
    organizationId: h.organizationId,
    eventType: 'handoff.created',
    aggregateType: 'conversation',
    aggregateId: conv.id,
    payload: { handoff_id: handoff.id, reason: h.reason },
    idempotencyKey: `handoff.created:${handoff.id}`,
  });
  await deps.notifications.notify(tx, {
    organizationId: h.organizationId,
    type: 'HANDOFF',
    resourceType: 'conversation',
    resourceId: conv.id,
    payload: { ...h.signal, handoff_id: handoff.id, reason: h.reason },
    userIds: conv.assigneeUserId ? [conv.assigneeUserId] : undefined,
  });
  return handoff;
}
