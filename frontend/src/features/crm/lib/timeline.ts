import { z } from 'zod';
import { LEAD_STATUSES } from '@/lib/api/contracts';
import type { Activity } from '@/lib/api/provisional';
import { formatBRL, formatDateTime } from '@/lib/format';
import { leadStatusLabel } from '@/lib/labels';
import { OPPORTUNITY_STAGES, stageLabels } from './crm-params';

const s = z
  .string()
  .nullish()
  .transform((v) => v ?? null);

/** GET /v1/leads/{leadId}/timeline (FR-CRM-002). */
export const timelineWire = z.object({
  /** Ficaram itens mais antigos de fora (o backend devolve os 50 mais novos). */
  truncated: z.boolean().nullish(),
  last_contact_at: s,
  next_action: z
    .object({
      activity_id: z.string(),
      opportunity_id: z.string(),
      description: s,
      due_at: z.string(),
    })
    .nullish()
    .transform((v) => v ?? null),
  items: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(['ACTIVITY', 'NOTE', 'STAGE_CHANGE', 'PROPOSAL']),
      opportunity_id: s,
      activity_type: s,
      history_kind: s,
      from: s,
      to: s,
      description: s,
      amount: z.number().nullish(),
      currency: s,
      status: s,
      author_name: s,
      at: z.string(),
      due_at: s,
      completed_at: s,
    }),
  ),
});
type TimelineItem = z.output<typeof timelineWire>['items'][number];

export interface LeadTimeline {
  truncated: boolean;
  last_contact_at: string | null;
  next_action: {
    activity_id: string;
    opportunity_id: string;
    label: string;
    due_at: string;
  } | null;
  items: Activity[];
}

/** Tipos que a equipe registra pela gaveta (ActivityBody do backend; nota vai para PATCH /v1/leads/{id}). */
export const ACTIVITY_TYPES = ['CALL', 'MEETING', 'EMAIL', 'OTHER'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number] | 'TASK';
export const activityTypeLabel: Record<ActivityType, string> = {
  CALL: 'Ligação',
  MEETING: 'Reunião',
  EMAIL: 'E-mail',
  OTHER: 'Outra atividade',
  TASK: 'Próxima ação',
};
const ACTIVITY_KIND: Record<string, Activity['kind']> = {
  CALL: 'CALL',
  MEETING: 'MEETING',
  EMAIL: 'MESSAGE',
  TASK: 'TASK',
  OTHER: 'NOTE',
};
const PROPOSAL_STATUS: Record<string, string> = {
  DRAFT: 'rascunho',
  SENT: 'enviada',
  ACCEPTED: 'aceita',
  REJECTED: 'recusada',
};

const leadLabel = (v: string | null) =>
  v && (LEAD_STATUSES as readonly string[]).includes(v)
    ? leadStatusLabel[v as (typeof LEAD_STATUSES)[number]]
    : (v ?? '—');
const stageLabel = (v: string | null) =>
  v && (OPPORTUNITY_STAGES as readonly string[]).includes(v)
    ? stageLabels[v as (typeof OPPORTUNITY_STAGES)[number]]
    : (v ?? '—');

function summaryOf(i: TimelineItem): { kind: Activity['kind']; summary: string } {
  const why = i.description ? ` — ${i.description}` : '';
  switch (i.kind) {
    case 'NOTE':
      return { kind: 'NOTE', summary: i.description ?? 'Nota' };
    case 'PROPOSAL':
      return {
        kind: 'PROPOSAL',
        summary: `${i.description ?? 'Proposta'}: ${i.amount != null ? formatBRL(i.amount) : 'sem valor'} (${PROPOSAL_STATUS[i.status ?? ''] ?? i.status ?? '—'})`,
      };
    case 'STAGE_CHANGE':
      if (i.history_kind === 'OPPORTUNITY_STAGE')
        return {
          kind: 'STAGE_CHANGE',
          summary: i.from
            ? `Oportunidade: ${stageLabel(i.from)} → ${stageLabel(i.to)}${why}`
            : `Oportunidade aberta (${stageLabel(i.to)})`,
        };
      return {
        kind: 'STAGE_CHANGE',
        summary: `Lead: ${leadLabel(i.from)} → ${leadLabel(i.to)}${why}`,
      };
    case 'ACTIVITY': {
      const type = (i.activity_type ?? 'OTHER') as ActivityType;
      const label = activityTypeLabel[type] ?? 'Atividade';
      if (type === 'TASK')
        return {
          kind: 'TASK',
          summary: `${label}: ${i.description ?? 'sem descrição'}${i.due_at ? ` · para ${formatDateTime(i.due_at)}` : ''}${i.completed_at ? ' (concluída)' : ''}`,
        };
      return {
        kind: ACTIVITY_KIND[type] ?? 'NOTE',
        summary: `${label}${i.description ? `: ${i.description}` : ''}`,
      };
    }
  }
}

export function toLeadTimeline(w: z.output<typeof timelineWire>): LeadTimeline {
  return {
    truncated: w.truncated ?? false,
    last_contact_at: w.last_contact_at,
    next_action: w.next_action && {
      activity_id: w.next_action.activity_id,
      opportunity_id: w.next_action.opportunity_id,
      label: w.next_action.description ?? 'Próxima ação',
      due_at: w.next_action.due_at,
    },
    items: w.items.map((i) => ({
      id: i.id,
      ...summaryOf(i),
      // Sem autor = feito pelo sistema (nunca inventar nome).
      author_name: i.author_name ?? 'Sistema',
      created_at: i.at,
    })),
  };
}

/** `<input type="datetime-local">` (hora local) → ISO com fuso, como pede z.iso.datetime() do backend. */
export const localInputToIso = (v: string) => {
  const d = new Date(v);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
};
