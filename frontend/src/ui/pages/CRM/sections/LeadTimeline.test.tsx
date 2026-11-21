import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockLeads, mockOpportunities } from '@/features/crm/mocks/leads';
import { LeadTimeline } from './LeadTimeline';

vi.mock('@/features/auth/hooks/use-session', () => ({
  sessionKey: ['session'],
  useSession: () => ({ data: { user: { id: 'u1' }, role: 'owner' } }),
}));
const api = vi.hoisted(() => ({ getLeadTimeline: vi.fn(), addLeadNote: vi.fn() }));
vi.mock('@/features/crm/api/crm', async (orig) => ({
  ...(await orig<typeof import('@/features/crm/api/crm')>()),
  ...api,
}));

const lead = mockLeads[0]!;
const opportunity = mockOpportunities[0]!;
const timeline = (truncated: boolean) => ({
  truncated,
  last_contact_at: null,
  next_action: null,
  items: [
    {
      id: 'n1',
      kind: 'NOTE',
      summary: 'Nota antiga',
      author_name: 'Ana',
      created_at: '2026-11-20T10:00:00.000Z',
    },
  ],
});

const mount = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <LeadTimeline lead={lead} opportunity={opportunity} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  api.getLeadTimeline.mockReset().mockResolvedValue(timeline(false));
  api.addLeadNote.mockReset().mockResolvedValue(undefined);
});

describe('LeadTimeline: rascunhos e histórico cortado', () => {
  it('nota e próxima ação voltam depois de fechar a gaveta; a nota some ao salvar', async () => {
    const user = userEvent.setup();
    const first = mount();
    await user.type(screen.getByLabelText('Texto da nota ou atividade'), 'Ligar na segunda');
    await user.type(screen.getByLabelText('Próxima ação'), 'Mandar proposta');
    first.unmount();

    mount();
    const note = screen.getByLabelText('Texto da nota ou atividade');
    expect(note).toHaveValue('Ligar na segunda');
    expect(screen.getByLabelText('Próxima ação')).toHaveValue('Mandar proposta');

    await user.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(api.addLeadNote).toHaveBeenCalledWith(lead.id, 'Ligar na segunda');
    await vi.waitFor(() => expect(note).toHaveValue(''));
    expect(sessionStorage.getItem(`fareja:draft:u1:nota:${lead.id}`)).toBeNull();
  });

  it('avisa quando o backend cortou o histórico (truncated)', async () => {
    api.getLeadTimeline.mockResolvedValue(timeline(true));
    mount();
    expect(await screen.findByText(/Mostrando os 50 registros mais recentes/)).toBeInTheDocument();
  });

  it('sem corte, sem aviso', async () => {
    mount();
    await screen.findByText('Nota antiga');
    expect(screen.queryByText(/Mostrando os 50 registros mais recentes/)).toBeNull();
  });
});
