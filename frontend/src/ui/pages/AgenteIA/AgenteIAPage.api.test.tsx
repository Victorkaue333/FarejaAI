import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AgenteIAPage } from './AgenteIAPage';

// Modo API: os valores exibidos vêm só da resposta do servidor; o resto é "Ainda não disponível".
vi.mock('@/lib/env', async (orig) => ({
  ...(await orig<typeof import('@/lib/env')>()),
  DATA_SOURCE: 'api',
  isMock: () => false,
}));

vi.mock('@/lib/api/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/api/client')>()),
  apiFetch: vi.fn(async (path: string) => {
    if (path === '/v1/ai/status')
      return {
        engine: 'up',
        ollama: 'reachable',
        model: 'modelo-de-conversa:teste',
        embed_model: 'modelo-de-embedding:teste',
        models: ['modelo-de-conversa:teste', 'modelo-de-embedding:teste'],
        index: 'loaded',
      };
    if (path === '/v1/knowledge/documents')
      return {
        items: [
          {
            id: 'd2',
            title: 'FAQ',
            kind: 'FAQ',
            version: 2,
            index_status: 'INDEXED',
            created_at: '2026-11-17T10:00:00.000Z',
          },
          {
            id: 'd1',
            title: 'FAQ',
            kind: 'FAQ',
            version: 1,
            index_status: 'INDEXED',
            created_at: '2026-11-10T10:00:00.000Z',
          },
        ],
        next_cursor: null,
      };
    throw new Error(`rota inesperada no teste: ${path}`);
  }),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/agente',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock('@/features/auth/hooks/use-session', () => ({
  useSession: () => ({ data: { role: 'owner' }, isError: false }),
}));

describe('AgenteIAPage (modo API)', () => {
  it('mostra os modelos da API, sem rótulo fictício, e não inventa métricas', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <AgenteIAPage />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('modelo-de-conversa:teste')).toBeInTheDocument();
    expect(screen.getByText('modelo-de-embedding:teste')).toBeInTheDocument();
    // duas versões do mesmo documento contam como um
    expect(await screen.findByText('Documentos indexados (de 1)')).toBeInTheDocument();
    expect(screen.queryByText(/fictíci/i)).toBeNull();
    // latência, resolução e turnos (cartões) + tendência, cenários e playbook (rotas pendentes)
    await screen.findByText('O histórico de avaliações ainda não está disponível nesta versão.');
    await screen.findByText(
      'O conteúdo estruturado do playbook ainda não está disponível nesta versão.',
    );
    expect(screen.getAllByText('Ainda não disponível').length).toBeGreaterThanOrEqual(5);
  });
});
