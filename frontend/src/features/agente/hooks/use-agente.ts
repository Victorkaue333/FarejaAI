'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getAiStatus,
  getEvaluationTrend,
  getPlaybook,
  listKnowledgeDocuments,
  listSimulationScenarios,
  runSimulation,
  testAiProvider,
  uploadKnowledgeDocument,
} from '../api/agente';

export const agenteKeys = {
  status: ['agente', 'status'] as const,
  documents: ['agente', 'documents'] as const,
  scenarios: ['agente', 'scenarios'] as const,
  trend: ['agente', 'trend'] as const,
  playbook: ['agente', 'playbook'] as const,
};

export const useAiStatus = () => useQuery({ queryKey: agenteKeys.status, queryFn: getAiStatus });
export const useKnowledgeDocuments = () =>
  useQuery({
    queryKey: agenteKeys.documents,
    queryFn: listKnowledgeDocuments,
    // Enquanto houver documento na fila de indexação, relê a situação real a cada 5 s.
    refetchInterval: (q) =>
      q.state.data?.some((d) => d.index_status === 'PENDING') ? 5_000 : false,
  });
export const useSimulationScenarios = () =>
  useQuery({ queryKey: agenteKeys.scenarios, queryFn: listSimulationScenarios });
export const useEvaluationTrend = () =>
  useQuery({ queryKey: agenteKeys.trend, queryFn: getEvaluationTrend });
export const usePlaybook = () => useQuery({ queryKey: agenteKeys.playbook, queryFn: getPlaybook });

export function useTestAiProvider() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: testAiProvider,
    onSettled: () => void queryClient.invalidateQueries({ queryKey: agenteKeys.status }),
  });
}

export function useUploadKnowledgeDocument() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: uploadKnowledgeDocument,
    onSettled: () => void queryClient.invalidateQueries({ queryKey: agenteKeys.documents }),
  });
}

export const useRunSimulation = () => useMutation({ mutationFn: runSimulation });
