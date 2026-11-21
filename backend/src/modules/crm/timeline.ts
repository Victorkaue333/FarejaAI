import type { Activity, Note, Proposal, StageHistory } from '@fareja/database';

/** Item do histórico do lead (FR-CRM-002): atividades, notas, mudanças de etapa e propostas, mais novo primeiro. */
export interface TimelineItem {
  id: string;
  kind: 'ACTIVITY' | 'NOTE' | 'STAGE_CHANGE' | 'PROPOSAL';
  opportunity_id: string | null;
  /** ACTIVITY: CALL | MEETING | EMAIL | TASK | OTHER. */
  activity_type: string | null;
  /** STAGE_CHANGE: LEAD_STATUS | OPPORTUNITY_STAGE. */
  history_kind: string | null;
  from: string | null;
  to: string | null;
  /** Texto digitado pela equipe (nota, descrição da atividade, motivo da mudança) ou título da proposta. */
  description: string | null;
  amount: number | null;
  currency: string | null;
  /** PROPOSAL: status atual. */
  status: string | null;
  author_name: string | null;
  at: string;
  due_at: string | null;
  completed_at: string | null;
}

const base = {
  activity_type: null,
  history_kind: null,
  from: null,
  to: null,
  amount: null,
  currency: null,
  status: null,
  due_at: null,
  completed_at: null,
};

export function buildTimeline(
  src: { activities: Activity[]; notes: Note[]; history: StageHistory[]; proposals: Proposal[] },
  names: Map<string, string>,
  limit = 50,
): TimelineItem[] {
  const who = (id: string | null) => (id ? (names.get(id) ?? null) : null);
  const items: TimelineItem[] = [
    ...src.activities.map((a) => ({
      ...base,
      id: a.id,
      kind: 'ACTIVITY' as const,
      opportunity_id: a.opportunityId,
      activity_type: a.type,
      description: a.description,
      author_name: who(a.authorUserId),
      at: a.occurredAt.toISOString(),
      due_at: a.dueAt?.toISOString() ?? null,
      completed_at: a.completedAt?.toISOString() ?? null,
    })),
    ...src.notes.map((n) => ({
      ...base,
      id: n.id,
      kind: 'NOTE' as const,
      opportunity_id: n.opportunityId,
      description: n.body,
      author_name: who(n.authorUserId),
      at: n.createdAt.toISOString(),
    })),
    ...src.history.map((h) => ({
      ...base,
      id: h.id,
      kind: 'STAGE_CHANGE' as const,
      opportunity_id: h.opportunityId,
      history_kind: h.kind,
      from: h.fromValue,
      to: h.toValue,
      description: h.reason,
      author_name: who(h.actorUserId),
      at: h.createdAt.toISOString(),
    })),
    ...src.proposals.map((p) => ({
      ...base,
      id: p.id,
      kind: 'PROPOSAL' as const,
      opportunity_id: p.opportunityId,
      description: p.title,
      amount: Number(p.amount),
      currency: p.currency,
      status: p.status,
      author_name: who(p.createdByUserId),
      at: p.createdAt.toISOString(),
    })),
  ];
  return items.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id)).slice(0, limit);
}

/** Próxima ação = tarefa (TASK) aberta com data, a mais próxima primeiro. */
export function pickNextAction(
  activities: Pick<Activity, 'id' | 'opportunityId' | 'type' | 'dueAt' | 'completedAt' | 'description'>[],
) {
  const open = activities
    .filter((a) => a.type === 'TASK' && a.dueAt && !a.completedAt)
    .sort((a, b) => a.dueAt!.getTime() - b.dueAt!.getTime())[0];
  return open
    ? {
        activity_id: open.id,
        opportunity_id: open.opportunityId,
        description: open.description,
        due_at: open.dueAt!.toISOString(),
      }
    : null;
}

/** Último contato = mensagem mais recente, recebida ou enviada, em qualquer conversa do lead. */
export const lastContact = (convs: { lastInboundAt: Date | null; lastOutboundAt: Date | null }[]) =>
  convs
    .flatMap((c) => [c.lastInboundAt, c.lastOutboundAt])
    .filter((d): d is Date => !!d)
    .sort((a, b) => b.getTime() - a.getTime())[0]
    ?.toISOString() ?? null;
