import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { loadLeadSelection } from '@/features/campanhas/lib/campanhas-lib';
import { ProspeccaoPage } from './ProspeccaoPage';

// Pedido do dono: selecionar empresas na tabela e criar a campanha com elas, sem abrir lead por lead.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/prospeccao',
}));
vi.mock('./sections/MapArea', () => ({ MapArea: () => null, hasMapsKey: () => true }));

describe('Prospecção → campanha com os selecionados', () => {
  it('importa as selecionadas (dedup) e abre Nova campanha com a lista de leads', async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <ProspeccaoPage />
        </TooltipProvider>
      </QueryClientProvider>,
    );
    const boxes = await screen.findAllByRole('checkbox', { name: /^Selecionar / });
    await userEvent.click(boxes[0]!);
    await userEvent.click(boxes[1]!);
    const create = screen.getByRole('button', { name: /Criar campanha com 2 selecionados/ });
    expect(screen.getByRole('button', { name: /Mover 2 para o CRM/ })).toBeEnabled();
    await userEvent.click(create);

    await vi.waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    const url = new URL(push.mock.calls[0]![0] as string, 'http://x');
    expect(url.pathname).toBe('/campanhas');
    const ids = url.searchParams.get('leads')!.split(',');
    expect(ids).toHaveLength(2);
    // "Usar a última seleção da Prospecção" em Campanhas lê a mesma lista.
    expect(loadLeadSelection()?.lead_ids).toEqual(ids);
    expect(within(document.body).queryByRole('alert')).toBeNull();
  });
});
