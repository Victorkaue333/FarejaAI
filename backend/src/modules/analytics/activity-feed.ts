import type { Prisma } from '@fareja/database';

/**
 * "Atividades recentes" do Dashboard (FR-ANALYTICS-001), lidas de core.audit_log. Só ações que interessam
 * à equipe; o resto (login, autorização de envio, pareamento) fica fora já na consulta. As frases usam só
 * enums e contagens do payload e o nome do membro que agiu: nada de texto livre, e-mail ou nome de empresa.
 */
export type FeedKind = 'LEADS_FOUND' | 'CONVERSATION' | 'HOT' | 'CRM' | 'PROPOSAL' | 'CAMPAIGN';

const LEAD_TO: Record<string, { kind: FeedKind; title: string }> = {
  REPLIED: { kind: 'HOT', title: 'Um lead respondeu' },
  INTERESTED: { kind: 'HOT', title: 'Lead demonstrou interesse' },
  WON: { kind: 'CRM', title: 'Negócio fechado' },
  LOST: { kind: 'CRM', title: 'Lead marcado como perdido' },
  OPTED_OUT: { kind: 'CRM', title: 'Lead pediu para não ser contatado' },
};
const STAGE: Record<string, string> = {
  INTERESTED: 'Interessado',
  PROPOSAL: 'Proposta',
  NEGOTIATION: 'Negociação',
  WON: 'Ganho',
  LOST: 'Perdido',
};
const PROPOSAL_STATUS: Record<string, string> = {
  SENT: 'Proposta enviada',
  ACCEPTED: 'Proposta aceita',
  REJECTED: 'Proposta recusada',
};
const CHANNEL: Record<string, string> = {
  SIMULATED: 'Canal simulado',
  WHATSAPP: 'WhatsApp',
  EMAIL: 'E-mail',
  PHONE: 'Telefone',
};

/** Ações traduzidas (lead.transitioned entra só para os destinos de LEAD_TO). */
export const FEED_ACTIONS = [
  'prospecting.search_confirmed',
  'leads.import.completed',
  'conversation.opened',
  'handoff.created',
  'handoff.accepted',
  'opportunity.created',
  'opportunity.stage_changed',
  'proposal.created',
  'proposal.status_changed',
  'contract.signed',
  'campaign.created',
  'campaign.approved',
] as const;

/** Filtro do Prisma: ações da lista + transições de lead que contam. */
export const feedWhere = (organizationId: string): Prisma.AuditLogWhereInput => ({
  organizationId,
  OR: [
    { action: { in: [...FEED_ACTIONS] } },
    ...Object.keys(LEAD_TO).map((to) => ({ action: 'lead.transitioned', payload: { path: ['to'], equals: to } })),
  ],
});

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Frase para o usuário; null = ação fora da lista (não aparece). */
export function describeAuditEvent(
  action: string,
  payload: Record<string, unknown>,
  actorName: string | null,
): { kind: FeedKind; title: string; detail: string } | null {
  const who = actorName ?? 'Automático';
  switch (action) {
    case 'prospecting.search_confirmed':
      return {
        kind: 'LEADS_FOUND',
        title: 'Busca de empresas iniciada',
        detail: payload.simulated ? `${who} · dados simulados` : who,
      };
    case 'leads.import.completed': {
      const created = num(payload.created);
      const dup = num(payload.duplicates);
      return {
        kind: 'LEADS_FOUND',
        title: `Planilha importada: ${plural(created, 'lead novo', 'leads novos')}`,
        detail: dup ? `${who} · ${plural(dup, 'repetido', 'repetidos')}` : who,
      };
    }
    case 'conversation.opened':
      return {
        kind: 'CONVERSATION',
        title: 'Conversa iniciada',
        detail: `${who} · ${CHANNEL[String(payload.channel)] ?? 'canal não informado'}`,
      };
    case 'handoff.created':
      return { kind: 'CONVERSATION', title: 'Conversa aguarda atendimento humano', detail: who };
    case 'handoff.accepted':
      return { kind: 'CONVERSATION', title: 'Atendimento humano assumido', detail: who };
    case 'opportunity.created':
      return { kind: 'CRM', title: 'Oportunidade aberta', detail: who };
    case 'opportunity.stage_changed':
      return {
        kind: 'CRM',
        title: `Oportunidade movida para ${STAGE[String(payload.to)] ?? 'outra etapa'}`,
        detail: who,
      };
    case 'proposal.created':
      return { kind: 'PROPOSAL', title: 'Proposta registrada', detail: `${who} · valor informado por humano` };
    case 'proposal.status_changed': {
      const title = PROPOSAL_STATUS[String(payload.to)];
      return title ? { kind: 'PROPOSAL', title, detail: who } : null;
    }
    case 'contract.signed':
      return { kind: 'PROPOSAL', title: 'Contrato assinado', detail: who };
    case 'campaign.created':
      return { kind: 'CAMPAIGN', title: 'Campanha criada', detail: who };
    case 'campaign.approved':
      return {
        kind: 'CAMPAIGN',
        title: `Campanha aprovada: ${plural(num(payload.approved), 'lead', 'leads')}`,
        detail: who,
      };
    case 'lead.transitioned': {
      const t = LEAD_TO[String(payload.to)];
      return t ? { ...t, detail: payload.actor === 'USER' ? who : 'Automático' } : null;
    }
    default:
      return null;
  }
}
