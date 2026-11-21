import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSyncExternalStore } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { DashboardPage, toPoints } from '@/ui/pages/Dashboard/DashboardPage';
import { CRMPage } from './CRMPage';

// Radix (Checkbox da seleção em lote) mede o controle com ResizeObserver, ausente no jsdom.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

// Roteador com estado: replace/push mudam a URL e a tela re-renderiza a partir dela (como no Next).
const nav = {
  path: '/crm',
  search: new URLSearchParams(),
  listeners: new Set<() => void>(),
};
function go(url: string) {
  const [path, query = ''] = url.split('?');
  nav.path = path ?? '/';
  nav.search = new URLSearchParams(query);
  nav.listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  nav.listeners.add(l);
  return () => nav.listeners.delete(l);
};
vi.mock('next/navigation', () => ({
  useSearchParams: () => useSyncExternalStore(subscribe, () => nav.search),
  usePathname: () => useSyncExternalStore(subscribe, () => nav.path),
  useRouter: () => ({ replace: (u: string) => go(u), push: (u: string) => go(u) }),
}));

function renderAt(url: string, page: 'crm' | 'dashboard' = 'crm') {
  go(url);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>{page === 'crm' ? <CRMPage /> : <DashboardPage />}</TooltipProvider>
    </QueryClientProvider>,
  );
}
const url = () => `${nav.path}${nav.search.size ? `?${nav.search}` : ''}`;

describe('Dashboard → destinos dos KPIs e do funil', () => {
  it('cada KPI é um link para o destino com os filtros do período', async () => {
    renderAt('/dashboard?period=30d', 'dashboard');
    const href = async (name: RegExp) =>
      (await screen.findByRole('link', { name })).getAttribute('href');
    expect(await href(/Leads no CRM/)).toBe('/crm');
    expect(await href(/Conversas abertas/)).toBe('/conversas?state=open');
    expect(await href(/Oportunidades abertas/)).toBe('/crm?view=opportunities&stage=open');
    expect(await href(/^Fechados/)).toBe('/crm?stage=WON&period=30d');
    expect(await href(/Valor ganho/)).toBe('/crm?stage=WON&period=30d');
    // escopo explícito: estoque "agora" × "no período"
    expect(
      within(await screen.findByRole('link', { name: /Leads no CRM/ })).getByText('agora'),
    ).toBeInTheDocument();
    expect(
      within(await screen.findByRole('link', { name: /^Fechados/ })).getByText('últimos 30 dias'),
    ).toBeInTheDocument();
    // etapa do funil filtra o CRM pelo status
    expect(await href(/^Novo: \d+ leads agora/)).toBe('/crm?status=NEW');
  });

  it('trocar o período atualiza a URL; legenda do gráfico liga/desliga série', async () => {
    renderAt('/dashboard', 'dashboard');
    await userEvent.click(await screen.findByRole('radio', { name: 'Hoje' }));
    expect(url()).toBe('/dashboard?period=today');
    expect(await screen.findByRole('link', { name: /^Fechados/ })).toHaveAttribute(
      'href',
      '/crm?stage=WON&period=today',
    );
    const legend = await screen.findByRole('button', { name: 'Conversas iniciadas' });
    expect(legend).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(legend);
    expect(legend).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('CRM com filtros na URL', () => {
  it('stage=WON&period abre a lista de oportunidades ganhas no período', async () => {
    renderAt('/crm?stage=WON&period=30d');
    const table = await screen.findByRole('table', { name: 'Oportunidades do CRM' });
    expect(within(table).getByText('TechMove')).toBeInTheDocument();
    expect(within(table).queryByText('PetAmigo')).not.toBeInTheDocument(); // em Proposta
    expect(screen.getByRole('radio', { name: /Oportunidades/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('mudar a visualização reescreve a URL; voltar/recarregar restaura pela URL', async () => {
    const view = renderAt('/crm?stage=open&period=30d');
    await screen.findByRole('table', { name: 'Oportunidades do CRM' });
    await userEvent.click(screen.getByRole('radio', { name: /Tabela/ }));
    expect(url()).toBe('/crm?view=table&period=30d'); // stage só vale para oportunidades
    expect(await screen.findByRole('table', { name: 'Leads do CRM' })).toBeInTheDocument();

    // "voltar": a URL anterior volta e a tela acompanha
    go('/crm?view=opportunities&stage=open&period=30d');
    expect(await screen.findByRole('table', { name: 'Oportunidades do CRM' })).toBeInTheDocument();

    // "recarregar": montar de novo a partir da mesma URL dá o mesmo estado
    view.unmount();
    renderAt('/crm?view=table&status=WON');
    const table = await screen.findByRole('table', { name: 'Leads do CRM' });
    expect(within(table).getByText('TechMove')).toBeInTheDocument();
    expect(within(table).queryByText('PetAmigo')).not.toBeInTheDocument();
  });

  it('abrir um lead preserva os filtros da URL', async () => {
    renderAt('/crm?view=table&status=WON');
    const table = await screen.findByRole('table', { name: 'Leads do CRM' });
    await userEvent.click(within(table).getAllByRole('button', { name: /TechMove/ })[0]!);
    expect(url()).toMatch(/^\/crm\?view=table&status=WON&lead=/);
  });
});

describe('Nome a confirmar (ADR-04, complemento 2)', () => {
  it('drawer mostra o selo e os candidatos; confirmar troca o nome e limpa o selo', async () => {
    renderAt('/crm?view=table&lead=10000000-0000-4000-8000-000000000008');
    const drawer = await screen.findByRole('dialog');
    expect(within(drawer).getAllByText('Nome a confirmar').length).toBeGreaterThan(0);
    await userEvent.click(
      within(drawer).getByRole('button', { name: /Padaria Pão de Ouro.*Google/ }),
    );
    expect(within(drawer).getByLabelText('Nome confirmado')).toHaveValue('Padaria Pão de Ouro');
    await userEvent.clear(within(drawer).getByLabelText('Nome confirmado'));
    await userEvent.type(within(drawer).getByLabelText('Nome confirmado'), 'Pão de Ouro Padaria');
    await userEvent.click(within(drawer).getByRole('button', { name: 'Confirmar' }));
    expect(
      await within(drawer).findByRole('heading', { name: 'Pão de Ouro Padaria' }),
    ).toBeInTheDocument();
    expect(within(drawer).getByText('Nome confirmado')).toBeInTheDocument();
    expect(within(drawer).queryByText('Nome a confirmar')).not.toBeInTheDocument();
  });
});

describe('regressões de URL e série', () => {
  it('trocar a visualização depois de montar e abrir um lead mantém a visualização', async () => {
    renderAt('/crm');
    await userEvent.click(await screen.findByRole('radio', { name: /Tabela/ }));
    const table = await screen.findByRole('table', { name: 'Leads do CRM' });
    await userEvent.click(within(table).getAllByRole('button', { name: /TechMove/ })[0]!);
    expect(url()).toMatch(/^\/crm\?view=table&lead=/);
  });

  it('períodos longos (> 31 dias) somam por semana; até 31 dias, um ponto por dia', () => {
    const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    const series = (n: number) => {
      const pts = Array.from({ length: n }, (_, i) => ({ date: day(i), count: 1, value: 10 }));
      return { leads_created: pts, conversations_started: pts, deals_won: pts };
    };
    const weekly = toPoints(series(60));
    expect(weekly).toHaveLength(9); // 8 semanas cheias + 4 dias
    expect(weekly[0]).toMatchObject({
      label: '01/01',
      detail: '01/01 a 07/01',
      values: { leads: 7, won: 7, won_value: 70 },
    });
    expect(weekly.at(-1)!.values.leads).toBe(4);
    expect(toPoints(series(31))).toHaveLength(31);
  });
});

describe('Seleção em lote na tabela do CRM', () => {
  it('seleciona leads e cria campanha com exatamente os selecionados', async () => {
    renderAt('/crm?view=table&status=NEW');
    const table = await screen.findByRole('table', { name: 'Leads do CRM' });
    const boxes = within(table).getAllByRole('checkbox', { name: /^Selecionar / });
    expect(boxes).toHaveLength(2);
    for (const b of boxes) await userEvent.click(b);
    const bar = screen.getByRole('region', { name: 'Ações em lote' });
    expect(within(bar).getByText('2 selecionado(s)')).toBeInTheDocument();
    await userEvent.click(
      within(bar).getByRole('button', { name: /Criar campanha com 2 selecionado/ }),
    );
    expect(nav.path).toBe('/campanhas');
    expect(nav.search.get('leads')?.split(',')).toEqual([
      '10000000-0000-4000-8000-000000000001',
      '10000000-0000-4000-8000-000000000003',
    ]);
  });

  it('lead fora de status de campanha não entra na contagem do botão', async () => {
    renderAt('/crm?view=table&status=WON');
    const table = await screen.findByRole('table', { name: 'Leads do CRM' });
    await userEvent.click(within(table).getAllByRole('checkbox', { name: /^Selecionar / })[0]!);
    const bar = screen.getByRole('region', { name: 'Ações em lote' });
    expect(
      within(bar).getByRole('button', { name: /Criar campanha com 0 selecionado/ }),
    ).toBeDisabled();
    await userEvent.click(within(bar).getByRole('button', { name: /Limpar seleção/ }));
    expect(screen.queryByRole('region', { name: 'Ações em lote' })).not.toBeInTheDocument();
  });
});

describe('Gaveta do lead: acompanhamento e histórico (FR-CRM-002)', () => {
  it('agenda a próxima ação com data e ela aparece no acompanhamento e no histórico', async () => {
    renderAt('/crm?view=table&lead=10000000-0000-4000-8000-000000000009');
    const drawer = await screen.findByRole('dialog');
    expect(
      await within(drawer).findByText(/Conversa registrada no canal simulado/),
    ).toBeInTheDocument();
    await userEvent.type(within(drawer).getByLabelText('Próxima ação'), 'Ligar para fechar');
    await userEvent.type(within(drawer).getByLabelText('Quando'), '2026-12-01T10:30');
    await userEvent.click(within(drawer).getByRole('button', { name: /Agendar/ }));
    expect(await within(drawer).findByText(/Ligar para fechar ·/)).toBeInTheDocument();
    await userEvent.click(within(drawer).getByRole('button', { name: /Concluir/ }));
    expect(await within(drawer).findByText('Nenhuma agendada')).toBeInTheDocument();
  });

  it('lead sem oportunidade aceita nota e explica onde ficam as atividades', async () => {
    renderAt('/crm?view=table&lead=10000000-0000-4000-8000-000000000008');
    const drawer = await screen.findByRole('dialog');
    expect(within(drawer).getByText(/abre quando o lead responde/)).toBeInTheDocument();
    expect(within(drawer).queryByLabelText('Próxima ação')).not.toBeInTheDocument();
    await userEvent.type(
      within(drawer).getByLabelText('Texto da nota ou atividade'),
      'Prefere contato à tarde',
    );
    await userEvent.click(within(drawer).getByRole('button', { name: /Salvar/ }));
    expect(await within(drawer).findByText('Prefere contato à tarde')).toBeInTheDocument();
  });
});
