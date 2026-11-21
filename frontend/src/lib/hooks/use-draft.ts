'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSession } from '@/features/auth/hooks/use-session';

const PREFIX = 'fareja:draft:';

function read<T>(key: string | null): T | null {
  if (!key) return null;
  try {
    const raw = sessionStorage.getItem(key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    return null;
  }
}

/** Sair da conta apaga os rascunhos da aba (sessão expirada não: eles voltam depois do login). */
export function clearDrafts(scope = '') {
  try {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith(PREFIX) && key.includes(scope)) sessionStorage.removeItem(key);
  } catch {
    // sessionStorage bloqueado: nada guardado.
  }
}

/**
 * `useState` que sobrevive a falha de rede, recarregar a página e sessão expirada (volta do
 * login): guarda o valor em sessionStorage por usuário + `key` (ex.: `contrato:<id>:<updated_at>`).
 * Inerte até a sessão ser conhecida; valor igual ao inicial não fica guardado. Chame `clear()`
 * quando o servidor confirmar o salvamento. Nunca use para senha nem arquivo.
 */
export function useDraft<T>(key: string, initial: T) {
  const userId = useSession().data?.user?.id ?? null;
  const storageKey = userId ? `${PREFIX}${userId}:${key}` : null;
  const [state, setState] = useState(() => {
    const saved = read<T>(storageKey);
    // `base`: o inicial desta chave; valor igual a ele não é rascunho.
    const base = JSON.stringify(initial);
    return { for: storageKey, value: saved ?? initial, restored: saved !== null, base };
  });

  let current = state;
  if (state.for !== storageKey) {
    // Sessão chegou depois (recarga, volta do login) ou trocou de usuário: relê o rascunho dessa chave.
    const saved = read<T>(storageKey);
    // Chave nova (ex.: outra conversa, outra versão do servidor): o inicial dela passa a ser a base.
    current = {
      for: storageKey,
      value: saved ?? (state.for === null ? state.value : initial),
      restored: saved !== null,
      base: state.for === null ? state.base : JSON.stringify(initial),
    };
    setState(current);
  }

  useEffect(() => {
    if (!current.for) return;
    try {
      const json = JSON.stringify(current.value);
      if (json === current.base) sessionStorage.removeItem(current.for);
      else sessionStorage.setItem(current.for, json);
    } catch {
      // cota cheia ou bloqueado: segue só em memória.
    }
  }, [current.for, current.value, current.base]);

  const setValue = useCallback((next: T | ((cur: T) => T)) => {
    setState((s) => ({
      ...s,
      value: typeof next === 'function' ? (next as (cur: T) => T)(s.value) : next,
    }));
  }, []);

  /** Esquece o rascunho guardado (o servidor já tem o dado); o valor na tela continua. */
  const clear = useCallback(() => {
    try {
      if (storageKey) sessionStorage.removeItem(storageKey);
    } catch {
      // idem
    }
    setState((s) => ({ ...s, restored: false }));
  }, [storageKey]);

  return [current.value, setValue, { restored: current.restored, clear }] as const;
}
