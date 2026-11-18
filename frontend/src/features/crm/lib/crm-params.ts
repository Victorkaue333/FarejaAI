import { LEAD_STATUSES, type LeadStatus } from '@/lib/api/contracts';
import type { Opportunity } from '@/lib/api/provisional';
import { inPeriod, parsePeriod, type Period, periodQuery } from '@/features/dashboard/lib/period';

/**
 * Filtros do CRM na URL (sincronizados com a tela; voltar/avançar e recarregar restauram o estado):
 * - `view=kanban|table|opportunities` (padrão kanban; com `stage` e sem `view`, abre oportunidades)
 * - `status=<LeadStatus>` — filtra leads
 * - `stage=open|INTERESTED|PROPOSAL|NEGOTIATION|WON|LOST` — estágio da oportunidade (`open` = não fechada)
 * - `period=today|7d|30d|custom&from&to` — mesmo formato do Dashboard
 * - `tag=<tag>`, `lead=<id>` (drawer aberto)
 */
export const CRM_VIEWS = ['kanban', 'table', 'opportunities'] as const;
export type CrmView = (typeof CRM_VIEWS)[number];
export const OPPORTUNITY_STAGES = ['INTERESTED', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST'] as const;
export type OpportunityStage = (typeof OPPORTUNITY_STAGES)[number];
export type StageFilter = 'open' | OpportunityStage;

export const stageLabels: Record<StageFilter, string> = {
  open: 'Abertas',
  INTERESTED: 'Interesse',
  PROPOSAL: 'Proposta',
  NEGOTIATION: 'Negociação',
  WON: 'Ganhas',
  LOST: 'Perdidas',
};

/** Oportunidade com o estágio e a data de fechamento do backend (o adaptador comum não os guarda). */
export type CrmOpportunity = Opportunity & {
  stage?: OpportunityStage;
  closed_at?: string | null;
};

export interface CrmFilters {
  view: CrmView;
  status: LeadStatus | null;
  stage: StageFilter | null;
  tag: string | null;
  period: Period | null;
  lead: string | null;
}

type Params = Pick<URLSearchParams, 'get'> | null | undefined;
const oneOf = <T extends string>(list: readonly T[], v: string | null | undefined): T | null =>
  v && (list as readonly string[]).includes(v) ? (v as T) : null;

/** Valores desconhecidos são ignorados (link antigo ou digitado à mão não quebra a tela). */
export function parseCrmParams(params: Params): CrmFilters {
  const stage = oneOf<StageFilter>(['open', ...OPPORTUNITY_STAGES], params?.get('stage'));
  return {
    view: oneOf(CRM_VIEWS, params?.get('view')) ?? (stage ? 'opportunities' : 'kanban'),
    status: oneOf(LEAD_STATUSES, params?.get('status')),
    stage,
    tag: params?.get('tag') || null,
    period: parsePeriod(params),
    lead: params?.get('lead') || null,
  };
}

/** Query string com os filtros não padrão; mantém a ordem estável para links comparáveis. */
export function crmSearch(f: Partial<CrmFilters>): string {
  const q = new URLSearchParams();
  // kanban é o padrão; só fica explícito se houver `stage` (que sozinho abriria oportunidades)
  if (f.view && (f.view !== 'kanban' || f.stage)) q.set('view', f.view);
  if (f.status) q.set('status', f.status);
  if (f.stage) q.set('stage', f.stage);
  if (f.tag) q.set('tag', f.tag);
  if (f.period) for (const [k, v] of Object.entries(periodQuery(f.period))) q.set(k, v);
  if (f.lead) q.set('lead', f.lead);
  return q.toString();
}

export const crmHref = (f: Partial<CrmFilters>) => {
  const s = crmSearch(f);
  return s ? `/crm?${s}` : '/crm';
};

/** Estágio da oportunidade; sem o dado do backend, deriva do LeadStatus do lead (mesma tabela do backend). */
export function opportunityStageOf(o: CrmOpportunity): OpportunityStage {
  if (o.stage) return o.stage;
  const s = o.lead.status;
  return s === 'WON' || s === 'LOST' || s === 'PROPOSAL' ? s : 'INTERESTED';
}

export const matchesStage = (o: CrmOpportunity, f: StageFilter | null) => {
  if (!f) return true;
  const s = opportunityStageOf(o);
  return f === 'open' ? s !== 'WON' && s !== 'LOST' : s === f;
};

/** Fechadas contam pela data de fechamento; as demais, pela última atualização do lead. */
export const opportunityInPeriod = (o: CrmOpportunity, p: Period | null) =>
  !p || inPeriod(o.closed_at ?? o.lead.updated_at, p);
