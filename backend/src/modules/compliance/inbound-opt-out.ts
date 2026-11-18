import type { Tx } from '../../infra/infra.module';
import type { AuditService } from '../audit/audit.module';
import type { LeadsService } from '../leads/leads.service';
import type { NotificationsService } from '../notifications/notifications.module';
import { detectOptOut, type OptOutVerdict } from './opt-out-detector';

export interface InboundOptOutDeps {
  leads: Pick<LeadsService, 'transition'>;
  audit: Pick<AuditService, 'record'>;
  notifications: Pick<NotificationsService, 'notify'>;
}

export interface InboundMessage {
  organizationId: string;
  leadId: string;
  conversationId: string;
  messageId: string;
  /** Texto do contato; null = mídia sem texto (o placeholder "[image]" nunca é avaliado). */
  text: string | null;
}

/**
 * Opt-out determinístico na ingestão (independe do AI Engine), na transação da mensagem recebida.
 * OPT_OUT → lead OPTED_OUT + supressão CONTACT_REQUEST (+ conversas fechadas pelo leads.transition).
 * POSSIBLE_OPT_OUT → só auditoria + alerta para humano (supressão é irreversível).
 * Auditoria guarda a regra, nunca o texto.
 */
export async function applyInboundOptOut(deps: InboundOptOutDeps, tx: Tx, m: InboundMessage): Promise<OptOutVerdict> {
  if (!m.text) return 'NONE';
  const { verdict, matched_rule: rule } = detectOptOut(m.text);
  if (verdict === 'NONE') return verdict;
  const payload = { rule, message_id: m.messageId, source: 'deterministic' };
  if (verdict === 'OPT_OUT') {
    const lead = await tx.lead.findFirst({
      where: { id: m.leadId, organizationId: m.organizationId },
      select: { status: true },
    });
    if (lead && lead.status !== 'OPTED_OUT') {
      await deps.leads.transition(
        {
          organizationId: m.organizationId,
          leadId: m.leadId,
          to: 'OPTED_OUT',
          actor: { kind: 'SYSTEM', userId: null },
          reason: `opt-out pedido pelo contato (${rule})`,
          suppressionSource: 'CONTACT_REQUEST',
        },
        tx,
      );
    }
    await tx.message.update({ where: { id: m.messageId }, data: { decidedAction: 'STOP' } });
    await deps.audit.record(tx, {
      organizationId: m.organizationId,
      actorUserId: null,
      action: 'opt_out.detected',
      targetType: 'conversation',
      targetId: m.conversationId,
      payload,
    });
    return verdict;
  }
  await deps.audit.record(tx, {
    organizationId: m.organizationId,
    actorUserId: null,
    action: 'opt_out.possible',
    targetType: 'conversation',
    targetId: m.conversationId,
    payload,
  });
  // Tipo HANDOFF existente ("conversa aguarda humano"); motivo POLICY_BLOCK já tem rótulo no frontend.
  await deps.notifications.notify(tx, {
    organizationId: m.organizationId,
    type: 'HANDOFF',
    resourceType: 'conversation',
    resourceId: m.conversationId,
    payload: { reason: 'POLICY_BLOCK', signal: 'POSSIBLE_OPT_OUT', rule },
  });
  return verdict;
}
