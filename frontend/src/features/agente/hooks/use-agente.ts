'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from '@/features/auth/hooks/use-session';
import type { Role } from '@/lib/api/provisional';
import { settingsKeys } from '@/features/configuracoes/hooks/use-configuracoes';
import {
  getAiStatus,
  listKnowledgeDocuments,
  listSimulationScenarios,
  runRegression,
  runSimulation,
  testAiProvider,
  uploadKnowledgeDocument,
} from '../api/agente';
import { restoreVersion, simulateAndActivate, type ActivationStage } from '../api/activation';
import { permissionHint } from '../lib/permissions';

export const agenteKeys = {
  status: ['agente', 'status'] as const,
  documents: ['agente', 'documents'] as const,
  scenarios: ['agente', 'scenarios'] as const,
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
/** `watchUntil` (epoch ms): execução enfileirada há pouco; relê a cada 5 s até esse instante. */
export const useSimulationScenarios = (watchUntil = 0) =>
  useQuery({
    queryKey: agenteKeys.scenarios,
    queryFn: listSimulationScenarios,
    refetchInterval: () => (Date.now() < watchUntil ? 5_000 : false),
  });

export const useRunRegression = () => useMutation({ mutationFn: runRegression });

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

/** Simular e ativar o rascunho do agente; ao fim relê a config, o status e os cenários. */
export function useSimulateAndActivate(onStage: (stage: ActivationStage) => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (draft: { config_version: number }) => simulateAndActivate(draft, onStage),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: settingsKeys.agent });
      void queryClient.invalidateQueries({ queryKey: agenteKeys.scenarios });
    },
  });
}

export function useRestoreVersion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { version: number; draftRevision: number | undefined }) =>
      restoreVersion(v.version, v.draftRevision),
    // Espera a releitura: a tela remonta os formulários com o conteúdo restaurado logo depois.
    onSettled: () => queryClient.invalidateQueries({ queryKey: settingsKeys.agent }),
  });
}

/** Papel mínimo para uma ação: `hint` explica por que está bloqueada (null = liberada). */
export function usePermission(min: Role) {
  const session = useSession();
  const hint = permissionHint(session.data?.role, min, session.isError);
  return { allowed: hint === null, hint };
}
