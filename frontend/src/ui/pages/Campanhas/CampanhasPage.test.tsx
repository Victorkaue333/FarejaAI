import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Campaign, CampaignDetail, CampaignLead } from '@/features/campanhas/api/campanhas';
import { CampanhasPage } from './CampanhasPage';

const nav = vi.hoisted(() => ({ search: new URLSearchParams() }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/campanhas',
  useSearchParams: () => nav.search,
  useRouter: () => ({ push: vi.fn() }),
}));
const session = vi.hoisted(() => ({ role: 'owner' }));
vi.mock('@/features/auth/hooks/use-session', () => ({
  sessionKey: ['session'],
  useSession: () => ({ data: { role: session.role, user: { id: 'u1', name: 'Victor' } } }),
}));
const api = vi.hoisted(() => ({
  listCampaigns: vi.fn(),
  getCampaign: vi.fn(),
  approveCampaign: vi.fn(),
  previewCampaign: vi.fn(),
  createCampaign: vi.fn(),
  requestDrafts: vi.fn(),
  scheduleCampaign: vi.fn(),
  setCampaignPaused: vi.fn(),
  updateCampaignLead: vi.fn(),
  markManualSent: vi.fn(),
}));
vi.mock('@/features/campanhas/api/campanhas', () => api);

const base: Campaign = {
  id: 'c1',
  name: 'Sites — Campinas',
  channel: 'WHATSAPP',
  status: 'APPROVED',
  paused: false,
  paused_at: null,
  pause_reason: null,
  legal_basis_note: null,
  approved_at: null,
  created_at: '2026-11-19T12:00:00Z',
  filters: { niches: ['Padarias', 'Barbearias'], statuses: ['NEW'], website: 'ANY', min_score: 0 },
  per_niche_limit: 5,
  daily_cap: 20,
  send_windows: [
    { start: 540, end: 720 },
    { start: 840, end: 1080 },
  ],
  min_interval_seconds: 180,
  send_mode: 'AUTO',
  recontact_days: 30,
  max_daily_failures: 3,
};
const lead = (over: Partial<CampaignLead>): CampaignLead => ({
  id: 'l1',
  lead_id: 'x1',
  niche: 'Padarias',
  status: 'DRAFTED',
  company_name: 'Padaria Sol (fictícia)',
  phone: '+5511987654321',
  score: 80,
  lead_status: 'NEW',
  gaps: ['NO_WEBSITE'],
  text: 'Olá, aqui é Victor. Vi que a Padaria Sol ainda não tem site. Se não quiser receber, é só avisar.',
  edited: false,
  draft_source: 'AI',
  needs_review: false,
  review_notes: [],
  approved_at: null,
  sent_at: null,
  sent_manually: false,
  failure_code: null,
  sending: false,
  replied: false,
  ...over,
});
const detail = (over: Partial<CampaignDetail> = {}): CampaignDetail => ({
  ...base,
  leads: [
    lead({}),
    lead({
      id: 'l2',
      lead_id: 'x2',
      company_name: 'Barbearia Lua (fictícia)',
      niche: 'Barbearias',
      review_notes: ['LINK'],
    }),
  ],
  today: {
    date: '2026-11-19',
    timezone: 'America/Sao_Paulo',
    sent: 3,
    daily_cap: 20,
    scheduled: 4,
    awaiting_review: 2,
    generating: 0,
    replies: 1,
    opt_outs: 0,
    failures: 0,
    next_window: { today: true, start: '14:00' },
  },
  ...over,
});

const renderPage = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <CampanhasPage />
    </QueryClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  session.role = 'owner';
  nav.search = new URLSearchParams();
});

describe('Campanhas', () => {
  it('lista as campanhas com status e canal', async () => {
    api.listCampaigns.mockResolvedValue({ items: [base] });
    renderPage();
    expect(await screen.findByText('Sites — Campinas')).toBeInTheDocument();
    expect(screen.getByText('Aprovada')).toBeInTheDocument();
    expect(screen.getByText('WhatsApp')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Nova campanha/ })).toBeInTheDocument();
  });

  it('viewer não cria campanha', async () => {
    session.role = 'viewer';
    api.listCampaigns.mockResolvedValue({ items: [] });
    renderPage();
    expect(await screen.findByText('Nenhuma campanha ainda')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Nova campanha/ })).not.toBeInTheDocument();
  });

  it('painel do dia, texto com link bloqueado e aprovação só com base legal e opção de sair confirmadas', async () => {
    nav.search = new URLSearchParams('id=c1');
    api.getCampaign.mockResolvedValue(detail());
    api.approveCampaign.mockResolvedValue({ approved: ['l1'], rejected: [] });
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText('3/20')).toBeInTheDocument();
    expect(screen.getByText(/Próxima janela: hoje às 14:00/)).toBeInTheDocument();
    expect(screen.getByText(/Corrija antes de aprovar/)).toBeInTheDocument();
    // Só o rascunho sem bloqueio pode ser selecionado.
    expect(screen.queryByRole('checkbox', { name: /Barbearia Lua/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /Padaria Sol/ }));
    await user.click(screen.getByRole('button', { name: /Aprovar selecionados \(1\)/ }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: /^Aprovar$/ });
    expect(confirm).toBeDisabled();
    await user.click(within(dialog).getByRole('checkbox'));
    expect(confirm).toBeEnabled();
    await user.click(confirm);
    expect(api.approveCampaign).toHaveBeenCalledWith(
      'c1',
      ['l1'],
      expect.objectContaining({ basis: 'LEGITIMATE_INTEREST', opt_out_in_message: true }),
    );
  });

  it('sales não aprova nem agenda', async () => {
    session.role = 'sales';
    nav.search = new URLSearchParams('id=c1');
    api.getCampaign.mockResolvedValue(detail());
    renderPage();
    expect(await screen.findByText('3/20')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Aprovar selecionados/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Agendar envio/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Gerar lote do dia/ })).toBeInTheDocument();
  });

  it('modo manual: abre o WhatsApp com o texto pronto e marca como enviado', async () => {
    nav.search = new URLSearchParams('id=c1');
    api.getCampaign.mockResolvedValue(
      detail({ send_mode: 'MANUAL', status: 'SCHEDULED', leads: [lead({ status: 'APPROVED' })] }),
    );
    api.markManualSent.mockResolvedValue({
      id: 'l1',
      status: 'SENT',
      sent_at: '2026-11-19T13:00:00Z',
    });
    const user = userEvent.setup();
    renderPage();
    const link = await screen.findByRole('link', { name: /Abrir no WhatsApp/ });
    expect(link.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/5511987654321\?text=Ol%C3%A1/);
    await user.click(screen.getByRole('button', { name: /Marcar como enviado/ }));
    expect(api.markManualSent).toHaveBeenCalledWith('c1', 'l1');
  });

  it('campanha pausada mostra o motivo', async () => {
    nav.search = new URLSearchParams('id=c1');
    api.getCampaign.mockResolvedValue(
      detail({ paused: true, pause_reason: 'WHATSAPP_DISCONNECTED' }),
    );
    renderPage();
    expect(await screen.findByText(/Pausada: WhatsApp desconectado/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Retomar/ })).toBeInTheDocument();
  });
});

describe('Campanhas — lista explícita (seleção da Prospecção)', () => {
  // jsdom não implementa ResizeObserver (Checkbox do Radix no diálogo)
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const A = '11111111-1111-4111-8111-111111111111';
  const B = '22222222-2222-4222-8222-222222222222';

  it('?leads= abre "Nova campanha" com a lista, mostra quem fica de fora e cria com lead_ids', async () => {
    nav.search = new URLSearchParams(`leads=${A},${B},nao-e-uuid`);
    api.listCampaigns.mockResolvedValue({ items: [] });
    api.previewCampaign.mockResolvedValue({
      niches: [
        {
          niche: 'Dentistas',
          leads: [
            { lead_id: A, company_name: 'Clínica Sorriso', score: 93, status: 'NEW', gaps: [] },
          ],
        },
      ],
      excluded: { NO_VALID_PHONE: 1 },
      excluded_leads: [{ lead_id: B, company_name: 'Clínica Fixa', reason: 'NO_VALID_PHONE' }],
    });
    api.createCampaign.mockResolvedValue({ ...base, id: 'novo' });
    renderPage();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('2 leads escolhidos')).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Nichos')).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: /Conferir quem entra/ }));
    expect(
      await within(dialog).findByText(/Clínica Fixa — sem celular válido/),
    ).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: /Criar campanha/ }));
    expect(api.createCampaign).toHaveBeenCalledTimes(1);
    const body = api.createCampaign.mock.calls[0]![0];
    expect(body.filters.lead_ids).toEqual([A, B]);
    expect(body.filters.niches).toBeUndefined();
  });

  it('"Usar a última seleção da Prospecção" preenche a lista guardada', async () => {
    localStorage.setItem(
      'fareja:campaign-lead-selection',
      JSON.stringify({ lead_ids: [A], label: '1 empresa', at: '2026-11-20T00:00:00Z' }),
    );
    api.listCampaigns.mockResolvedValue({ items: [] });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /Nova campanha/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Usar a última seleção da Prospecção' }),
    );
    expect(within(dialog).getByText('1 lead escolhido')).toBeInTheDocument();
    localStorage.clear();
  });
});
