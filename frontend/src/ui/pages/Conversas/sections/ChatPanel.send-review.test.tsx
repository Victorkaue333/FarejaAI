import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockSession } from '@/features/auth/mocks/session';
import { conversationId } from '@/features/crm/mocks/leads';
import { mockConversations } from '@/features/conversas/mocks/conversas';
import { ApiError } from '@/lib/api/errors';
import type { Message } from '@/lib/api/provisional';
import { ChatPanel } from './ChatPanel';

// Fase 1.4: envio que talvez tenha saído nunca oferece "tentar de novo"; revisão só para quem pode.
const api = vi.hoisted(() => ({
  messages: [] as Message[],
  sendHumanMessage: vi.fn(),
  reviewSend: vi.fn(),
  role: 'owner' as string,
}));

vi.mock('@/features/conversas/api/conversas', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/conversas/api/conversas')>()),
  listMessages: async () => api.messages,
  sendHumanMessage: api.sendHumanMessage,
  reviewSend: api.reviewSend,
}));
vi.mock('@/features/auth/api/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/auth/api/session')>()),
  getSession: async () => ({ ...mockSession, role: api.role }),
}));

const conv = {
  ...mockConversations.find((c) => c.id === conversationId(3))!,
  state: 'HUMAN_ACTIVE' as const,
};
const pending: Message = {
  id: 'm-pendente',
  conversation_id: conv.id,
  direction: 'OUTBOUND',
  author: 'HUMAN',
  text: 'Segue o orçamento.',
  created_at: new Date().toISOString(),
  simulated: false,
  status: 'OUTCOME_UNKNOWN',
  author_user_id: 'outra-pessoa',
};

function renderChat() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ChatPanel
        conversation={conv}
        draft={{ conversationId: conv.id, text: 'Olá de novo', source: null, flags: [] }}
        onDraftChange={() => undefined}
        composerRef={null}
        onOpenInsights={() => undefined}
        onBack={() => undefined}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.messages = [pending];
  api.role = 'owner';
  api.sendHumanMessage.mockReset();
  api.reviewSend.mockReset().mockResolvedValue(undefined);
});

describe('ChatPanel — envio não confirmado', () => {
  it('mostra o selo e, para admin+, registra a revisão sem reenviar', async () => {
    renderChat();
    expect(await screen.findByText('Envio não confirmado')).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Não chegou' }));
    expect(api.reviewSend).toHaveBeenCalledWith('m-pendente', 'NOT_SENT');
    expect(api.sendHumanMessage).not.toHaveBeenCalled();
  });

  it('sales que não é o autor vê o aviso, sem ação de revisão', async () => {
    api.role = 'sales';
    renderChat();
    expect(await screen.findByText(/o autor ou um administrador confere/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Não chegou' })).not.toBeInTheDocument();
  });

  it('SEND_OUTCOME_UNKNOWN no envio: aviso de não reenviar, sem "Mensagem não enviada"', async () => {
    api.messages = [];
    api.sendHumanMessage.mockRejectedValue(
      new ApiError({
        type: 'about:blank',
        title: 'Bad Gateway',
        status: 502,
        code: 'SEND_OUTCOME_UNKNOWN',
        requestId: 'r',
        detail: 'x',
      }),
    );
    renderChat();
    await userEvent.click(await screen.findByRole('button', { name: /Enviar/ }));
    expect(await screen.findByText('Envio não confirmado:')).toBeInTheDocument();
    expect(screen.getByText(/Não reenvie/)).toBeInTheDocument();
    expect(screen.queryByText(/Mensagem não enviada/)).not.toBeInTheDocument();
  });
});
