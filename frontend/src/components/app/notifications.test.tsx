import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { mockNotifications } from '@/features/notifications/mocks/notifications';
import { NotificationsButton } from './notifications';

const renderBell = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <NotificationsButton />
    </QueryClientProvider>,
  );

describe('Sino de notificações (FR-NOTIF-001)', () => {
  beforeEach(() => {
    mockNotifications[0]!.read = false;
  });

  it('clicar numa não lida marca só ela como lida', async () => {
    renderBell();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Notificações, 1 não lida(s)' }),
    );
    await userEvent.click(await screen.findByRole('link', { name: /Não lida:/ }));
    expect(await screen.findByRole('button', { name: 'Notificações' })).toBeInTheDocument();
    expect(mockNotifications[0]!.read).toBe(true);
  });

  it('mostra o número de não lidas e "marcar todas como lidas" zera o contador', async () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <NotificationsButton />
      </QueryClientProvider>,
    );
    const bell = await screen.findByRole('button', { name: 'Notificações, 1 não lida(s)' });
    await userEvent.click(bell);
    await userEvent.click(await screen.findByRole('button', { name: 'Marcar todas como lidas' }));
    expect(await screen.findByRole('button', { name: 'Notificações' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Marcar todas como lidas' }),
    ).not.toBeInTheDocument();
  });
});
