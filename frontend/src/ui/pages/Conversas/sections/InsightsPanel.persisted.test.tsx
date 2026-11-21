import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { conversationId } from '@/features/crm/mocks/leads';
import { mockConversations } from '@/features/conversas/mocks/conversas';
import type { StoredInsight } from '@/features/conversas/api/conversas';
import type { Conversation } from '@/lib/api/provisional';
import { InsightsPanel } from './InsightsPanel';

// A5/A6: o handoff vem da lista e a análise vem de GET .../insight (sobrevive ao recarregar).
const api = vi.hoisted(() => ({ getInsight: vi.fn() }));
vi.mock('@/features/conversas/api/conversas', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/conversas/api/conversas')>()),
  getInsight: api.getInsight,
}));

const conv: Conversation = {
  ...mockConversations.find((c) => c.id === conversationId(1))!,
  state: 'HUMAN_PENDING',
  handoff: {
    id: 'h1',
    organization_id: 'o1',
    conversation_id: conversationId(1),
    lead_id: 'l1',
    reason: 'PURCHASE_INTENT',
    triggered_by: { kind: 'SYSTEM', user_id: null },
    summary: 'Cliente perguntou preço e prazo.',
    state: 'PENDING',
    created_at: '2026-11-21T10:00:00.000Z',
  },
};

const stored: StoredInsight = {
  classification: {
    schema_version: '1',
    run_id: 'r1',
    model: 'qwen3:8b',
    intent: 'QUESTION_PRICE',
    intent_confidence: 0.8,
    objections: [],
    signals: { requests_human: false, opt_out: false, purchase_intent: true },
    recommended_action: 'HANDOFF',
    language: 'pt-BR',
  },
  decision: 'HANDOFF',
  ai_available: true,
  outdated: true,
};

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <InsightsPanel conversation={conv} onUseSuggestion={() => undefined} />
    </QueryClientProvider>,
  );
}

describe('InsightsPanel — handoff e análise persistida', () => {
  it('mostra motivo e resumo do handoff pendente e a análise gravada, avisando se ficou antiga', async () => {
    api.getInsight.mockResolvedValue(stored);
    renderPanel();
    expect(screen.getByText(/Handoff pendente:/)).toHaveTextContent('Intenção de compra');
    expect(screen.getByText('Cliente perguntou preço e prazo.')).toBeInTheDocument();
    expect(await screen.findByText('Intenção detectada')).toBeInTheDocument();
    expect(screen.getByText(/Chegou mensagem nova depois desta análise/)).toBeInTheDocument();
  });

  it('sem análise gravada: texto de usuário, sem jargão', async () => {
    api.getInsight.mockResolvedValue(null);
    renderPanel();
    expect(await screen.findByText('Sem análise da IA ainda')).toBeInTheDocument();
    expect(screen.queryByText(/ai_runs|insight/i)).toBeNull();
  });
});
