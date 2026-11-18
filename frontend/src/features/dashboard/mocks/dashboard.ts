import { mockConversations } from '@/features/conversas/mocks/conversas';
import { mockLeads, mockOpportunities } from '@/features/crm/mocks/leads';
import type { AnalyticsSummary, RecentActivity } from '@/lib/api/provisional';

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

/** Números FICTÍCIOS para demonstrar o layout; FR-ANALYTICS-001 exige métricas reais no modo api. */
export const mockSummary: AnalyticsSummary = {
  period: { from: minutesAgo(7 * 24 * 60), to: minutesAgo(0) },
  // Só os indicadores de estoque ("agora"); Fechados e Valor ganho do período vêm da série diária.
  kpis: [
    // Contados dos mesmos dados fictícios do CRM e de Conversas, para os números baterem entre telas.
    {
      key: 'leads_found',
      label: 'Leads no CRM',
      value: mockLeads.length,
      unit: 'count',
      delta_pct: null,
    },
    {
      key: 'in_conversation',
      label: 'Conversas abertas',
      value: mockConversations.filter((c) => c.state !== 'CLOSED').length,
      unit: 'count',
      delta_pct: null,
    },
    {
      key: 'hot',
      label: 'Oportunidades abertas',
      value: mockOpportunities.filter((o) => !['WON', 'LOST'].includes(o.lead.status)).length,
      unit: 'count',
      delta_pct: null,
    },
  ],
  // Série e funil migraram para /v1/analytics/timeseries e /funnel (mocks/analytics.ts).
  weekly: [],
  funnel: [],
  goals: [
    { key: 'leads_day', label: '15 leads por dia', current: 12, target: 15, unit: 'leads' },
    { key: 'sites_week', label: '3 sites na semana', current: 1, target: 3, unit: 'sites' },
  ],
};

export const mockActivities: RecentActivity[] = [
  {
    id: 'ra-1',
    kind: 'PROPOSAL',
    title: 'Proposta registrada para PetAmigo',
    detail: 'Valor informado por Ana Ribeiro',
    created_at: minutesAgo(14),
  },
  {
    id: 'ra-2',
    kind: 'CONVERSATION',
    title: 'Nova conversa com VerdeCampo Agronegócios',
    detail: 'Canal simulado',
    created_at: minutesAgo(37),
  },
  {
    id: 'ra-3',
    kind: 'LEADS_FOUND',
    title: '12 empresas novas encontradas',
    detail: 'Restaurantes · Belo Horizonte - MG',
    created_at: minutesAgo(65),
  },
  {
    id: 'ra-4',
    kind: 'HOT',
    title: 'AutoCenter Líder demonstrou interesse',
    detail: 'Sinal sugerido pelo Agente IA, confirmado por humano',
    created_at: minutesAgo(130),
  },
  {
    id: 'ra-5',
    kind: 'GOAL',
    title: 'Meta diária de leads: 80% atingida',
    detail: '12 de 15 leads hoje',
    created_at: minutesAgo(190),
  },
];
