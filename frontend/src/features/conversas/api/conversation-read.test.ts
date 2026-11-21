import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockLeads } from '@/features/crm/mocks/leads';
import { toConversation, wire } from '@/lib/api/adapters';
import { getInsight, markConversationRead } from './conversas';
import { keepData } from '../hooks/use-conversas';

vi.mock('@/lib/env', async (orig) => ({
  ...(await orig<typeof import('@/lib/env')>()),
  isMock: () => false,
}));

afterEach(() => vi.unstubAllGlobals());

const stub = (body: unknown, status = 200) => {
  const fetch = vi
    .fn()
    .mockResolvedValue(new Response(body === undefined ? null : JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

const handoff = {
  id: 'h1',
  organization_id: 'o1',
  conversation_id: 'c1',
  lead_id: 'l1',
  reason: 'REQUESTED_BY_CONTACT',
  triggered_by: { kind: 'SYSTEM', user_id: null },
  summary: 'Contato pediu para falar com uma pessoa.',
  context: {},
  assignee_user_id: null,
  state: 'PENDING',
  created_at: '2026-11-21T10:00:00.000Z',
  accepted_at: null,
  closed_at: null,
};
const row = (over: Record<string, unknown> = {}) =>
  wire.conversation.parse({
    id: 'c1',
    lead_id: 'l1',
    state: 'HUMAN_PENDING',
    channel: 'WHATSAPP',
    last_inbound_at: '2026-11-21T09:00:00.000Z',
    last_outbound_at: null,
    last_message_preview: 'Quero falar com alguém',
    last_message_at: '2026-11-21T09:59:00.000Z',
    unread_count: 3,
    handoff,
    created_at: '2026-11-20T10:00:00.000Z',
    updated_at: '2026-11-21T10:00:00.000Z',
    ...over,
  });

describe('adaptador de conversa — prévia, não lidas e handoff do backend', () => {
  it('usa o que a lista traz em vez de valores fixos', () => {
    const c = toConversation(row(), mockLeads[0]!);
    expect(c.last_message_preview).toBe('Quero falar com alguém');
    expect(c.last_message_at).toBe('2026-11-21T09:59:00.000Z');
    expect(c.unread_count).toBe(3);
    expect(c.channel).toBe('WHATSAPP');
    expect(c.handoff).toMatchObject({ reason: 'REQUESTED_BY_CONTACT', summary: handoff.summary });
  });

  it('resposta sem resumo (POST /conversations) cai nos padrões; motivo desconhecido não quebra a lista', () => {
    const c = toConversation(
      row({
        last_message_preview: undefined,
        last_message_at: undefined,
        unread_count: undefined,
        handoff: { ...handoff, reason: 'NOVO' },
      }),
      mockLeads[0]!,
    );
    expect(c).toMatchObject({ last_message_preview: '', unread_count: 0, handoff: null });
    expect(c.last_message_at).toBe('2026-11-21T09:00:00.000Z');
  });
});

describe('GET /v1/conversations/{id}/insight', () => {
  it('sem análise ({}) vira null: a tela mostra "sem análise"', async () => {
    const fetch = stub({});
    await expect(getInsight('c1')).resolves.toBeNull();
    expect(String(fetch.mock.calls[0]![0])).toContain('/v1/conversations/c1/insight');
  });

  it('análise gravada volta como veio (inclusive outdated)', async () => {
    const stored = { decision: 'HANDOFF', ai_available: true, outdated: true };
    stub(stored);
    await expect(getInsight('c1')).resolves.toEqual(stored);
  });
});

describe('POST /v1/conversations/{id}/read', () => {
  it('marca como lida (204 sem corpo)', async () => {
    const fetch = stub(undefined, 204);
    await expect(markConversationRead('c1')).resolves.toBeUndefined();
    const [url, init] = fetch.mock.calls[0]!;
    expect(String(url)).toContain('/v1/conversations/c1/read');
    expect((init as RequestInit).method).toBe('POST');
  });
});

describe('keepData (falha de polling)', () => {
  it('com dados na tela, erro de recarga não troca a tela por erro; sem dados, erro aparece', () => {
    expect(keepData({ data: [1], isError: true }).isError).toBe(false);
    expect(keepData({ data: undefined, isError: true }).isError).toBe(true);
  });
});
