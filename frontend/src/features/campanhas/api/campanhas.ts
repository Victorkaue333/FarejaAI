import { apiFetch, newId } from '@/lib/api/client';
import type { LeadStatus } from '@/lib/api/contracts';
import { mockDelay, mockProblem } from '@/lib/api/mock';
import { isMock } from '@/lib/env';

/** openapi.backend.v1.yaml → CampaignConfig / Campaign / CampaignDetail / CampaignSelection (tag campaigns). */
export type WebsiteFilter = 'ANY' | 'NO_WEBSITE' | 'SOCIAL_ONLY' | 'NO_SITE_OR_SOCIAL';
export type SelectableStatus = 'NEW' | 'RESEARCHED' | 'QUALIFIED' | 'CONTACT_ALLOWED';
export type Gap = 'NO_WEBSITE' | 'SOCIAL_ONLY' | 'LOW_RATING' | 'FEW_REVIEWS';
export interface SendWindow {
  start: number;
  end: number;
}

export interface CampaignConfig {
  name: string;
  filters: {
    /** Nichos (seleção diária "top N por nicho"); ausente na lista explícita. */
    niches?: string[];
    /** Lista explícita de leads (seleção da Prospecção/CRM): entram direto, com as exclusões obrigatórias. */
    lead_ids?: string[];
    city?: string;
    statuses: SelectableStatus[];
    website: WebsiteFilter;
    min_score: number;
  };
  per_niche_limit: number;
  daily_cap: number;
  send_windows: SendWindow[];
  min_interval_seconds: number;
  send_mode: 'AUTO' | 'MANUAL';
  recontact_days: number;
  max_daily_failures: number;
}

export interface Campaign extends CampaignConfig {
  id: string;
  channel: 'SIMULATED' | 'WHATSAPP' | 'EMAIL' | 'PHONE';
  status: 'DRAFT' | 'APPROVED' | 'SCHEDULED' | 'RUNNING' | 'COMPLETED' | 'CANCELLED';
  paused: boolean;
  paused_at: string | null;
  pause_reason: string | null;
  legal_basis_note: string | null;
  approved_at: string | null;
  created_at: string;
  counts?: Partial<Record<CampaignLeadStatus, number>>;
}

export type CampaignLeadStatus =
  'PENDING_DRAFT' | 'DRAFTED' | 'APPROVED' | 'REJECTED' | 'SENT' | 'FAILED';
export interface CampaignLead {
  id: string;
  lead_id: string;
  niche: string | null;
  status: CampaignLeadStatus;
  company_name: string | null;
  phone: string | null;
  score: number | null;
  lead_status: LeadStatus;
  gaps: Gap[];
  text: string | null;
  edited: boolean;
  draft_source: 'AI' | 'TEMPLATE' | null;
  needs_review: boolean;
  review_notes: string[];
  approved_at: string | null;
  sent_at: string | null;
  sent_manually: boolean;
  failure_code: string | null;
  sending: boolean;
  replied: boolean;
}
export interface CampaignDetail extends Campaign {
  leads: CampaignLead[];
  today: {
    date: string;
    timezone: string;
    sent: number;
    daily_cap: number;
    scheduled: number;
    awaiting_review: number;
    generating: number;
    replies: number;
    opt_outs: number;
    failures: number;
    next_window: { today: boolean; start: string } | null;
  };
}
export interface CampaignSelection {
  niches: {
    niche: string;
    leads: {
      lead_id: string;
      company_name: string | null;
      score: number | null;
      status: LeadStatus;
      niche?: string | null;
      gaps: Gap[];
    }[];
  }[];
  excluded: Partial<Record<string, number>>;
  /** Lista explícita: quem ficou de fora e por quê (um a um). */
  excluded_leads?: { lead_id: string; company_name: string | null; reason: string }[];
}
export interface LegalBasis {
  basis: 'LEGITIMATE_INTEREST';
  justification: string;
  opt_out_in_message: true;
}

// Campanha envia mensagem de verdade: no modo de demonstração não há dados fictícios que pareçam reais.
const needsBackend = () =>
  mockProblem(
    409,
    'MOCK_UNSUPPORTED',
    'Indisponível na demonstração',
    'Campanhas só funcionam com o servidor real, fora do modo de demonstração.',
  );

export async function listCampaigns(): Promise<{ items: Campaign[] }> {
  if (isMock()) return mockDelay({ items: [] });
  return apiFetch('/v1/campaigns');
}
export async function getCampaign(id: string): Promise<CampaignDetail> {
  if (isMock()) return needsBackend();
  return apiFetch(`/v1/campaigns/${id}`);
}
export async function previewCampaign(body: CampaignConfig): Promise<CampaignSelection> {
  if (isMock()) return needsBackend();
  return apiFetch('/v1/campaigns/preview', { method: 'POST', body });
}
export async function createCampaign(body: CampaignConfig): Promise<Campaign> {
  if (isMock()) return needsBackend();
  return apiFetch('/v1/campaigns', { method: 'POST', body });
}
export async function requestDrafts(id: string) {
  if (isMock()) return needsBackend();
  return apiFetch<{
    status: 'DRAFTS_QUEUED';
    selected: number;
    pending: number;
    excluded_leads?: CampaignSelection['excluded_leads'];
  }>(`/v1/campaigns/${id}/drafts`, {
    method: 'POST',
  });
}
export async function updateCampaignLead(
  id: string,
  rowId: string,
  body: { text?: string; action?: 'REJECT' | 'RESTORE' },
) {
  if (isMock()) return needsBackend();
  return apiFetch<{
    id: string;
    status: CampaignLeadStatus;
    text: string | null;
    review_notes: string[];
  }>(`/v1/campaigns/${id}/leads/${rowId}`, { method: 'PATCH', body });
}
export async function approveCampaign(id: string, ids: string[], legal_basis: LegalBasis) {
  if (isMock()) return needsBackend();
  return apiFetch<{ approved: string[]; rejected: { id: string; code: string; detail: string }[] }>(
    `/v1/campaigns/${id}/approval`,
    { method: 'POST', body: { campaign_lead_ids: ids, legal_basis } },
  );
}
export async function scheduleCampaign(id: string): Promise<Campaign> {
  if (isMock()) return needsBackend();
  return apiFetch(`/v1/campaigns/${id}/schedule`, { method: 'POST', idempotencyKey: newId() });
}
export async function setCampaignPaused(id: string, paused: boolean): Promise<Campaign> {
  if (isMock()) return needsBackend();
  return apiFetch(`/v1/campaigns/${id}/${paused ? 'pause' : 'resume'}`, {
    method: 'POST',
    body: {},
  });
}
export async function markManualSent(id: string, rowId: string) {
  if (isMock()) return needsBackend();
  return apiFetch<{ id: string; status: 'SENT'; sent_at: string }>(
    `/v1/campaigns/${id}/leads/${rowId}/manual-sent`,
    {
      method: 'POST',
      idempotencyKey: newId(),
    },
  );
}
