import type { Activity, Note, Proposal, StageHistory } from '@fareja/database';
import { Prisma } from '@fareja/database';
import { describe, expect, it, vi } from 'vitest';

import { CrmService } from './crm.module';
import { buildTimeline, lastContact, pickNextAction } from './timeline';

const d = (iso: string) => new Date(iso);
const activity = (o: Partial<Activity>): Activity => ({
  id: 'a1',
  organizationId: 'org',
  opportunityId: 'opp',
  type: 'CALL',
  authorUserId: 'u1',
  occurredAt: d('2026-11-20T10:00:00Z'),
  dueAt: null,
  completedAt: null,
  description: null,
  createdAt: d('2026-11-20T10:00:00Z'),
  updatedAt: d('2026-11-20T10:00:00Z'),
  ...o,
});

describe('histórico do lead (FR-CRM-002)', () => {
  it('junta atividades, notas, etapas e propostas, mais novo primeiro, com nome do autor', () => {
    const items = buildTimeline(
      {
        activities: [activity({ id: 'a1', description: 'Ligou' })],
        notes: [
          {
            id: 'n1',
            organizationId: 'org',
            leadId: 'lead',
            opportunityId: null,
            authorUserId: 'u2',
            body: 'Prefere tarde',
            createdAt: d('2026-11-21T09:00:00Z'),
            updatedAt: d('2026-11-21T09:00:00Z'),
          } satisfies Note,
        ],
        history: [
          {
            id: 'h1',
            organizationId: 'org',
            leadId: 'lead',
            opportunityId: null,
            kind: 'LEAD_STATUS',
            fromValue: 'CONTACTED',
            toValue: 'REPLIED',
            actorUserId: null,
            reason: null,
            requestId: null,
            createdAt: d('2026-11-19T08:00:00Z'),
          } satisfies StageHistory,
        ],
        proposals: [
          {
            id: 'p1',
            organizationId: 'org',
            opportunityId: 'opp',
            title: 'Proposta',
            items: [],
            amount: new Prisma.Decimal('1500.50'),
            currency: 'BRL',
            validUntil: null,
            status: 'SENT',
            createdByUserId: 'u1',
            number: null,
            details: null,
            sentAt: null,
            createdAt: d('2026-11-20T12:00:00Z'),
            updatedAt: d('2026-11-20T12:00:00Z'),
          } satisfies Proposal,
        ],
      },
      new Map([
        ['u1', 'Ana'],
        ['u2', 'Bia'],
      ]),
    );
    expect(items.map((i) => i.kind)).toEqual(['NOTE', 'PROPOSAL', 'ACTIVITY', 'STAGE_CHANGE']);
    expect(items[0]).toMatchObject({ description: 'Prefere tarde', author_name: 'Bia' });
    expect(items[1]).toMatchObject({ amount: 1500.5, status: 'SENT', author_name: 'Ana' });
    // mudança feita pelo sistema: sem autor (nunca inventa nome)
    expect(items[3]).toMatchObject({ from: 'CONTACTED', to: 'REPLIED', author_name: null });
  });

  it('respeita o limite', () => {
    const many = Array.from({ length: 5 }, (_, i) => activity({ id: `a${i}` }));
    expect(buildTimeline({ activities: many, notes: [], history: [], proposals: [] }, new Map(), 3)).toHaveLength(3);
  });

  it('próxima ação = tarefa aberta com data mais próxima; concluída ou sem data não conta', () => {
    const next = pickNextAction([
      activity({ id: 'late', type: 'TASK', dueAt: d('2026-11-25T10:00:00Z'), description: 'Enviar proposta' }),
      activity({ id: 'soon', type: 'TASK', dueAt: d('2026-11-22T10:00:00Z'), description: 'Ligar' }),
      activity({ id: 'done', type: 'TASK', dueAt: d('2026-11-21T10:00:00Z'), completedAt: d('2026-11-21T11:00:00Z') }),
      activity({ id: 'nodate', type: 'TASK' }),
      activity({ id: 'call', type: 'CALL', dueAt: d('2026-11-21T00:00:00Z') }),
    ]);
    expect(next).toEqual({
      activity_id: 'soon',
      opportunity_id: 'opp',
      description: 'Ligar',
      due_at: '2026-11-22T10:00:00.000Z',
    });
    expect(pickNextAction([])).toBeNull();
  });

  it('último contato = mensagem mais recente, entrada ou saída, em qualquer conversa', () => {
    expect(
      lastContact([
        { lastInboundAt: d('2026-11-20T10:00:00Z'), lastOutboundAt: null },
        { lastInboundAt: null, lastOutboundAt: d('2026-11-21T10:00:00Z') },
      ]),
    ).toBe('2026-11-21T10:00:00.000Z');
    expect(lastContact([{ lastInboundAt: null, lastOutboundAt: null }])).toBeNull();
  });
});

describe('GET /v1/leads/{id}/timeline: truncated', () => {
  const run = async (notes: number) => {
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `n${i}`,
        opportunityId: null,
        authorUserId: null,
        body: `nota ${i}`,
        createdAt: new Date(Date.UTC(2026, 10, 1, 0, i)),
      }));
    const db = {
      lead: { findFirst: vi.fn().mockResolvedValue({ id: 'l1' }) },
      opportunity: { findMany: vi.fn().mockResolvedValue([]) },
      activity: { findMany: vi.fn().mockResolvedValue([]) },
      // Respeita o take pedido, como o Prisma.
      note: { findMany: vi.fn(({ take }: { take: number }) => Promise.resolve(many(Math.min(notes, take)))) },
      stageHistory: { findMany: vi.fn().mockResolvedValue([]) },
      proposal: { findMany: vi.fn().mockResolvedValue([]) },
      conversation: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const svc = new CrmService(db as never, {} as never, {} as never);
    return svc.timeline({ organizationId: 'org', userId: 'u1' } as never, 'l1');
  };

  it('50 itens cabem: sem aviso; 51 ou mais: mostra 50 e avisa', async () => {
    expect(await run(50)).toMatchObject({ truncated: false });
    const cut = await run(60);
    expect(cut.items).toHaveLength(50);
    expect(cut.truncated).toBe(true);
  });
});
