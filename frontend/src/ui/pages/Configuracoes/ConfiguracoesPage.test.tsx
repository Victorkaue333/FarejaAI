import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessagingStatus } from '@/lib/api/contracts';
import type { Role } from '@/lib/api/provisional';
import { mockSettings } from '@/features/configuracoes/mocks/configuracoes';
import { ConfiguracoesPage, parseSettingsTab } from './ConfiguracoesPage';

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
    usePathname: () => '/configuracoes',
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
  sessionKey: ['session'],
  useSession: () => ({
    data: {
      role: session.role,
      user: { id: 'u1', name: 'Victor Dono', email: 'victor@exemplo.invalid' },
      organization: { id: 'o1', name: 'Organização fictícia' },
    },
    isError: false,
  }),
}));

/** Permite forçar o estado do canal (ex.: gateway inacessível) sem mexer no resto do mock. */
const channel = vi.hoisted(() => ({ override: null as null | object }));
vi.mock('@/features/configuracoes/api/configuracoes', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/features/configuracoes/api/configuracoes')>();
  return {
    ...real,
    getChannelStatus: () =>
      channel.override ? Promise.resolve(channel.override) : real.getChannelStatus(),
  };
});

function renderAt(search = '') {
  nav.state.search = new URLSearchParams(search);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ConfiguracoesPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  nav.pushed.length = 0;
  session.role = 'owner';
  channel.override = null;
  mockSettings.wa = { real: false, state: 'idle', method: null, startedAt: 0 };
});

describe('ConfiguracoesPage — abas em ?tab=', () => {
  it('padrão Perfil; inválida cai em Perfil; troca de aba vai para a URL; link para o Agente IA', async () => {
    expect(parseSettingsTab('xyz')).toBe('perfil');
    renderAt('tab=xyz');
    expect(screen.getByRole('heading', { level: 1, name: 'Configurações' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Perfil' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('link', { name: 'Agente IA' })).toHaveAttribute('href', '/agente');
    await userEvent.click(screen.getByRole('tab', { name: 'WhatsApp' }));
    expect(nav.pushed.at(-1)).toBe('/configuracoes?tab=whatsapp');
    expect(await screen.findByRole('heading', { name: 'Modo simulado' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Perfil' }));
    expect(nav.pushed.at(-1)).toBe('/configuracoes');
  });
});

describe('Alterações não salvas', () => {
  it('pergunta antes de trocar de aba (clique e seta); continuar mantém, descartar troca', async () => {
    const user = userEvent.setup();
    renderAt();
    const name = await screen.findByLabelText('Nome de exibição');
    await user.clear(name);
    await user.type(name, 'Ana Souza');
    expect(screen.getByText('Oi, tudo bem? Prazer, meu nome é Ana. …')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Empresa' }));
    expect(nav.pushed).toEqual([]);
    const ask = screen.getByRole('alertdialog', { name: 'Alterações não salvas' });
    const stay = within(ask).getByRole('button', { name: 'Continuar editando' });
    await waitFor(() => expect(stay).toHaveFocus());
    await user.click(stay);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Perfil' })).toHaveFocus();
    expect(name).toHaveValue('Ana Souza');

    await user.keyboard('{ArrowRight}');
    expect(nav.pushed).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Descartar e ir para Empresa' }));
    expect(nav.pushed).toEqual(['/configuracoes?tab=empresa']);
    expect(screen.getByRole('tab', { name: 'Empresa' })).toHaveFocus();
  });

  it('depois de salvar, troca sem perguntar', async () => {
    const user = userEvent.setup();
    renderAt();
    const name = await screen.findByLabelText('Nome de exibição');
    await user.type(name, ' Alves');
    await user.click(screen.getByRole('button', { name: 'Salvar nome' }));
    expect(await screen.findByText('Nome salvo.')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Empresa' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(nav.pushed.at(-1)).toBe('/configuracoes?tab=empresa');
  });
});

describe('Perfil', () => {
  it('valida o nome, salva e mantém o e-mail só leitura', async () => {
    renderAt();
    const name = await screen.findByLabelText('Nome de exibição');
    expect(screen.getByLabelText('E-mail')).toHaveAttribute('readonly');
    await userEvent.clear(name);
    await userEvent.type(name, 'V');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar nome' }));
    expect(screen.getByText('Use pelo menos 2 caracteres.')).toBeInTheDocument();
    expect(name).toHaveAttribute('aria-invalid', 'true');
    await userEvent.type(name, 'ictor Alves');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar nome' }));
    expect(await screen.findByText('Nome salvo.')).toBeInTheDocument();
  });
});

describe('Empresa', () => {
  it('owner edita site e apresentação (rascunho do agente); site inválido é recusado', async () => {
    renderAt('tab=empresa');
    const site = await screen.findByLabelText('Site');
    await userEvent.clear(site);
    await userEvent.type(site, 'padaria.test');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar site' }));
    expect(screen.getByText('Informe o endereço completo, com https://.')).toBeInTheDocument();
    await userEvent.clear(site);
    await userEvent.type(site, 'https://padaria.test');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar site' }));
    expect(await screen.findByText('Site salvo.')).toBeInTheDocument();

    expect(await screen.findByLabelText('Nome comercial')).toHaveValue(
      'Agência Exemplo (fictícia)',
    );
    expect(screen.getByText(/Versão ativa 1/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Salvar no rascunho do agente' }));
    expect(await screen.findByText('Salvo no rascunho do agente.')).toBeInTheDocument();
    expect(await screen.findByText(/Rascunho da versão 2/)).toBeInTheDocument();
  });

  it('viewer só lê: sem botões de salvar e sem o contexto do agente', async () => {
    session.role = 'viewer';
    renderAt('tab=empresa');
    expect(await screen.findByText(/Somente leitura/)).toBeInTheDocument();
    expect(await screen.findByLabelText('Site')).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: /Salvar/ })).toBeNull();
    expect(screen.getByText('Organização fictícia')).toBeInTheDocument();
    expect(screen.queryByLabelText('Nome comercial')).toBeNull();
  });
});

describe('Catálogo comercial', () => {
  it('explica a falha fechada; valida o teto do desconto; salva com nova revisão', async () => {
    renderAt('tab=catalogo');
    expect(
      await screen.findByText(
        'Sem catálogo, a IA manda para revisão humana todo rascunho que cite serviço ou preço.',
      ),
    ).toBeInTheDocument();
    // Painel "Onde isso aparece": o pacote do catálogo com preço e prazo.
    expect(screen.getByRole('heading', { name: 'Onde isso aparece' })).toBeInTheDocument();
    expect(screen.getByText('Prazo: 15 dias úteis')).toBeInTheDocument();
    const max = await screen.findByLabelText('Teto (%)');
    await userEvent.clear(max);
    await userEvent.type(max, '150');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar catálogo' }));
    expect(screen.getByText('Teto: até 100.')).toBeInTheDocument();
    await userEvent.clear(max);
    await userEvent.type(max, '15');
    await userEvent.click(screen.getByRole('button', { name: 'Adicionar serviço' }));
    await userEvent.type(screen.getByLabelText('Serviço 2: nome'), 'Loja Virtual');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar catálogo' }));
    expect(await screen.findByText(/Catálogo salvo \(revisão \d+\)/)).toBeInTheDocument();
    expect(mockSettings.catalog.services.map((s) => s.service_id)).toEqual([
      'site',
      'loja-virtual',
    ]);
    expect(mockSettings.catalog.discount_policy).toEqual({
      max_percent: 15,
      condition: 'pagamento à vista',
    });
  });

  it('sales só lê', async () => {
    session.role = 'sales';
    renderAt('tab=catalogo');
    expect(await screen.findByLabelText('Serviço 1: nome')).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Salvar catálogo' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Adicionar serviço' })).toBeNull();
  });
});

describe('WhatsApp', () => {
  it('modo simulado: avisos de risco e passo a passo do servidor, sem botões de conexão', async () => {
    renderAt('tab=whatsapp');
    expect(await screen.findByRole('heading', { name: 'Modo simulado' })).toBeInTheDocument();
    const note = screen.getByRole('note');
    expect(note).toHaveTextContent('cliente não oficial');
    expect(note).toHaveTextContent('número dedicado');
    expect(note).toHaveTextContent('bloquear o número');
    for (const v of [
      'MESSAGING_MODE=baileys',
      'WA_REAL_SESSION_ENABLED=true',
      'MESSAGING_PROVIDER=whatsapp_gateway',
    ])
      expect(screen.getAllByText(v).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Conectar com/ })).toBeNull();
  });

  it('gateway inacessível: estado próprio, sem passo a passo nem botões', async () => {
    channel.override = {
      provider: 'whatsapp_gateway',
      gateway_mode: null,
      real_sending_enabled: false,
      connection: 'unreachable',
      session_id: 'principal',
    } satisfies MessagingStatus;
    renderAt('tab=whatsapp');
    expect(await screen.findByRole('heading', { name: 'Gateway inacessível' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Modo simulado' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Conectar com/ })).toBeNull();
  });

  it('real + sales: só leitura', async () => {
    mockSettings.wa.real = true;
    session.role = 'sales';
    renderAt('tab=whatsapp');
    expect(
      await screen.findByText(
        'Somente proprietário e administradores conectam ou desconectam o WhatsApp.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Conectar com/ })).toBeNull();
  });

  it('real + owner: QR gerado no navegador com validade; cancelar desconecta', async () => {
    mockSettings.wa.real = true;
    renderAt('tab=whatsapp');
    await userEvent.click(await screen.findByRole('button', { name: 'Conectar com QR Code' }));
    expect(
      await screen.findByRole('img', { name: 'QR Code de pareamento do WhatsApp' }),
    ).toBeInTheDocument();
    expect(await screen.findByText(/QR válido por mais \d+ s\./)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar pareamento' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar desconexão' }));
    expect(await screen.findByText('Sessão encerrada')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /QR Code/ })).toBeNull();
  });

  it('real + admin: código exige E.164 e mostra o código em dois blocos', async () => {
    mockSettings.wa.real = true;
    session.role = 'admin';
    renderAt('tab=whatsapp');
    const phone = await screen.findByLabelText('Número do WhatsApp (com DDI)');
    await userEvent.type(phone, '1198');
    await userEvent.click(screen.getByRole('button', { name: 'Conectar com código' }));
    expect(screen.getByText(/Informe o número com DDI e DDD/)).toBeInTheDocument();
    await userEvent.clear(phone);
    await userEvent.type(phone, '+55 11 98765-4321');
    await userEvent.click(screen.getByRole('button', { name: 'Conectar com código' }));
    const box = await screen.findByText('Código de pareamento');
    expect(within(box.parentElement!).getByText('FARE-JA42')).toBeInTheDocument();
    expect(screen.getByText(/Código válido por mais \d+ s\./)).toBeInTheDocument();
  });
});
