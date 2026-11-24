import { apiFetch } from '@/lib/api/client';
import type {
  CandidatesPage,
  CandidateView,
  LeadCandidate,
  ProspectingEstimate,
  ProspectingRun,
  ProspectingSearchRequest,
  ProspectingSourceInfo,
} from '@/lib/api/contracts';
import { mockDelay, mockProblem } from '@/lib/api/mock';
import { routeNotInContract } from '@/lib/api/pending';
import type { Page } from '@/lib/api/provisional';
import { isMock, MOCK_PROSPECTING_SOURCE } from '@/lib/env';
import { mockLeads } from '@/features/crm/mocks/leads';
import { cityOf, nicheLabel } from '../lib/display';
import { candidateView } from '../lib/eligibility';
import {
  advanceScraperRun,
  buildScraperEstimate,
  scraperAllCandidates,
  scraperHistory,
  scraperLiveCandidates,
  scraperQuotaSeed,
} from '../mocks/maps-scraper';
import { buildMockEstimate, mockCandidates, mockRun, MOCK_RUN_ID } from '../mocks/prospecting';

// Cenário maps_scraper do mock (env NEXT_PUBLIC_MOCK_PROSPECTING_SOURCE); o padrão segue o da Places.
const scraperMock = MOCK_PROSPECTING_SOURCE === 'maps_scraper';
const history = scraperMock ? scraperHistory() : [];

// Estado em memória do mock (importações e decisões de revisão persistem na aba).
const store = {
  candidates: structuredClone(scraperMock ? scraperAllCandidates : mockCandidates),
  runs: scraperMock ? history.map((h) => h.run) : [structuredClone(mockRun)],
  polls: new Map<string, number>(),
  importKeys: new Map<string, { created: number; duplicates: number }>(),
  /** maps_scraper: empresas de cada caçada (as outras execuções do mock compartilham o conjunto). */
  runPlaces: new Map(history.map((h) => [h.run.id, h.placeIds])),
  estimates: new Map<string, ProspectingSearchRequest>(),
  quota: structuredClone(scraperQuotaSeed),
};

/** GET /v1/prospecting/source — fonte configurada no servidor, antes de qualquer estimativa. */
export function getProspectingSource(): Promise<ProspectingSourceInfo> {
  if (!isMock()) return apiFetch<ProspectingSourceInfo>('/v1/prospecting/source');
  return mockDelay(() =>
    scraperMock
      ? { source: 'maps_scraper', simulated: false, scraper_quota: store.quota }
      : { source: 'google_places', simulated: false, scraper_quota: null },
  );
}

/** Mesmas travas de contenção do servidor, para o mock exercitar as mensagens de erro. */
function checkScraperQuota(request: ProspectingSearchRequest) {
  const q = store.quota;
  const future = (at: string | null) => !!at && new Date(at).getTime() > Date.now();
  if (request.mode === 'neighborhoods' && !q.neighborhood_mode_enabled)
    mockProblem(422, 'NEIGHBORHOOD_MODE_DISABLED', 'Modo bairro a bairro desligado');
  if (future(q.blocked_until)) mockProblem(503, 'SCRAPER_BLOCKED', 'Coleta bloqueada');
  if (q.busy) mockProblem(409, 'SCRAPER_BUSY', 'Já há uma busca em andamento');
  if (q.searches_left_today <= 0) mockProblem(429, 'SCRAPER_DAILY_LIMIT', 'Limite diário');
  if (future(q.next_allowed_at) && !request.skip_interval)
    mockProblem(429, 'SCRAPER_INTERVAL', 'Intervalo mínimo');
}

/** GET /v1/prospecting/searches — última execução para abrir a página com resultados. */
export async function listSearches(): Promise<ProspectingRun[]> {
  if (isMock()) return mockDelay(store.runs);
  const page = await apiFetch<Page<ProspectingRun>>('/v1/prospecting/searches');
  return page.items;
}

/** POST /v1/prospecting/estimates — sem chamada ao Google (FR-PROS-002). */
export async function estimateSearch(
  request: ProspectingSearchRequest,
): Promise<ProspectingEstimate> {
  if (isMock() && scraperMock) {
    checkScraperQuota(request);
    const estimate = buildScraperEstimate(request, store.quota);
    store.estimates.set(estimate.estimate_id, estimate.request);
    return mockDelay(estimate, 500);
  }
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
  if (scraperMock) {
    const request = store.estimates.get(estimateId);
    if (!request) return mockProblem(410, 'ESTIMATE_EXPIRED', 'Estimativa expirada');
    checkScraperQuota(request);
    const now = Date.now();
    store.quota = {
      ...store.quota,
      busy: true,
      searches_left_today: store.quota.searches_left_today - 1,
      next_allowed_at: new Date(now + store.quota.min_interval_minutes * 60_000).toISOString(),
    };
    const run: ProspectingRun = {
      id: crypto.randomUUID(),
      estimate_id: estimateId,
      status: 'QUEUED',
      calls_made: 0,
      candidates_count: 0,
      source: 'maps_scraper',
      error: null,
      created_at: new Date(now).toISOString(),
      finished_at: null,
      request,
      progress: { stage: 'queued', percent: 0, places: 0, log: [] },
    };
    store.runs.unshift(run);
    store.runPlaces.set(
      run.id,
      scraperLiveCandidates.map((c) => c.place_id),
    );
    return mockDelay(run, 400);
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
  if (run.source === 'maps_scraper') {
    if (run.status === 'QUEUED' || run.status === 'RUNNING') {
      advanceScraperRun(run, polls);
      if (run.progress?.stage === 'done') store.quota = { ...store.quota, busy: false };
    }
    return mockDelay(run, 300);
  }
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

/** Empresas da execução: maps_scraper revela só as que a coleta já achou (pinos chegando ao vivo). */
function runCandidates(runId: string): LeadCandidate[] {
  const ids = store.runPlaces.get(runId);
  if (!ids) return store.candidates;
  const run = store.runs.find((r) => r.id === runId);
  const live = run && (run.status === 'QUEUED' || run.status === 'RUNNING');
  const visible = live ? ids.slice(0, run.progress?.places ?? 0) : ids;
  return store.candidates.filter((c) => visible.includes(c.place_id));
}

function mockCounts(list: LeadCandidate[]): CandidatesPage['counts'] {
  const counts = {
    new: 0,
    previous: 0,
    uncertain: 0,
    previous_by_reason: {} as Record<string, number>,
  };
  for (const c of list) {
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
  // Fora do cenário maps_scraper o mock usa o mesmo conjunto fictício para qualquer execução.
  return mockDelay(() => {
    const list = runCandidates(runId);
    return {
      items: list.filter((c) => candidateView(c) === view),
      counts: mockCounts(list),
      next_cursor: null,
    };
  });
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
  if (c.source === 'maps_scraper' && !c.details)
    return mockProblem(409, 'SCRAPER_REFETCH_REQUIRED', 'Refaça a busca');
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

export interface ImportResult {
  created: number;
  duplicates: number;
  /** Lead de cada empresa importada ou já existente (ausente em servidor antigo). */
  leads?: { place_id: string; lead_id: string }[];
}

/** POST /v1/prospecting/searches/{runId}/import — deduplica por place_id (FR-LEAD-001). */
export async function importCandidates(
  runId: string,
  placeIds: string[],
  idempotencyKey: string,
): Promise<ImportResult> {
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
  const leads: { place_id: string; lead_id: string }[] = [];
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
      leads.push({ place_id: placeId, lead_id: c.duplicate_of_lead_id });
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
    leads.push({ place_id: placeId, lead_id: id });
  }
  const result = { created, duplicates, leads };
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
