'use client';

import { useQuery } from '@tanstack/react-query';
import {
  getAgentConfig,
  getCatalog,
  getChannelStatus,
  getOrganization,
  getPairing,
} from '../api/configuracoes';

export const settingsKeys = {
  org: ['settings', 'organization'] as const,
  agent: ['settings', 'agent-config'] as const,
  catalog: ['settings', 'commercial-catalog'] as const,
  channel: ['settings', 'channel-status'] as const,
  pairing: ['settings', 'whatsapp-pairing'] as const,
};

export const useOrganization = () =>
  useQuery({ queryKey: settingsKeys.org, queryFn: getOrganization });

/** agent-config: GET exige sales+; viewer recebe 403 (a tela mostra o nome da organização da sessão). */
export const useAgentConfig = (enabled: boolean) =>
  useQuery({ queryKey: settingsKeys.agent, queryFn: getAgentConfig, enabled });

export const useCatalog = () => useQuery({ queryKey: settingsKeys.catalog, queryFn: getCatalog });

/** Pareamento em andamento: consulta mais vezes para o QR renovado aparecer sozinho. */
export const useChannelStatus = (awaitingPairing: boolean) =>
  useQuery({
    queryKey: settingsKeys.channel,
    queryFn: getChannelStatus,
    refetchInterval: (q) =>
      awaitingPairing || ['pairing', 'connecting'].includes(q.state.data?.connection ?? '')
        ? 3_000
        : 30_000,
  });

/**
 * QR/código: nunca em cache além da tela (gcTime 0) e só para owner/admin com sessão real habilitada.
 * Some da memória do React Query assim que a aba é fechada.
 */
export const usePairing = (enabled: boolean) =>
  useQuery({
    queryKey: settingsKeys.pairing,
    queryFn: getPairing,
    enabled,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: enabled ? 2_000 : false,
    retry: false,
  });
