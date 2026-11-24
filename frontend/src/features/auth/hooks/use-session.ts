'use client';

import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getSession } from '../api/session';

export const sessionKey = ['session'] as const;

const noopSubscribe = () => () => {};

export function useSession() {
  const query = useQuery({ queryKey: sessionKey, queryFn: getSession, staleTime: 5 * 60_000 });
  // Hidratação seletiva: uma seção pode hidratar depois que a sessão chegou. Até hidratar, repete o HTML
  // do servidor (sessão ainda não lida); senão o React acusa diferença entre servidor e cliente.
  const hydrated = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
  return hydrated ? query : { ...query, data: undefined, isError: false, error: null };
}
