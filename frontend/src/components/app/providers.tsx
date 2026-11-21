'use client';

import { useState, type ReactNode } from 'react';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { sessionKey } from '@/features/auth/hooks/use-session';
import { isApiError } from '@/lib/api/errors';

export function createQueryClient() {
  // 401 em qualquer chamada: revalida a sessão; o cabeçalho leva ao login (o rascunho fica salvo).
  const onError = (error: unknown, key?: readonly unknown[]) => {
    if (isApiError(error) && error.status === 401 && key?.[0] !== sessionKey[0])
      void client.invalidateQueries({ queryKey: sessionKey });
  };
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError: (error, query) => onError(error, query.queryKey) }),
    mutationCache: new MutationCache({ onError: (error) => onError(error) }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: true,
        // Erro de regra (4xx) e rota ainda inexistente (501 local) não melhoram com nova tentativa.
        retry: (count, error) =>
          !(isApiError(error) && (error.status < 500 || error.code === 'ROUTE_NOT_IN_CONTRACT')) &&
          count < 2,
        retryDelay: (attempt) => Math.min(800 * 2 ** attempt, 4000),
      },
      mutations: {
        // Nunca reenviar sozinho; offline falha na hora (em vez de ficar parada e sair depois).
        retry: false,
        networkMode: 'always',
      },
    },
  });
  return client;
}

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(createQueryClient);
  return (
    <QueryClientProvider client={client}>
      <MotionConfig reducedMotion="user">
        <TooltipProvider delayDuration={200}>{children}</TooltipProvider>
      </MotionConfig>
    </QueryClientProvider>
  );
}
