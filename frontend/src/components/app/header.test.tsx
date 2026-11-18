import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Header } from './header';

vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('@/features/auth/hooks/use-session', () => ({
  useSession: () => ({ data: undefined, isError: false, error: null }),
}));
vi.mock('./notifications', () => ({
  NotificationsButton: () => <button type="button">Notificações</button>,
}));

const renderHeader = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <Header />
      </TooltipProvider>
    </QueryClientProvider>,
  );

beforeEach(() => {
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});

describe('Header', () => {
  it('põe a troca de tema logo depois do sino de notificações e não tem busca', () => {
    renderHeader();
    const bell = screen.getByRole('button', { name: 'Notificações' });
    const toggle = screen.getByRole('button', { name: 'Ativar tema escuro' });
    expect(bell.nextElementSibling).toBe(toggle);
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('search')).not.toBeInTheDocument();
  });

  it('menu lateral do celular fecha com Escape e devolve o foco ao botão', async () => {
    const user = userEvent.setup();
    renderHeader();
    const trigger = screen.getByRole('button', { name: 'Abrir menu de navegação' });
    await user.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: 'Navegação' });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it('menu lateral do celular fecha pelo botão Fechar e ao navegar', async () => {
    const user = userEvent.setup();
    renderHeader();
    const trigger = screen.getByRole('button', { name: 'Abrir menu de navegação' });

    await user.click(trigger);
    await user.click(await screen.findByRole('button', { name: 'Fechar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(trigger);
    await user.click(await screen.findByRole('link', { name: 'CRM' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
