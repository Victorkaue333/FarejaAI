import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mockAlerts } from '@/features/alertas/api/alertas';
import type { Role } from '@/lib/api/provisional';
import { parseSettingsTab } from '../ConfiguracoesPage';
import { AlertasSection } from './alertas';

// Radix (Checkbox) mede o controle com ResizeObserver, ausente no jsdom.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const session = vi.hoisted(() => ({ role: 'owner' as Role }));
vi.mock('@/features/auth/hooks/use-session', () => ({
  sessionKey: ['session'],
  useSession: () => ({ data: { role: session.role }, isError: false }),
}));

const wrap = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AlertasSection />
    </QueryClientProvider>,
  );

describe('Configurações → Alertas (SCR-075)', () => {
  it('aba própria em ?tab=alertas', () => {
    expect(parseSettingsTab('alertas')).toBe('alertas');
  });

  it('owner salva o número pessoal e os eventos; número inválido é barrado; teste cai no sino sem WhatsApp', async () => {
    session.role = 'owner';
    const user = userEvent.setup();
    wrap();
    const phone = await screen.findByLabelText('Seu WhatsApp pessoal');
    const test = screen.getByRole('button', { name: 'Enviar alerta de teste' });
    expect(test).toBeDisabled();
    await user.type(phone, '+551187654321');
    await user.click(screen.getByRole('button', { name: 'Salvar alertas' }));
    expect(
      await screen.findByText('Use +55, o DDD e o celular com 9 (ex.: +5511987654321).'),
    ).toBeInTheDocument();
    await user.clear(phone);
    await user.type(phone, '+55 11 98765-4321');
    await user.click(screen.getByLabelText('Cliente aceitou a proposta'));
    await user.click(screen.getByRole('button', { name: 'Salvar alertas' }));
    expect(await screen.findByText('Alertas salvos.')).toBeInTheDocument();
    expect(mockAlerts.settings.phone_e164).toBe('+5511987654321');
    expect(mockAlerts.settings.events).not.toContain('PROPOSAL_ACCEPTED');
    expect(mockAlerts.settings.events).toContain('CAMPAIGN_REPLY');
    await user.click(screen.getByRole('button', { name: 'Enviar alerta de teste' }));
    expect(
      await screen.findByText(
        'WhatsApp da empresa desconectado: o teste ficou só no sino de notificações.',
      ),
    ).toBeInTheDocument();
  });

  it('sales não vê nem altera o número pessoal', () => {
    session.role = 'sales';
    wrap();
    expect(screen.getByText(/Somente leitura/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Seu WhatsApp pessoal')).not.toBeInTheDocument();
  });
});
