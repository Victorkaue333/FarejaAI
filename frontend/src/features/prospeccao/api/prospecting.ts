import { apiFetch } from '@/lib/api/client';
import type {
  CandidatesPage,
  CandidateView,
  LeadCandidate,
  ProspectingEstimate,
  ProspectingRun,
  ProspectingSearchRequest,
} from '@/lib/api/contracts';
import { mockDelay, mockProblem } from '@/lib/api/mock';
import { routeNotInContract } from '@/lib/api/pending';
import type { Page } from '@/lib/api/provisional';
import { isMock } from '@/lib/env';
import { mockLeads } from '@/features/crm/mocks/leads';
import { cityOf, nicheLabel } from '../lib/display';
import { candidateView } from '../lib/eligibility';
import { buildMockEstimate, mockCandidates, mockRun, MOCK_RUN_ID } from '../mocks/prospecting';

// Estado em memória do mock (importações e decisões de revisão persistem na aba).
const store = {
  candidates: structuredClone(mockCandidates),
  runs: [structuredClone(mockRun)],
  polls: new Map<string, number>(),
  importKeys: new Map<string, { created: number; duplicates: number }>(),
};

/** GET /v1/prospecting/searches — última execução para abrir a página com resultados. */
export async function listSearches(): Promise<ProspectingRun[]> {
  if (isMock()) return mockDelay(store.runs);
  const page = await apiFetch<Page<ProspectingRun>>('/v1/prospecting/searches');
  return page.items;
}

/** POST /v1/prospecting/estimates — sem chamada ao Google (FR-PROS-002). */
export function estimateSearch(request: ProspectingSearchRequest): Promise<ProspectingEstimate> {
  if (isMock()) return mockDelay(buildMockEstimate(request), 500);
  return apiFetch<ProspectingEstimate>('/v1/prospecting/estimates', {
    method: 'POST',
    body: request,
  });
}

/** POST /v1/prospecting/searches — ação paga no modo real; exige estimativa válida. */
export async function runSearch(
  estimateId: string,
  idempotencyKey: string,
): Promise<ProspectingRun> {
  if (!isMock()) {
    return apiFetch<ProspectingRun>('/v1/prospecting/searches', {
      method: 'POST',
      body: { estimate_id: estimateId },
      idempotencyKey,
    });
  }
  const run: ProspectingRun = {
    ...structuredClone(mockRun),
    id: crypto.randomUUID(),
    estimate_id: estimateId,
    status: 'QUEUED',
    calls_made: 0,
    candidates_count: 0,
    created_at: new Date().toISOString(),
    finished_at: null,
  };
  store.runs.unshift(run);
  return mockDelay(run, 400);
}

/** GET /v1/prospecting/searches/{runId} — o mock conclui na segunda consulta. */
export async function getSearch(runId: string): Promise<ProspectingRun> {
  if (!isMock()) return apiFetch<ProspectingRun>(`/v1/prospecting/searches/${runId}`);
  const run = store.runs.find((r) => r.id === runId);
  if (!run) return mockProblem(404, 'SEARCH_NOT_FOUND', 'Busca não encontrada');
  const polls = (store.polls.get(runId) ?? 0) + 1;
  store.polls.set(runId, polls);
  if (run.status !== 'COMPLETED') {
    run.status = polls >= 2 ? 'COMPLETED' : 'RUNNING';
    if (run.status === 'COMPLETED') {
      run.calls_made = mockRun.calls_made;
      run.candidates_count = mockRun.candidates_count;
      run.finished_at = new Date().toISOString();
    }
  }
  return mockDelay(run, 300);
}

function mockCounts(): CandidatesPage['counts'] {
  const counts = {
    new: 0,
    previous: 0,
    uncertain: 0,
    previous_by_reason: {} as Record<string, number>,
  };
  for (const c of store.candidates) {
    const view = candidateView(c);
    counts[view] += 1;
    if (view === 'previous' && c.exclusion_reason) {
      counts.previous_by_reason[c.exclusion_reason] =
        (counts.previous_by_reason[c.exclusion_reason] ?? 0) + 1;
    }
  }
  return counts;
}

/** GET /v1/prospecting/searches/{runId}/candidates?view= (FR-PROS-004, FR-LEAD-005). */
export function listCandidates(runId: string, view: CandidateView): Promise<CandidatesPage> {
  if (!isMock()) {
    return apiFetch<CandidatesPage>(`/v1/prospecting/searches/${runId}/candidates`, {
      query: { view },
    });
  }
  void runId; // o mock usa o mesmo conjunto fictício para qualquer execução
  return mockDelay(() => ({
    items: store.candidates.filter((c) => candidateView(c) === view),
    counts: mockCounts(),
    next_cursor: null,
  }));
}

/** POST /v1/prospecting/candidates/{placeId}/details — Place Details sob demanda (FR-PROS-005). */
export async function fetchCandidateDetails(
  placeId: string,
  idempotencyKey: string,
): Promise<LeadCandidate> {
  if (!isMock()) {
    return apiFetch<LeadCandidate>(
      `/v1/prospecting/candidates/${encodeURIComponent(placeId)}/details`,
      {
        method: 'POST',
        idempotencyKey,
      },
    );
  }
  const c = store.candidates.find((x) => x.place_id === placeId);
  if (!c) return mockProblem(404, 'CANDIDATE_NOT_FOUND', 'Empresa não encontrada');
  if (!c.details) {
    c.details = {
      website_uri: null,
      national_phone_number: '(31) 5555-0299',
      rating: 4.4,
      user_rating_count: 87,
      photo_count: 12,
    };
    c.signals = {
      has_website: false,
      website_is_social_only: false,
      has_phone: true,
      website_reachable: null,
    };
    c.fields_requested = [
      ...c.fields_requested,
      'websiteUri',
      'nationalPhoneNumber',
      'rating',
      'userRatingCount',
      'photos',
    ];
  }
  return mockDelay(c, 600);
}

/** POST /v1/prospecting/searches/{runId}/import — deduplica por place_id (FR-LEAD-001). */
export async function importCandidates(
  runId: string,
  placeIds: string[],
  idempotencyKey: string,
): Promise<{ created: number; duplicates: number }> {
  if (!isMock()) {
    return apiFetch(`/v1/prospecting/searches/${runId}/import`, {
      method: 'POST',
      body: { place_ids: placeIds },
      idempotencyKey,
    });
  }
  const previous = store.importKeys.get(idempotencyKey);
  if (previous) return mockDelay(previous);
  let created = 0;
  let duplicates = 0;
  for (const placeId of placeIds) {
    const c = store.candidates.find((x) => x.place_id === placeId);
    if (!c) continue;
    if (c.prospecting_status === 'DO_NOT_CONTACT') {
      return mockProblem(
        409,
        'CONTACT_SUPPRESSED',
        'Empresa com supressão de contato',
        'Empresas marcadas como não contatar não podem ser importadas.',
      );
    }
    if (c.duplicate_of_lead_id && mockLeads.some((l) => l.id === c.duplicate_of_lead_id)) {
      duplicates += 1;
      continue;
    }
    const id = crypto.randomUUID();
    mockLeads.unshift({
      id,
      company_name: c.display_name,
      identity_source: 'google_places',
      contact_simulated: false,
      niche: nicheLabel(c),
      city: cityOf(c),
      status: 'NEW',
      score: c.score,
      score_breakdown: c.score_breakdown,
      rules_version: c.rules_version,
      tags: ['importado'],
      owner_name: null,
      website_uri: c.details?.website_uri ?? null,
      phone: c.details?.national_phone_number ?? null,
      place_id: c.place_id,
      conversation_id: null,
      updated_at: new Date().toISOString(),
    });
    c.duplicate_of_lead_id = id;
    created += 1;
  }
  const result = { created, duplicates };
  store.importKeys.set(idempotencyKey, result);
  return mockDelay(result, 400);
}

/**
 * Decisão humana sobre identidade incerta. O contrato v1 ainda NÃO tem rota para isso
 * (pedido ao Tech Lead); no modo api a ação falha explicitamente.
 */
export async function resolveUncertainMatch(
  placeId: string,
  decision: 'SAME' | 'DIFFERENT',
): Promise<void> {
  if (!isMock()) return routeNotInContract('A decisão de revisão de duplicatas');
  const c = store.candidates.find((x) => x.place_id === placeId);
  if (!c) return mockProblem(404, 'CANDIDATE_NOT_FOUND', 'Empresa não encontrada');
  if (decision === 'SAME') {
    c.prospecting_status = 'LEAD_SAVED';
    c.exclusion_reason = 'ALREADY_LEAD';
    c.match = { ...c.match, confidence: 'HIGH' };
  } else {
    c.match = { method: 'NONE', confidence: 'NONE', matched_company_id: null };
    c.duplicate_of_lead_id = null;
  }
  await mockDelay(null, 300);
}

export const DEFAULT_RUN_ID = MOCK_RUN_ID;
