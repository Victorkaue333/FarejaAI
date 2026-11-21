import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommercialCatalog } from '@/features/configuracoes/api/configuracoes';
import { ApiError } from '@/lib/api/errors';
import { CatalogoSection } from './catalogo';

vi.mock('@/features/auth/hooks/use-session', () => ({
  sessionKey: ['session'],
  useSession: () => ({ data: { user: { id: 'u1' }, role: 'owner' } }),
}));
const api = vi.hoisted(() => ({ getCatalog: vi.fn(), putCatalog: vi.fn() }));
vi.mock('@/features/configuracoes/api/configuracoes', async (orig) => ({
  ...(await orig<typeof import('@/features/configuracoes/api/configuracoes')>()),
  ...api,
}));

const catalog = (revision: number, name = 'Site'): CommercialCatalog => ({
  version: 2,
  revision,
  services: [{ service_id: 'site', name, price_text: 'R$ 1.500', lead_time_text: '15 dias' }],
  discount_policy: null,
  free_offers: [],
});
const conflict = () =>
  new ApiError({
    type: 'about:blank',
    title: 'Conflito',
    status: 409,
    code: 'CATALOG_REVISION_CONFLICT',
    requestId: 'r1',
    detail: 'O catálogo está na revisão 2; recarregue antes de salvar.',
  });

const mount = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <CatalogoSection />
    </QueryClientProvider>,
  );
const nameField = () => screen.findByLabelText('Serviço 1: nome');

beforeEach(() => {
  api.getCatalog.mockReset().mockResolvedValue(catalog(1));
  api.putCatalog
    .mockReset()
    .mockImplementation((c: CommercialCatalog) =>
      Promise.resolve({ ...c, revision: (c.revision ?? 0) + 1 }),
    );
});

describe('Configurações → Catálogo: rascunho e conflito entre abas', () => {
  it('recarregar recupera o digitado com aviso; Descartar volta ao servidor', async () => {
    const user = userEvent.setup();
    const first = mount();
    await user.type(await nameField(), ' institucional');
    first.unmount();

    mount();
    expect(await nameField()).toHaveValue('Site institucional');
    await user.click(screen.getByRole('button', { name: 'Descartar' }));
    expect(await nameField()).toHaveValue('Site');
    expect(sessionStorage.length).toBe(0);
  });

  it('salvar manda a revisão de partida; depois de salvo, recarregar não mostra rascunho', async () => {
    const user = userEvent.setup();
    const first = mount();
    await user.type(await nameField(), ' novo');
    await user.click(screen.getByRole('button', { name: 'Salvar catálogo' }));
    expect(await screen.findByText(/Catálogo salvo \(revisão 2\)/)).toBeInTheDocument();
    expect(api.putCatalog.mock.calls[0]![0]).toMatchObject({ revision: 1 });
    first.unmount();

    api.getCatalog.mockResolvedValue(catalog(2, 'Site novo'));
    mount();
    expect(await nameField()).toHaveValue('Site novo');
    expect(screen.queryByText(/Rascunho recuperado/)).toBeNull();
  });

  it('409 de outra aba: recarrega a revisão, mantém o digitado e só salva por cima se a pessoa quiser', async () => {
    const user = userEvent.setup();
    api.putCatalog.mockRejectedValueOnce(conflict());
    mount();
    await user.type(await nameField(), ' meu');
    api.getCatalog.mockResolvedValue(catalog(2, 'Site da outra aba'));
    await user.click(screen.getByRole('button', { name: 'Salvar catálogo' }));

    expect(await screen.findByText(/agora está na revisão 2/)).toBeInTheDocument();
    expect(await nameField()).toHaveValue('Site meu');

    await user.click(screen.getByRole('button', { name: 'Manter o meu e salvar por cima' }));
    await user.click(screen.getByRole('button', { name: 'Salvar catálogo' }));
    expect(api.putCatalog.mock.calls.at(-1)![0]).toMatchObject({
      revision: 2,
      services: [{ name: 'Site meu' }],
    });
  });
});
