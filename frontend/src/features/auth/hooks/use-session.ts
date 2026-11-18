'use client';

import { useQuery } from '@tanstack/react-query';
import { getSession } from '../api/session';

export const sessionKey = ['session'] as const;

export function useSession() {
  return useQuery({ queryKey: sessionKey, queryFn: getSession, staleTime: 5 * 60_000 });
}
