'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CandidateView, ProspectingSearchRequest } from '@/lib/api/contracts';
import { newId } from '@/lib/api/client';
import {
  estimateSearch,
  fetchCandidateDetails,
  getSearch,
  importCandidates,
  listCandidates,
  listSearches,
  resolveUncertainMatch,
  runSearch,
} from '../api/prospecting';

export const prospectingKeys = {
  searches: ['prospecting', 'searches'] as const,
  run: (id: string) => ['prospecting', 'run', id] as const,
  candidates: (id: string, view: CandidateView) => ['prospecting', 'candidates', id, view] as const,
};

export const useSearches = () =>
  useQuery({ queryKey: prospectingKeys.searches, queryFn: listSearches });

export function useRun(runId: string | null) {
  return useQuery({
    queryKey: prospectingKeys.run(runId ?? 'none'),
    queryFn: () => getSearch(runId!),
    enabled: !!runId,
    refetchInterval: (query) =>
      query.state.data && ['QUEUED', 'RUNNING'].includes(query.state.data.status) ? 1500 : false,
  });
}

export function useCandidates(runId: string | null, view: CandidateView, enabled = true) {
  return useQuery({
    queryKey: prospectingKeys.candidates(runId ?? 'none', view),
    queryFn: () => listCandidates(runId!, view),
    enabled: !!runId && enabled,
  });
}

export const useEstimate = () =>
  useMutation({ mutationFn: (request: ProspectingSearchRequest) => estimateSearch(request) });

/** A chave de idempotência nasce com a confirmação: repetir o clique não cobra duas vezes. */
export const useRunSearch = () =>
  useMutation({
    mutationFn: (vars: { estimateId: string; key: string }) => runSearch(vars.estimateId, vars.key),
  });

export function useCandidateDetails(runId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (placeId: string) => fetchCandidateDetails(placeId, newId()),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['prospecting', 'candidates', runId ?? 'none'] }),
  });
}

export function useImportCandidates(runId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: { placeIds: string[]; key: string }) =>
      importCandidates(runId!, vars.placeIds, vars.key),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['prospecting', 'candidates'] });
      void queryClient.invalidateQueries({ queryKey: ['crm'] });
    },
  });
}

export function useResolveMatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: { placeId: string; decision: 'SAME' | 'DIFFERENT' }) =>
      resolveUncertainMatch(vars.placeId, vars.decision),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['prospecting', 'candidates'] }),
  });
}

export { newId };
