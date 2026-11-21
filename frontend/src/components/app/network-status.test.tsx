import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NetworkStatus } from './network-status';

vi.mock('@/lib/env', () => ({ API_URL: 'http://localhost:3101', isMock: () => false }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <NetworkStatus />
    </QueryClientProvider>,
  );
  return client;
}

describe('NetworkStatus', () => {
  it('avisa quando o navegador fica sem internet e some quando volta', () => {
    setup();
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event('offline')));
    expect(screen.getByRole('status')).toHaveTextContent('Sem internet');
    onLine.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event('online')));
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('falha de rede + saúde fora mostra o aviso; ao voltar, revalida o que falhou', async () => {
    const health = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', health);
    const client = setup();
    const query = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue('ok');
    await client.fetchQuery({ queryKey: ['x'], queryFn: query }).catch(() => undefined);

    expect(await screen.findByText(/servidor não está respondendo/)).toBeInTheDocument();

    health.mockResolvedValue(new Response('{"status":"degraded"}', { status: 200 }));
    await userEvent.click(screen.getByRole('button', { name: 'Tentar agora' }));
    await waitFor(() => expect(screen.queryByText(/servidor não está/)).not.toBeInTheDocument());
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2));
  });

  it('servidor no ar e uma rota com falha de rede: sem aviso e sem laço de refetch', async () => {
    const health = vi.fn().mockResolvedValue(new Response('{"status":"ok"}', { status: 200 }));
    vi.stubGlobal('fetch', health);
    const client = setup();
    const query = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await client.fetchQuery({ queryKey: ['y'], queryFn: query }).catch(() => undefined);
    await waitFor(() => expect(health).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(query).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('');
  });
});
