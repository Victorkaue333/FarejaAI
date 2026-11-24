import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { conversationId } from '@/features/crm/mocks/leads';
import { ConversasPage } from './ConversasPage';

// Roteador falso que de fato muda a URL: a tela lê seleção e filtro só de useSearchParams.
const nav = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { search: new URLSearchParams() };
  return {
    state,
    listeners,
    go: (url: string) => {
      state.search = new URLSearchParams(url.split('?')[1] ?? '');
      listeners.forEach((l) => l());
    },
  };
});

vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    useSearchParams: () =>
      useSyncExternalStore(
        (l) => {
          nav.listeners.add(l);
          return () => nav.listeners.delete(l);
        },
        () => nav.state.search,
      ),
    useRouter: () => ({ replace: (u: string) => nav.go(u), push: (u: string) => nav.go(u) }),
  };
});

function renderAt(query: string) {
  nav.state.search = new URLSearchParams(query);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ConversasPage />
    </QueryClientProvider>,
  );
}

// Uma linha por conversa (cada linha tem o botão da conversa e o menu de ações).
const rows = async () =>
  within(await screen.findByRole('list', { name: 'Lista de conversas' })).getAllByRole('listitem');

describe('ConversasPage — Enviar sugestão', () => {
  it('fica desabilitado com explicação quando a conversa aguarda humano (HUMAN_PENDING)', async () => {
    renderAt(`c=${conversationId(4)}`);
    await screen.findByText(/Claro, Helena! Vou chamar uma pessoa/);
    expect(screen.getByRole('button', { name: 'Enviar sugestão' })).toBeDisabled();
    expect(screen.getByText('Assuma a conversa antes de usar a sugestão.')).toBeInTheDocument();
  });

  it('com humano no controle, copia a sugestão para o campo de resposta sem enviar', async () => {
    renderAt(`c=${conversationId(3)}`);
    await screen.findByText(/Perfeito, Diego!/);
    const button = screen.getByRole('button', { name: 'Enviar sugestão' });
    expect(button).toBeEnabled();
    await userEvent.click(button);
    expect(screen.getByLabelText('Responder como humano')).toHaveValue(
      'Perfeito, Diego! Se surgir qualquer dúvida sobre a proposta, estou por aqui.',
    );
  });
});

describe('ConversasPage — rascunho por conversa', () => {
  it('cada conversa guarda o seu; trocar de conversa ou recarregar não apaga', async () => {
    const first = renderAt(`c=${conversationId(3)}`);
    await screen.findByText(/Perfeito, Diego!/);
    await userEvent.type(screen.getByLabelText('Responder como humano'), 'Rascunho do Diego');

    act(() => nav.go(`/conversas?c=${conversationId(4)}`));
    await screen.findByText(/Claro, Helena! Vou chamar uma pessoa/);
    expect(screen.getByLabelText('Responder como humano')).toHaveValue('');

    act(() => nav.go(`/conversas?c=${conversationId(3)}`));
    expect(await screen.findByLabelText('Responder como humano')).toHaveValue('Rascunho do Diego');

    first.unmount(); // recarregar a página
    renderAt(`c=${conversationId(3)}`);
    await waitFor(() =>
      expect(screen.getByLabelText('Responder como humano')).toHaveValue('Rascunho do Diego'),
    );
  });
});

describe('ConversasPage — ?lead=', () => {
  it('abre a conversa de um lead com contato permitido e a seleciona', async () => {
    renderAt('lead=10000000-0000-4000-8000-000000000005');
    expect(await screen.findByRole('heading', { name: 'Nexum Digital' })).toBeInTheDocument();
  });
});

describe('ConversasPage — Canal WhatsApp', () => {
  it('mostra o canal simulado, envio real desabilitado e o botão de conectar indisponível', async () => {
    renderAt('');
    await userEvent.click(await screen.findByRole('button', { name: 'Canal WhatsApp: simulado' }));
    expect(await screen.findByText('Desabilitado')).toBeInTheDocument();
    const connect = screen.getByRole('link', { name: /Conectar WhatsApp/ });
    expect(connect).toHaveAttribute('href', '/configuracoes?tab=whatsapp');
    expect(connect).toHaveAccessibleDescription(/exige aprovação explícita/);
  });
});

describe('ConversasPage — ?state= sincronizado com o filtro', () => {
  it('?state=open lista só as abertas e acompanha mudanças da URL (voltar/avançar)', async () => {
    renderAt('state=open');
    const open = await rows();
    // o mock é compartilhado entre os testes (?lead= cria uma conversa), então conta pelo rótulo
    expect(open.length).toBeGreaterThanOrEqual(4);
    for (const row of open) expect(row).not.toHaveTextContent('Encerrada');
    expect(screen.getByRole('button', { name: `Abertas (${open.length})` })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    act(() => nav.go('/conversas?state=closed'));
    const closed = await rows();
    expect(closed).toHaveLength(2);
    for (const row of closed) expect(row).toHaveTextContent('Encerrada');
    expect(screen.getByRole('button', { name: /Encerrada \(2\)/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('clicar num filtro grava ?state= na URL e "Todas" remove o parâmetro', async () => {
    renderAt('');
    const all = (await rows()).length;
    await userEvent.click(screen.getByRole('button', { name: 'Aguardando humano (1)' }));
    expect(nav.state.search.get('state')).toBe('HUMAN_PENDING');
    expect(await rows()).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: `Todas (${all})` }));
    expect(nav.state.search.has('state')).toBe(false);
    expect(await rows()).toHaveLength(all);
  });
  it('"Mais filtros" aplica um estado secundário e grava ?state=', async () => {
    renderAt('');
    await rows();
    await userEvent.click(screen.getByRole('button', { name: /Mais filtros/ }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /Encerrada/ }));
    expect(nav.state.search.get('state')).toBe('CLOSED');
    const closed = await rows();
    expect(closed).toHaveLength(2);
    for (const row of closed) expect(row).toHaveTextContent('Encerrada');
  });
});

describe('ConversasPage — conversa encerrada', () => {
  it('bloqueia o composer com motivo e não oferece assumir, pausar nem simular', async () => {
    renderAt(`c=${conversationId(5)}`);
    await screen.findByText(/Recebi o contrato assinado/);
    expect(screen.getByLabelText('Responder como humano')).toBeDisabled();
    expect(
      screen.getByText('Conversa encerrada. Não é possível enviar mensagens.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Gerar nova sugestão/ })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Assumir conversa/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /automação|Devolver à IA/ })).toBeNull();
    expect(screen.queryByText('Simulação (somente desenvolvimento)')).toBeNull();
  });
});

describe('ConversasPage — handoff e pausa respeitam o estado', () => {
  it.each([
    [1, /Olá, Renato!/, true, 'Pausar automação'],
    [2, null, true, 'Retomar automação'],
    [4, /Claro, Helena!/, true, null],
    [3, /Perfeito, Diego!/, false, 'Devolver à IA'],
  ] as const)('conversa %i', async (n, text, canAssume, automation) => {
    renderAt(`c=${conversationId(n)}`);
    if (text) await screen.findAllByText(text);
    else await screen.findByRole('list', { name: 'Mensagens da conversa' });
    expect(screen.queryByRole('button', { name: /Assumir conversa/ }) !== null).toBe(canAssume);
    const move = screen.queryByRole('button', {
      name: /Pausar automação|Retomar automação|Devolver à IA/,
    });
    expect(move?.textContent?.trim() ?? null).toBe(automation);
  });
});

describe('ConversasPage — celular: lista → conversa', () => {
  it('sem seleção mostra a lista; ao escolher mostra a conversa; voltar retorna mantendo o filtro', async () => {
    const { container } = renderAt('state=open');
    const view = () => container.querySelector('[data-view]')?.getAttribute('data-view');
    const [first] = await rows();
    expect(view()).toBe('list');
    expect(screen.queryByRole('heading', { level: 2, name: /^(?!Conversas)/ })).toBeNull();

    await userEvent.click(within(first!).getAllByRole('button')[0]!);
    expect(view()).toBe('chat');
    expect(nav.state.search.get('c')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Voltar para a lista de conversas' }));
    expect(view()).toBe('list');
    expect(nav.state.search.has('c')).toBe(false);
    expect(nav.state.search.get('state')).toBe('open');
  });
});

describe('ConversasPage — favoritas e arquivadas (FR-MSG-005)', () => {
  it('favoritar aparece em Favoritas; arquivar tira da lista e leva para Arquivadas', async () => {
    renderAt('');
    const first = (await rows())[0]!;
    const name = within(first).getAllByRole('button')[0]!.textContent ?? '';
    const menu = () => within(first).getByRole('button', { name: /Ações da conversa/ });

    await userEvent.click(menu());
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Favoritar' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Favoritas \(1\)/ }));
    expect(await rows()).toHaveLength(1);

    await userEvent.click(
      within((await rows())[0]!).getByRole('button', { name: /Ações da conversa/ }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Arquivar' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Arquivadas/ }));
    expect(await screen.findByRole('heading', { name: /Arquivadas \(1\)/ })).toBeInTheDocument();
    expect((await rows())[0]).toHaveTextContent(name.slice(0, 10));
  });
});
