import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PerfilSection } from './perfil';

vi.mock('@/features/auth/hooks/use-session', () => ({
  sessionKey: ['session'],
  useSession: () => ({
    data: { user: { id: 'u1', name: 'Victor', email: 'v@exemplo.com' }, role: 'owner' },
  }),
}));
const api = vi.hoisted(() => ({ updateMyName: vi.fn() }));
vi.mock('@/features/configuracoes/api/configuracoes', async (orig) => ({
  ...(await orig<typeof import('@/features/configuracoes/api/configuracoes')>()),
  ...api,
}));

const mount = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PerfilSection />
    </QueryClientProvider>,
  );

describe('Configurações → Perfil: rascunho', () => {
  it('recarregar recupera o nome digitado; Descartar volta ao salvo; salvar esquece o rascunho', async () => {
    const user = userEvent.setup();
    const first = mount();
    await user.type(screen.getByLabelText('Nome de exibição'), ' Alves');
    first.unmount();

    mount();
    expect(screen.getByLabelText('Nome de exibição')).toHaveValue('Victor Alves');
    expect(screen.getByText(/Rascunho recuperado/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Descartar' }));
    expect(screen.getByLabelText('Nome de exibição')).toHaveValue('Victor');
    expect(sessionStorage.length).toBe(0);

    api.updateMyName.mockResolvedValue({ display_name: 'Victor K' });
    await user.type(screen.getByLabelText('Nome de exibição'), ' K');
    await user.click(screen.getByRole('button', { name: 'Salvar nome' }));
    expect(await screen.findByText('Nome salvo.')).toBeInTheDocument();
    expect(sessionStorage.length).toBe(0);
  });
});
