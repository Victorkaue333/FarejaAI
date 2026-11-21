import { apiFetch } from '@/lib/api/client';
import { mockDelay, mockProblem } from '@/lib/api/mock';
import { isMock } from '@/lib/env';

// --- tipos (docs/contracts/openapi.backend.v1.yaml: CampaignFollowup, FollowupSettings) ---

export type FollowupStatus = 'DRAFTED' | 'APPROVED' | 'SENT' | 'FAILED' | 'CANCELLED' | 'DISCARDED';
export interface Followup {
  id: string;
  campaign_id: string;
  campaign_lead_id: string;
  lead_id: string;
  company_name: string | null;
  status: FollowupStatus;
  text: string;
  draft_source: 'AI' | 'TEMPLATE';
  needs_review: boolean;
  review_notes: string[];
  due_on: string;
  approved_at: string | null;
  sent_at: string | null;
  failure_code: string | null;
  cancel_reason: string | null;
  created_at: string;
}
export interface FollowupSettings {
  campaign_id: string;
  after_business_days: number;
}
export interface FollowupApproval {
  approved: string[];
  skipped: { id: string; reason: string }[];
}

const mockItem = (campaignId: string, n: number, company: string): Followup => ({
  id: `f0000000-0000-4000-8000-00000000000${n}`,
  campaign_id: campaignId,
  campaign_lead_id: `c0000000-0000-4000-8000-00000000000${n}`,
  lead_id: `10000000-0000-4000-8000-00000000000${n}`,
  company_name: company,
  status: 'DRAFTED',
  text: `Oi, tudo bem? Aqui é Victor, da VK Software de novo. Passando só para saber se você chegou a ver minha mensagem sobre a ${company}. Faz sentido falarmos sobre isso?\n\nSe não for o momento, é só avisar que eu não mando mais.`,
  draft_source: 'TEMPLATE',
  needs_review: true,
  review_notes: ['TEMPLATE'],
  due_on: new Date().toISOString().slice(0, 10),
  approved_at: null,
  sent_at: null,
  failure_code: null,
  cancel_reason: null,
  created_at: new Date().toISOString(),
});

export const mockFollowups: { items: Followup[]; settings: Record<string, number> } = {
  items: [],
  settings: {},
};
const seed = (campaignId: string) => {
  if (!mockFollowups.items.some((f) => f.campaign_id === campaignId))
    mockFollowups.items.push(
      mockItem(campaignId, 1, 'Padaria Sol'),
      mockItem(campaignId, 2, 'Oficina do Zé'),
    );
};

export async function listFollowups(campaignId: string): Promise<{ items: Followup[] }> {
  if (isMock())
    return mockDelay(() => {
      seed(campaignId);
      return { items: mockFollowups.items.filter((f) => f.campaign_id === campaignId) };
    });
  return apiFetch('/v1/followups', { query: { campaign_id: campaignId } });
}

export async function approveFollowups(ids: string[]): Promise<FollowupApproval> {
  if (isMock())
    return mockDelay(() => {
      const approved: string[] = [];
      for (const f of mockFollowups.items)
        if (ids.includes(f.id) && f.status === 'DRAFTED') {
          f.status = 'APPROVED';
          f.approved_at = new Date().toISOString();
          approved.push(f.id);
        }
      return { approved, skipped: [] };
    });
  return apiFetch('/v1/followups/approval', { method: 'POST', body: { followup_ids: ids } });
}

export async function discardFollowup(id: string): Promise<{ id: string; status: 'DISCARDED' }> {
  if (isMock())
    return mockDelay(() => {
      const f = mockFollowups.items.find((x) => x.id === id);
      if (!f || !['DRAFTED', 'APPROVED'].includes(f.status))
        mockProblem(409, 'FOLLOWUP_NOT_DISCARDABLE', 'Não descartável');
      f.status = 'DISCARDED';
      return { id, status: 'DISCARDED' as const };
    });
  return apiFetch(`/v1/followups/${id}/discard`, { method: 'POST' });
}

export async function updateFollowupText(id: string, text: string) {
  if (isMock())
    return mockDelay(() => {
      const f = mockFollowups.items.find((x) => x.id === id);
      if (f) f.text = text;
      return { id, text, review_notes: f?.review_notes ?? [] };
    });
  return apiFetch<{ id: string; text: string; review_notes: string[] }>(`/v1/followups/${id}`, {
    method: 'PATCH',
    body: { text },
  });
}

export async function getFollowupSettings(campaignId: string): Promise<FollowupSettings> {
  if (isMock())
    return mockDelay(() => ({
      campaign_id: campaignId,
      after_business_days: mockFollowups.settings[campaignId] ?? 2,
    }));
  return apiFetch(`/v1/campaigns/${campaignId}/followup-settings`);
}

export async function saveFollowupSettings(
  campaignId: string,
  after_business_days: number,
): Promise<FollowupSettings> {
  if (isMock())
    return mockDelay(() => {
      mockFollowups.settings[campaignId] = after_business_days;
      return { campaign_id: campaignId, after_business_days };
    });
  return apiFetch(`/v1/campaigns/${campaignId}/followup-settings`, {
    method: 'PUT',
    body: { after_business_days },
  });
}
