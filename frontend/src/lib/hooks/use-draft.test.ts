import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearDrafts, useDraft } from './use-draft';

let userId: string | null = 'u1';
vi.mock('@/features/auth/hooks/use-session', () => ({
  useSession: () => ({ data: userId ? { user: { id: userId } } : undefined }),
}));

afterEach(() => {
  sessionStorage.clear();
  userId = 'u1';
});

describe('useDraft', () => {
  it('guarda o que foi digitado e devolve depois de remontar (recarga, volta do login)', () => {
    const first = renderHook(() => useDraft('nota:lead-1', ''));
    act(() => first.result.current[1]('Ligar na segunda'));
    first.unmount();

    const again = renderHook(() => useDraft('nota:lead-1', ''));
    expect(again.result.current[0]).toBe('Ligar na segunda');
    expect(again.result.current[2].restored).toBe(true);

    act(() => again.result.current[2].clear());
    expect(again.result.current[0]).toBe('Ligar na segunda');
    expect(sessionStorage.length).toBe(0);
  });

  it('valor igual ao inicial não fica guardado', () => {
    const { result } = renderHook(() => useDraft('nota:lead-2', ''));
    act(() => result.current[1]('x'));
    act(() => result.current[1](''));
    expect(sessionStorage.length).toBe(0);
  });

  it('sessão que chega depois restaura; outro usuário não vê o rascunho', () => {
    sessionStorage.setItem('fareja:draft:u1:nota:lead-3', JSON.stringify('rascunho do u1'));
    userId = null;
    const { result, rerender } = renderHook(() => useDraft('nota:lead-3', ''));
    expect(result.current[0]).toBe('');
    userId = 'u1';
    rerender();
    expect(result.current[0]).toBe('rascunho do u1');
    userId = 'u2';
    rerender();
    expect(result.current[0]).toBe('');
  });

  it('chave nova (outra conversa, outra versão do servidor) usa o inicial dela como base', () => {
    const { result, rerender } = renderHook(({ k, init }) => useDraft(k, init), {
      initialProps: { k: 'contrato:1:v1', init: 'texto v1' },
    });
    rerender({ k: 'contrato:1:v2', init: 'texto v2' });
    expect(result.current[0]).toBe('texto v2');
    expect(result.current[2].restored).toBe(false);
    // O valor do servidor não vira "rascunho recuperado" na próxima recarga.
    expect(sessionStorage.length).toBe(0);
  });

  it('clearDrafts (sair da conta) apaga só rascunhos', () => {
    sessionStorage.setItem('fareja:draft:u1:a', '"1"');
    sessionStorage.setItem('outra-coisa', '1');
    clearDrafts();
    expect(sessionStorage.getItem('fareja:draft:u1:a')).toBeNull();
    expect(sessionStorage.getItem('outra-coisa')).toBe('1');
  });
});
