import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Role } from '@/lib/api/provisional';
import { AgenteIAPage } from './AgenteIAPage';

const nav = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { search: new URLSearchParams() };
  return {
    listeners,
    state,
    pushed: [] as string[],
    go(url: string) {
      this.pushed.push(url);
      state.search = new URLSearchParams(url.split('?')[1] ?? '');
      listeners.forEach((l) => l());
    },
  };
});

vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    usePathname: () => '/agente',
    useSearchParams: () =>
      useSyncExternalStore(
        (l) => {
          nav.listeners.add(l);
          return () => nav.listeners.delete(l);
        },
        () => nav.state.search,
      ),
    useRouter: () => ({ push: (u: string) => nav.go(u), replace: (u: string) => nav.go(u) }),
  };
});

const session = vi.hoisted(() => ({ role: 'owner' as Role }));
vi.mock('@/features/auth/hooks/use-session', () => ({
  useSession: () => ({ data: { role: session.role }, isError: false }),
}));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AgenteIAPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  nav.state.search = new URLSearchParams();
  nav.pushed.length = 0;
  session.role = 'owner';
});

describe('AgenteIAPage (modo mock)', () => {
  it('marca o status como fictício e não oferece campo de URL do Ollama', async () => {
    renderPage();
    const labels = await screen.findAllByText('Status fictício — modo demonstração');
    expect(labels.length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { level: 1, name: 'Agente IA' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'O endereço do Ollama vem da variável de ambiente do servidor (OLLAMA_BASE_URL) e não pode ser editado aqui.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /url/i })).toBeNull();
    expect(screen.queryByRole('textbox', { name: /endereço|ollama/i })).toBeNull();
  });

  it('não inventa métricas sem fonte: latência, resolução e turnos ficam "ainda não disponível"', async () => {
    renderPage();
    await screen.findAllByText('Status fictício — modo demonstração');
    expect(screen.getAllByText('Ainda não disponível')).toHaveLength(3);
    expect(screen.getByText('Nenhuma mensagem é enviada a contatos reais.')).toBeInTheDocument();
  });

  it('sincroniza a aba com ?tab= e abre direto na aba da URL', async () => {
    nav.state.search = new URLSearchParams('tab=playbook');
    renderPage();
    expect(screen.getByRole('tab', { name: 'Playbook' })).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(screen.getByRole('tab', { name: 'Simulações' }));
    expect(nav.pushed.at(-1)).toBe('/agente?tab=simulations');
    expect(screen.getByRole('tab', { name: 'Simulações' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await userEvent.click(screen.getByRole('tab', { name: 'Visão geral' }));
    expect(nav.pushed.at(-1)).toBe('/agente');
  });

  it('papel Leitura: ações desabilitadas com o motivo visível', async () => {
    session.role = 'viewer';
    renderPage();
    await screen.findAllByText('Status fictício — modo demonstração');
    expect(screen.getByRole('button', { name: /Testar conexão/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Executar teste/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Atualizar playbook/ })).toBeDisabled();
    expect(
      screen.getByText('Disponível só para vendas e administradores. Seu papel: Leitura.'),
    ).toBeInTheDocument();
  });

  it('papel Vendas executa simulação, mas não envia documento nem testa o Ollama', async () => {
    session.role = 'sales';
    renderPage();
    await screen.findAllByText('Status fictício — modo demonstração');
    expect(screen.getByRole('button', { name: /Executar teste/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Testar conexão/ })).toBeDisabled();
    expect(await screen.findByRole('button', { name: /Enviar documento/ })).toBeDisabled();
  });
});
