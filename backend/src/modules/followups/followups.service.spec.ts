import { describe, expect, it, vi } from 'vitest';

vi.mock('../compliance/suppression', () => ({ isSuppressed: vi.fn().mockResolvedValue(false) }));

import { FollowupsService } from './followups.module';

interface Msg {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  authorKind: 'CONTACT' | 'SYSTEM' | 'HUMAN' | 'AGENT';
  status: string;
}

/** db falso: message.count aplica os filtros que o serviço usa (direção, autor, status, id). */
function setup(messages: Msg[]) {
  const updates: unknown[] = [];
  const db = {
    campaignFollowup: {
      findMany: vi
        .fn()
        .mockResolvedValue([
          { id: 'f1', organizationId: 'o1', campaignId: 'c1', campaignLeadId: 'cl1', leadId: 'l1', status: 'DRAFTED' },
        ]),
    },
    campaignLead: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        sentAt: new Date('2026-11-18T12:00:00Z'),
        messageId: 'm-first',
        campaign: { status: 'RUNNING' },
      }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    lead: { findFirstOrThrow: vi.fn().mockResolvedValue({ id: 'l1', companyId: 'co1', status: 'CONTACTED' }) },
    conversation: { findFirst: vi.fn().mockResolvedValue({ state: 'AI_ACTIVE' }) },
    message: {
      count: vi.fn(({ where: w }: { where: Record<string, unknown> }) => {
        const notIn = (w.status as { notIn?: string[] } | undefined)?.notIn ?? [];
        const notId = (w.id as { not?: string } | undefined)?.not;
        return Promise.resolve(
          messages.filter(
            (m) =>
              m.direction === w.direction &&
              (w.authorKind === undefined || m.authorKind === w.authorKind) &&
              !notIn.includes(m.status) &&
              m.id !== notId,
          ).length,
        );
      }),
    },
    $transaction: vi.fn((fn: (tx: unknown) => unknown) =>
      fn({ campaignFollowup: { updateMany: vi.fn((a: unknown) => (updates.push(a), { count: 1 })) } }),
    ),
  };
  const svc = new FollowupsService(db as never, {} as never, {} as never, {} as never, { record: vi.fn() } as never);
  return { svc, updates };
}
const first: Msg = { id: 'm-first', direction: 'OUTBOUND', authorKind: 'HUMAN', status: 'SENT' };

describe('FollowupsService: cancelamento por resposta', () => {
  it('reação ou "apagou uma mensagem" (INBOUND SYSTEM) não conta como resposta', async () => {
    const { svc, updates } = setup([
      first,
      { id: 'r1', direction: 'INBOUND', authorKind: 'SYSTEM', status: 'RECEIVED' },
    ]);
    await svc.maintain(new Date('2026-11-21T12:00:00Z'));
    expect(updates).toEqual([]);
  });

  it('mensagem do contato cancela o follow-up (REPLIED)', async () => {
    const { svc, updates } = setup([
      first,
      { id: 'r2', direction: 'INBOUND', authorKind: 'CONTACT', status: 'RECEIVED' },
    ]);
    await svc.maintain(new Date('2026-11-21T12:00:00Z'));
    expect(updates).toEqual([
      expect.objectContaining({ data: { status: 'CANCELLED', cancelReason: 'REPLIED', failureCode: null } }),
    ]);
  });

  it('outra saída depois da 1ª (não falha) cancela; a 1ª e as falhas não contam', async () => {
    const failed: Msg = { id: 'o1', direction: 'OUTBOUND', authorKind: 'HUMAN', status: 'FAILED' };
    expect((await run([first, failed])).updates).toEqual([]);
    const again: Msg = { id: 'o2', direction: 'OUTBOUND', authorKind: 'HUMAN', status: 'SENT' };
    expect((await run([first, again])).updates).toEqual([
      expect.objectContaining({ data: expect.objectContaining({ cancelReason: 'ALREADY_FOLLOWED_UP' }) }),
    ]);
  });
});

async function run(messages: Msg[]) {
  const s = setup(messages);
  await s.svc.maintain(new Date('2026-11-21T12:00:00Z'));
  return s;
}
