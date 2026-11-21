'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { isApiError } from '@/lib/api/errors';
import { API_URL, isMock } from '@/lib/env';

const POLL_MS = 10_000;

function subscribeOnline(onChange: () => void) {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

/** Falha que pode ser o servidor fora (rede, proxy, banco); a saúde confirma antes do aviso. */
const maybeDown = (error: unknown) =>
  error instanceof TypeError || (isApiError(error) && error.status >= 502 && error.status <= 504);

/** 200 `degraded` (Redis ou IA fora) não é "fora do ar"; 503 `down` (banco fora) é. */
async function backendHealthy() {
  try {
    const res = await fetch(new URL('/v1/health', API_URL), { cache: 'no-store' });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Aviso global de conexão (no shell): sem internet, ou backend sem responder (GET /v1/health).
 * Quando o servidor volta, revalida as consultas que falharam. Modo demonstração não tem rede.
 */
export function NetworkStatus() {
  const online = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
  const queryClient = useQueryClient();
  const [serverDown, setServerDown] = useState(false);
  const downRef = useRef(false);

  const check = useCallback(async () => {
    const ok = await backendHealthy();
    const wasDown = downRef.current;
    downRef.current = !ok;
    setServerDown(!ok);
    // Só na volta (fora → no ar): erro de uma rota com o servidor no ar não vira laço de refetch.
    if (ok && wasDown)
      void queryClient.refetchQueries({ predicate: (q) => q.state.status === 'error' });
  }, [queryClient]);

  useEffect(() => {
    if (isMock()) return;
    const onFailure = (error: unknown) => {
      if (maybeDown(error) && navigator.onLine) void check();
    };
    const offQueries = queryClient.getQueryCache().subscribe((event) => {
      if (event.type === 'updated' && event.action.type === 'error') onFailure(event.action.error);
    });
    const offMutations = queryClient.getMutationCache().subscribe((event) => {
      if (event.type === 'updated' && event.action.type === 'error') onFailure(event.action.error);
    });
    return () => {
      offQueries();
      offMutations();
    };
  }, [queryClient, check]);

  useEffect(() => {
    if (!serverDown || !online) return;
    const id = setInterval(() => void check(), POLL_MS);
    return () => clearInterval(id);
  }, [serverDown, online, check]);

  if (isMock()) return null;
  const show = !online || serverDown;
  // Região viva sempre montada: leitores de tela anunciam a troca de conteúdo, sem mover o foco.
  return (
    <div role="status">
      {show && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-attention/40 bg-tint-attention px-4 py-2 text-sm sm:px-6 lg:px-8">
          <WifiOff aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            {!online
              ? 'Sem internet. O que você fizer agora não chega ao servidor; tente de novo quando a conexão voltar.'
              : 'O servidor não está respondendo. Tentamos de novo a cada 10 segundos.'}
          </span>
          {online && (
            <Button size="sm" variant="outline" onClick={() => void check()}>
              Tentar agora
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
