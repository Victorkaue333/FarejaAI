import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AgenteIAPage } from './AgenteIAPage';

// Modo API: os valores exibidos vêm só da resposta do servidor; bloco sem fonte não aparece.
vi.mock('@/lib/env', async (orig) => ({
  ...(await orig<typeof import('@/lib/env')>()),
  DATA_SOURCE: 'api',
  isMock: () => false,
}));

vi.mock('@/lib/api/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/api/client')>()),
  apiFetch: vi.fn(async (path: string, opts?: { body?: { message?: string } }) => {
    if (path === '/v1/ai/status')
      return {
        engine: 'up',
        ollama: 'reachable',
        model: 'modelo-de-conversa:teste',
        embed_model: 'modelo-de-embedding:teste',
        models: ['modelo-de-conversa:teste', 'modelo-de-embedding:teste'],
        index: 'loaded',
        prompt_template: 'universal',
        avg_latency_ms: 3260,
        latency_runs: 4,
      };
    if (path === '/v1/ai/scenarios')
      return {
        items: [
          {
            id: 's1',
            name: 'crítico: pedido de humano',
            is_critical: true,
            expected_action: 'HANDOFF',
            last_result: 'PASS',
            last_run_at: '2026-11-20T10:00:00.000Z',
          },
        ],
      };
    if (path === '/v1/ai/simulations/message')
      return {
        decision: 'HANDOFF',
        decision_rule: 3,
        decision_reason: 'contato pediu humano',
        ai_available: true,
        echo: opts?.body?.message,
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
  useSession: () => ({ data: { role: 'owner', user: { id: 'u-teste' } }, isError: false }),
}));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AgenteIAPage />
    </QueryClientProvider>,
  );
}

describe('AgenteIAPage (modo API)', () => {
  it('mostra modelos, latência real e modo do prompt; nada "ainda não disponível"', async () => {
    renderPage();
    expect(await screen.findByText('modelo-de-conversa:teste')).toBeInTheDocument();
    expect(screen.getByText('modelo-de-embedding:teste')).toBeInTheDocument();
    // duas versões do mesmo documento contam como um
    expect(await screen.findByText('Documentos indexados (de 1)')).toBeInTheDocument();
    expect(screen.queryByText(/fictíci/i)).toBeNull();
    expect(screen.getByText('3,3 s')).toBeInTheDocument();
    expect(screen.getByText('universal (usa o perfil da empresa)')).toBeInTheDocument();
    expect(await screen.findByText('1 de 1')).toBeInTheDocument();
    expect(screen.queryByText('Ainda não disponível')).toBeNull();
    expect(screen.queryByText(/ainda não está disponível nesta versão/)).toBeNull();
  });

  it('laboratório manda a mensagem digitada e mostra a decisão do backend', async () => {
    renderPage();
    const box = (await screen.findAllByRole('textbox', { name: 'Mensagem de teste' }))[0]!;
    await userEvent.type(box, 'Quero falar com uma pessoa');
    await userEvent.click(screen.getAllByRole('button', { name: /Executar teste/ })[0]!);
    expect(await screen.findByText('Motivo: contato pediu humano.')).toBeInTheDocument();
    const { apiFetch } = await import('@/lib/api/client');
    expect(apiFetch).toHaveBeenCalledWith('/v1/ai/simulations/message', {
      method: 'POST',
      body: { message: 'Quero falar com uma pessoa' },
    });
  });
});
