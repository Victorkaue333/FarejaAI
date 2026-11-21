import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { conversationId, mockLeads } from '@/features/crm/mocks/leads';
import { ConversasPage } from './ConversasPage';
import { returnReason } from './sections/InsightsPanel';

// Arquivo próprio: estes fluxos mudam o estado do mock (compartilhado dentro do arquivo).
const nav = vi.hoisted(() => ({ search: new URLSearchParams() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => nav.search,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

function renderAt(query: string) {
  nav.search = new URLSearchParams(query);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ConversasPage />
    </QueryClientProvider>,
  );
}

describe('returnReason', () => {
  it('opção curta + detalhe opcional; "Outro motivo" exige texto', () => {
    expect(returnReason('Atendimento humano encerrado', '')).toBe('Atendimento humano encerrado');
    expect(returnReason('Atendimento humano encerrado', ' ok ')).toBe(
      'Atendimento humano encerrado: ok',
    );
    expect(returnReason('Outro motivo', '  ')).toBeNull();
    expect(returnReason('Outro motivo', 'cliente volta amanhã')).toBe('cliente volta amanhã');
  });
});

describe('Conversas — abrir a conversa marca como lida', () => {
  it('a conversa aberta perde o contador de não lidas; as outras mantêm', async () => {
    const view = renderAt('');
    const badges = async () =>
      within(await screen.findByRole('list', { name: 'Lista de conversas' })).queryAllByText(
        /não lidas/,
      ).length;
    const before = await badges();
    expect(before).toBeGreaterThan(0);
    view.unmount();

    renderAt(`c=${conversationId(1)}`); // semente com 2 não lidas
    await screen.findAllByText(/Olá, Renato!/);
    await waitFor(async () => expect(await badges()).toBe(before - 1));
  });
});

describe('Conversas — Devolver à IA pede motivo', () => {
  it('abre o formulário com motivos curtos e só devolve com motivo', async () => {
    renderAt(`c=${conversationId(3)}`);
    await screen.findAllByText(/Perfeito, Diego!/);
    await userEvent.click(screen.getByRole('button', { name: /Devolver à IA/ }));
    const form = screen.getByRole('form', { name: 'Motivo para devolver à IA' });
    expect(form).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'Outro motivo' }));
    const confirm = screen.getByRole('button', { name: 'Confirmar devolução' });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Descreva o motivo'), 'cliente volta amanhã');
    await userEvent.click(confirm);
    expect(await screen.findByText('Conversa devolvida à IA.')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Pausar automação/ })).toBeInTheDocument();
  });
});

describe('Conversas — painel Agente IA sem jargão e recusa do cliente', () => {
  it('sem análise mostra texto de usuário; recusa só move para Perdido com confirmação humana', async () => {
    const lead = mockLeads.find((l) => l.conversation_id === conversationId(1))!;
    renderAt(`c=${conversationId(1)}`);
    await screen.findAllByText(/Olá, Renato!/);
    expect(screen.queryByText(/ConversationInsight/)).toBeNull();

    await userEvent.click(screen.getByText('Simulação (somente desenvolvimento)'));
    await userEvent.type(
      screen.getByLabelText('Texto fictício enviado como se fosse o contato'),
      'Não tenho interesse, obrigado',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Simular mensagem do contato' }));
    await screen.findByText(/Mensagem simulada registrada/);
    await userEvent.click(screen.getByRole('button', { name: /Gerar nova sugestão/ }));

    const confirm = await screen.findByRole('button', { name: 'Confirmar: mover para Perdido' });
    expect(screen.getByText('Cliente recusou?')).toBeInTheDocument();
    expect(lead.status).not.toBe('LOST'); // a IA só sugere
    await userEvent.click(confirm);
    expect(await screen.findByText(/Perdido no CRM/)).toBeInTheDocument();
    expect(lead.status).toBe('LOST');
  });
});
