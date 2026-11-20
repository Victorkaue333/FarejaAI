'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type DocumentFilters,
  getBrand,
  getCatalogOptions,
  getContract,
  listDocuments,
} from '../api/documentos';

export const docKeys = {
  all: ['documentos'] as const,
  brand: ['documentos', 'brand'] as const,
  options: ['documentos', 'catalog-options'] as const,
  list: (f: DocumentFilters) => ['documentos', 'list', f] as const,
  contract: (id: string) => ['documentos', 'contract', id] as const,
};

export const useBrand = () => useQuery({ queryKey: docKeys.brand, queryFn: getBrand });
export const useCatalogOptions = (enabled = true) =>
  useQuery({ queryKey: docKeys.options, queryFn: getCatalogOptions, enabled });
export const useDocuments = (filters: DocumentFilters = {}) =>
  useQuery({ queryKey: docKeys.list(filters), queryFn: () => listDocuments(filters) });
export const useContract = (id: string | null) =>
  useQuery({
    queryKey: docKeys.contract(id ?? ''),
    queryFn: () => getContract(id!),
    enabled: Boolean(id),
  });

/** Depois de qualquer mudança: documentos e o CRM (estágio, valor) recarregam. */
export function useRefreshDocs() {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: docKeys.all }),
      client.invalidateQueries({ queryKey: ['crm'] }),
    ]);
}
