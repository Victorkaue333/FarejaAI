import { z } from 'zod';
import {
  fetchAll,
  fetchAllPages,
  isTruncated,
  markTruncated,
  parseWire,
  toLead,
  toOpportunity,
  wire,
} from '@/lib/api/adapters';
import { apiFetch, newId } from '@/lib/api/client';
import type { LeadStatus } from '@/lib/api/contracts';
import { mockDelay, mockProblem } from '@/lib/api/mock';
import type { Activity, Lead, Opportunity } from '@/lib/api/provisional';
import { isMock } from '@/lib/env';
import { type CrmOpportunity, OPPORTUNITY_STAGES, opportunityStageOf } from '../lib/crm-params';
import { checkUserTransition } from '../lib/lead-fsm';
import {
  type ActivityType,
  type LeadTimeline,
  timelineWire,
  toLeadTimeline,
} from '../lib/timeline';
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
  const [page, names] = await Promise.all([
    fetchAllPages('/v1/leads', wire.lead, 'A lista de leads', filters),
    ownerNames(),
  ]);
  return markTruncated(
    page.items.map((w) => withOwner(w, names)),
    page.truncated,
  );
}

/** GET /v1/leads/{id} — lead fora da lista carregada (ex.: conversa recém-aberta). */
export async function getLead(id: string): Promise<Lead> {
  const [raw, names] = await Promise.all([apiFetch<unknown>(`/v1/leads/${id}`), ownerNames()]);
  return withOwner(parseWire(wire.lead, raw, 'O lead'), names);
}

const membersWire = z.object({
  items: z.array(z.object({ user_id: z.string(), display_name: z.string().nullish() })),
});

/** Responsável = dono do lead (owner_user_id) com o nome da lista de membros da organização. */
async function ownerNames(): Promise<Map<string, string>> {
  try {
    const raw = await apiFetch<unknown>('/v1/organizations/current/members');
    return new Map(
      parseWire(membersWire, raw, 'A lista de membros').items.flatMap((m) =>
        m.display_name ? [[m.user_id, m.display_name] as const] : [],
      ),
    );
  } catch {
    // Sem a lista de membros o CRM continua; só o responsável fica em branco.
    return new Map();
  }
}

const withOwner = (w: z.output<typeof wire.lead>, names: Map<string, string>): Lead => ({
  ...toLead(w),
  owner_name: (w.owner_user_id && names.get(w.owner_user_id)) || null,
});

/** Índice id → lead para juntar oportunidades e conversas ao lead (o backend só manda lead_id). */
export async function leadsById(): Promise<Map<string, Lead>> {
  const leads = await listLeads();
  // Índice incompleto: quem junta por lead_id (conversas) também fica incompleto e precisa avisar.
  return markTruncated(new Map(leads.map((l) => [l.id, l])), isTruncated(leads));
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
            idempotencyKey: newId(),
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
  lostReason?: 'PROPOSAL_REJECTED' | 'NO_INTEREST',
): Promise<void> {
  if (!isMock()) {
    await apiFetch<unknown>(`/v1/leads/${leadId}/transitions`, {
      method: 'POST',
      body: { to, reason, ...(lostReason && { lost_reason: lostReason }) },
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

/**
 * PATCH /v1/leads/{id}/phone — telefone corrigido por uma pessoa (ex.: lead só com fixo). O backend normaliza (DDD
 * 55 incluso), aceita celular ou fixo BR, troca o número usado no WhatsApp sem apagar histórico e recusa (409) contato
 * com opt-out/supressão.
 */
export async function updateLeadPhone(id: string, phone: string): Promise<void> {
  const clean = phone.trim();
  if (clean.replace(/\D/g, '').length < 10)
    return mockProblem(422, 'PHONE_INVALID', 'Telefone inválido', 'Informe o número com DDD.');
  if (!isMock()) {
    await apiFetch(`/v1/leads/${id}/phone`, { method: 'PATCH', body: { phone: clean } });
    return;
  }
  await mockDelay(null, 300);
  const lead = store.leads.find((l) => l.id === id);
  if (!lead) return mockProblem(404, 'NOT_FOUND', 'Lead não encontrado');
  lead.phone = clean;
}

// --- Histórico, notas e próxima ação (FR-CRM-002) ---

/** GET /v1/leads/{leadId}/timeline: atividades, notas, etapas e propostas do lead. */
export async function getLeadTimeline(leadId: string): Promise<LeadTimeline> {
  if (isMock()) {
    return mockDelay(() => {
      const opp = store.opportunities.find((o) => o.lead_id === leadId);
      return {
        truncated: false,
        last_contact_at: opp?.last_contact_at ?? null,
        next_action: opp?.next_action
          ? { activity_id: `next-${opp.id}`, opportunity_id: opp.id, ...opp.next_action }
          : null,
        items: structuredClone(opp?.activities ?? mockNotes.get(leadId) ?? []),
      };
    }, 200);
  }
  return toLeadTimeline(
    parseWire(
      timelineWire,
      await apiFetch<unknown>(`/v1/leads/${leadId}/timeline`),
      'O histórico do lead',
    ),
  );
}

const mockNotes = new Map<string, Activity[]>();
const mockEntry = (kind: Activity['kind'], summary: string): Activity => ({
  id: crypto.randomUUID(),
  kind,
  summary,
  author_name: 'Usuária Demonstração',
  created_at: new Date().toISOString(),
});

/** Nota no lead (PATCH /v1/leads/{id} { note }): vale também para lead sem oportunidade. */
export async function addLeadNote(leadId: string, note: string): Promise<void> {
  const clean = note.trim();
  if (!clean || clean.length > 5000)
    return mockProblem(
      422,
      'VALIDATION_FAILED',
      'Nota inválida',
      'Escreva de 1 a 5.000 caracteres.',
    );
  if (!isMock()) {
    await apiFetch(`/v1/leads/${leadId}`, { method: 'PATCH', body: { note: clean } });
    return;
  }
  await mockDelay(null, 200);
  const opp = store.opportunities.find((o) => o.lead_id === leadId);
  const list = opp?.activities ?? mockNotes.get(leadId) ?? [];
  list.unshift(mockEntry('NOTE', clean));
  if (!opp) mockNotes.set(leadId, list);
}

/** POST /v1/opportunities/{id}/activities. TASK com `due_at` = próxima ação. */
export async function addActivity(
  opportunityId: string,
  body: { type: ActivityType; description?: string; due_at?: string },
): Promise<void> {
  if (body.type === 'TASK' && !body.due_at)
    return mockProblem(
      422,
      'VALIDATION_FAILED',
      'Data obrigatória',
      'Informe quando fazer a próxima ação.',
    );
  if (!isMock()) {
    await apiFetch(`/v1/opportunities/${opportunityId}/activities`, { method: 'POST', body });
    return;
  }
  await mockDelay(null, 200);
  const opp = store.opportunities.find((o) => o.id === opportunityId);
  if (!opp) return mockProblem(404, 'NOT_FOUND', 'Oportunidade não encontrada');
  if (body.type === 'TASK' && body.due_at)
    opp.next_action = { label: body.description || 'Próxima ação', due_at: body.due_at };
  opp.activities.unshift(mockEntry(body.type === 'TASK' ? 'TASK' : 'NOTE', body.description ?? ''));
}

/** PATCH /v1/opportunities/{id}/activities/{activityId} { completed: true }. */
export async function completeActivity(opportunityId: string, activityId: string): Promise<void> {
  if (!isMock()) {
    await apiFetch(`/v1/opportunities/${opportunityId}/activities/${activityId}`, {
      method: 'PATCH',
      body: { completed: true },
    });
    return;
  }
  await mockDelay(null, 200);
  const opp = store.opportunities.find((o) => o.id === opportunityId);
  if (opp) opp.next_action = null;
}
