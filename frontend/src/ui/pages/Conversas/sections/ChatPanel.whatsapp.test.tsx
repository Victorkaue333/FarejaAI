import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { conversationId } from '@/features/crm/mocks/leads';
import { mockConversations } from '@/features/conversas/mocks/conversas';
import { toConversation, wire } from '@/lib/api/adapters';
import type { Conversation, Lead } from '@/lib/api/provisional';
import { ChatPanel } from './ChatPanel';

// Bug: com o WhatsApp conectado a tela dizia "canal simulado" (adaptador fixava SIMULATED). Agora o canal vem do
// backend e, se faltar algo para o WhatsApp, a tela diz o quê e como resolver (nunca cai para simulado).
const api = vi.hoisted(() => ({
  recordContactPermission: vi.fn(async () => undefined),
  listMessages: vi.fn(async () => []),
}));
const sess = vi.hoisted(() => ({ role: 'owner' }));
vi.mock('@/features/auth/api/session', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/features/auth/api/session')>();
  const { mockSession } = await import('@/features/auth/mocks/session');
  return { ...mod, getSession: async () => ({ ...mockSession, role: sess.role }) };
});
vi.mock('@/features/conversas/api/conversas', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/conversas/api/conversas')>()),
  listMessages: api.listMessages,
  recordContactPermission: api.recordContactPermission,
}));

const base: Conversation = {
  ...mockConversations.find((c) => c.id === conversationId(3))!,
  state: 'HUMAN_ACTIVE',
  channel: 'WHATSAPP',
  lead_phone: '(79) 99998-0000',
};

function renderChat(conv: Conversation) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ChatPanel
        conversation={conv}
        draft={null}
        onDraftChange={() => undefined}
        composerRef={null}
        onOpenInsights={() => undefined}
        onBack={() => undefined}
      />
    </QueryClientProvider>,
  );
}

describe('adaptador de conversa', () => {
  it('mantém o canal e a prontidão que o backend informa', () => {
    const w = wire.conversation.parse({
      id: 'c1',
      lead_id: 'l1',
      state: 'AI_ACTIVE',
      channel: 'WHATSAPP',
      contact_ready: true,
      contact_permission: false,
      created_at: '2026-11-20T00:00:00Z',
      updated_at: '2026-11-20T00:00:00Z',
    });
    const conv = toConversation(w, {
      company_name: 'Clínica',
      identity_source: 'google_places',
      status: 'NEW',
      phone: '(79) 99998-0000',
    } as Lead);
    expect(conv).toMatchObject({
      channel: 'WHATSAPP',
      contact_ready: true,
      contact_permission: false,
      lead_phone: '(79) 99998-0000',
    });
  });
});

describe('ChatPanel no WhatsApp', () => {
  it('conversa vazia diz que está no WhatsApp, sem simulação', async () => {
    renderChat({ ...base, contact_ready: true, contact_permission: true });
    expect(await screen.findByText(/Conversa aberta no WhatsApp/)).toBeInTheDocument();
    expect(screen.queryByText(/canal simulado/)).toBeNull();
    expect(screen.queryByText('Simulação (somente desenvolvimento)')).toBeNull();
    expect(screen.getByLabelText('Responder como humano')).toBeEnabled();
  });

  it('sem celular válido: bloqueia e diz o que falta', async () => {
    renderChat({ ...base, contact_ready: false, contact_permission: true });
    expect(await screen.findByText(/não tem celular válido para o WhatsApp/)).toBeInTheDocument();
    expect(screen.getByLabelText('Responder como humano')).toBeDisabled();
  });

  it('sem base legal: bloqueia, explica e registra com justificativa (mínimo 30 caracteres)', async () => {
    renderChat({ ...base, contact_ready: true, contact_permission: false });
    // owner (sessão do mock): pode registrar a base legal, como na aprovação de campanha
    expect(await screen.findByText('Registrar base legal para contato')).toBeInTheDocument();
    expect(screen.getByText(/Falta registrar a base legal/)).toBeInTheDocument();
    expect(screen.getByLabelText('Responder como humano')).toBeDisabled();
    expect(screen.getByRole('link', { name: /criar uma campanha com este lead/i })).toHaveAttribute(
      'href',
      `/campanhas?leads=${base.lead_id}`,
    );
    await userEvent.click(screen.getByText('Registrar base legal para contato'));
    const submit = screen.getByRole('button', { name: 'Registrar base legal' });
    await userEvent.type(screen.getByLabelText(/Interesse legítimo B2B/), 'curta');
    expect(submit).toBeDisabled();
    await userEvent.type(
      screen.getByLabelText(/Interesse legítimo B2B/),
      ' — clínica sem site, telefone comercial público',
    );
    await userEvent.click(submit);
    expect(api.recordContactPermission).toHaveBeenCalledWith(
      expect.objectContaining({ lead_id: base.lead_id, channel: 'WHATSAPP' }),
      expect.stringContaining('clínica sem site'),
    );
  });
});

describe('base legal: só quem aprova campanhas registra', () => {
  it('sales vê o que falta e o caminho pela campanha, sem o formulário', async () => {
    sess.role = 'sales';
    renderChat({ ...base, contact_ready: true, contact_permission: false });
    expect(await screen.findByText(/Peça a um administrador/)).toBeInTheDocument();
    expect(screen.queryByText('Registrar base legal para contato')).toBeNull();
    expect(
      screen.getByRole('link', { name: /criar uma campanha com este lead/i }),
    ).toBeInTheDocument();
    sess.role = 'owner';
  });
});

describe('base legal registrada na conversa (modo mock, sem chamada real)', () => {
  it('o lead anda pela FSM até "Contato permitido"', async () => {
    const { recordContactPermission: real } = await vi.importActual<
      typeof import('@/features/conversas/api/conversas')
    >('@/features/conversas/api/conversas');
    const { mockLeads } = await import('@/features/crm/mocks/leads');
    const { mockConversations: convs } = await import('@/features/conversas/mocks/conversas');
    const lead = mockLeads.find((l) => l.status === 'NEW')!;
    const conv = { ...convs[0]!, lead_id: lead.id, lead_status: lead.status };
    await real(conv, 'Clínica sem site, telefone comercial público; oferta B2B de site');
    expect(lead.status).toBe('CONTACT_ALLOWED');
  });
});
