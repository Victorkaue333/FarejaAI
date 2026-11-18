import { z } from 'zod';
import { fetchAll, parseWire, toLead, toOpportunity, wire } from '@/lib/api/adapters';
import { apiFetch } from '@/lib/api/client';
import type { LeadStatus } from '@/lib/api/contracts';
import { mockDelay, mockProblem } from '@/lib/api/mock';
import type { Lead, Opportunity } from '@/lib/api/provisional';
import { isMock } from '@/lib/env';
import { type CrmOpportunity, OPPORTUNITY_STAGES, opportunityStageOf } from '../lib/crm-params';
import { checkUserTransition } from '../lib/lead-fsm';
import { mockLeads, mockOpportunities } from '../mocks/leads';

// Estado em memória do mock, compartilhado com Prospecção e Conversas (mesmos arrays):
// importações e transições persistem enquanto a aba estiver aberta.
const store = { leads: mockLeads, opportunities: mockOpportunities };

/** GET /v1/leads (FR-LEAD-003). */
export async function listLeads(
  filters: { status?: LeadStatus; tag?: string } = {},
): Promise<Lead[]> {
  if (isMock()) {
    return mockDelay(() =>
      store.leads.filter(
        (l) =>
          (!filters.status || l.status === filters.status) &&
          (!filters.tag || l.tags.includes(filters.tag)),
      ),
    );
  }
  return (await fetchAll('/v1/leads', wire.lead, 'A lista de leads', filters)).map(toLead);
}

/** GET /v1/leads/{id} — lead fora da lista carregada (ex.: conversa recém-aberta). */
export async function getLead(id: string): Promise<Lead> {
  return toLead(parseWire(wire.lead, await apiFetch<unknown>(`/v1/leads/${id}`), 'O lead'));
}

/** Índice id → lead para juntar oportunidades e conversas ao lead (o backend só manda lead_id). */
export async function leadsById(): Promise<Map<string, Lead>> {
  return new Map((await listLeads()).map((l) => [l.id, l]));
}

// Estágio e data de fechamento vêm do backend; o adaptador comum (wire.opportunity) os descarta.
const opportunityWire = wire.opportunity.extend({
  stage: z.enum(OPPORTUNITY_STAGES),
  closed_at: z.string().nullish(),
});

/** GET /v1/opportunities (FR-CRM-001). */
export async function listOpportunities(): Promise<CrmOpportunity[]> {
  if (isMock()) {
    return mockDelay(() =>
      store.opportunities.map((o) => {
        const lead = store.leads.find((l) => l.id === o.lead_id) ?? o.lead;
        const stage = opportunityStageOf({ ...o, lead });
        const closed = stage === 'WON' || stage === 'LOST';
        return { ...o, lead, stage, closed_at: closed ? lead.updated_at : null };
      }),
    );
  }
  const [items, leads] = await Promise.all([
    fetchAll('/v1/opportunities', opportunityWire, 'A lista de oportunidades'),
    leadsById(),
  ]);
  // Lead ausente da lista completa = dado inconsistente; a oportunidade fica de fora em vez de quebrar a tela.
  return items.flatMap((o) => {
    const lead = leads.get(o.lead_id);
    return lead
      ? [{ ...toOpportunity(o, lead), stage: o.stage, closed_at: o.closed_at ?? null }]
      : [];
  });
}

/** Títulos nunca usam conteúdo da Google (ADR-04, complemento 2): nome confirmado por humano ou genérico. */
export const defaultOpportunityTitle = (confirmedName?: string | null) =>
  confirmedName ? `Oportunidade — ${confirmedName}` : 'Oportunidade';
export const defaultProposalTitle = (confirmedName?: string | null) =>
  confirmedName ? `Proposta — ${confirmedName}` : 'Proposta';

/**
 * Proposta com valor informado por humano (FR-CRM-003). Cria a oportunidade antes, se o
 * lead ainda não tiver uma (POST /v1/opportunities). Corpos das duas rotas não estão
 * definidos no OpenAPI v1: { lead_id, title } e { amount, currency } são proposta do frontend.
 */
export async function registerProposal(
  lead: Lead,
  amount: number,
  title = 'Proposta',
  confirmedName: string | null = null,
): Promise<Opportunity> {
  if (!(amount > 0))
    return mockProblem(
      422,
      'VALIDATION_ERROR',
      'Valor inválido',
      'Informe um valor maior que zero.',
    );
  if (!isMock()) {
    const existing = (await listOpportunities()).find((o) => o.lead_id === lead.id);
    const opportunity =
      existing ??
      toOpportunity(
        parseWire(
          wire.opportunity,
          await apiFetch<unknown>('/v1/opportunities', {
            method: 'POST',
            body: { lead_id: lead.id, title: defaultOpportunityTitle(confirmedName) },
          }),
          'A oportunidade criada',
        ),
        lead,
      );
    // ProposalBody do backend: title e amount obrigatórios; currency padrão BRL.
    await apiFetch(`/v1/opportunities/${opportunity.id}/proposals`, {
      method: 'POST',
      body: { title, amount, currency: 'BRL' },
    });
    return opportunity;
  }
  await mockDelay(null, 300);
  let opportunity = store.opportunities.find((o) => o.lead_id === lead.id);
  if (!opportunity) {
    opportunity = {
      id: crypto.randomUUID(),
      lead_id: lead.id,
      lead,
      title: defaultOpportunityTitle(confirmedName),
      value_amount: null,
      currency: 'BRL',
      next_action: null,
      last_contact_at: null,
      activities: [],
      studio_project_id: null,
    };
    store.opportunities.push(opportunity);
  }
  opportunity.value_amount = amount;
  opportunity.activities.unshift({
    id: crypto.randomUUID(),
    kind: 'PROPOSAL',
    summary: `${title} registrada: ${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(amount)}`,
    author_name: 'Usuária Demonstração',
    created_at: new Date().toISOString(),
  });
  return structuredClone(opportunity);
}

/** POST /v1/leads/{leadId}/transitions (FR-LEAD-004). Fora da tabela → 409.
 * O backend devolve só { id, status, lost_reason, updated_at }; a tela recarrega a lista. */
export async function transitionLead(
  leadId: string,
  to: LeadStatus,
  reason?: string,
): Promise<void> {
  if (!isMock()) {
    await apiFetch<unknown>(`/v1/leads/${leadId}/transitions`, {
      method: 'POST',
      body: { to, reason },
    });
    return;
  }
  await mockDelay(null, 300);
  const lead = store.leads.find((l) => l.id === leadId);
  if (!lead) return mockProblem(404, 'LEAD_NOT_FOUND', 'Lead não encontrado');
  const check = checkUserTransition(lead.status, to, reason);
  if (!check.ok) {
    return mockProblem(
      check.code === 'REASON_REQUIRED' ? 422 : 409,
      check.code,
      'Transição não permitida',
      check.detail,
    );
  }
  if (to === 'PROPOSAL') {
    const opp = store.opportunities.find((o) => o.lead_id === leadId);
    if (!opp?.value_amount) {
      return mockProblem(
        409,
        'PROPOSAL_REQUIRED',
        'Proposta não registrada',
        'Registre uma proposta com valor informado por uma pessoa antes de mover para Proposta (FR-CRM-003).',
      );
    }
  }
  lead.status = to;
  lead.updated_at = new Date().toISOString();
}

// --- Nome do lead confirmado por humano (ADR-04, complemento 2) ---

/** PATCH /v1/leads/{id}/name — nome confirmado por humano; limpa "nome a confirmar". */
export async function confirmLeadName(id: string, name: string): Promise<void> {
  const clean = name.trim();
  if (!clean || clean.length > 120)
    return mockProblem(422, 'VALIDATION_FAILED', 'Nome inválido', 'Use de 1 a 120 caracteres.');
  if (!isMock()) {
    await apiFetch(`/v1/leads/${id}/name`, { method: 'PATCH', body: { name: clean } });
    return;
  }
  await mockDelay(null, 300);
  const lead = store.leads.find((l) => l.id === id);
  if (!lead) return mockProblem(404, 'NOT_FOUND', 'Lead não encontrado');
  Object.assign(lead, {
    company_name: clean,
    identity_source: 'confirmed',
    confirmed_name: clean,
    name_review_required: false,
  });
}

/** POST /v1/leads/{id}/name/dismiss-review — "manter como está" (sem confirmar outro nome). */
export async function dismissNameReview(id: string): Promise<void> {
  if (!isMock()) {
    await apiFetch(`/v1/leads/${id}/name/dismiss-review`, { method: 'POST' });
    return;
  }
  await mockDelay(null, 300);
  const lead = store.leads.find((l) => l.id === id);
  if (lead) lead.name_review_required = false;
}
