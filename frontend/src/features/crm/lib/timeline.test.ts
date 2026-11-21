import { describe, expect, it } from 'vitest';
import { localInputToIso, timelineWire, toLeadTimeline } from './timeline';

const item = (o: Record<string, unknown>) => ({ id: 'x', at: '2026-11-20T10:00:00.000Z', ...o });

describe('histórico do lead (GET /v1/leads/{id}/timeline)', () => {
  it('traduz cada tipo em frase, sem inventar autor', () => {
    const t = toLeadTimeline(
      timelineWire.parse({
        last_contact_at: '2026-11-21T09:00:00.000Z',
        next_action: {
          activity_id: 'a',
          opportunity_id: 'o',
          description: null,
          due_at: '2026-11-22T10:00:00.000Z',
        },
        items: [
          item({ id: 'n', kind: 'NOTE', description: 'Prefere tarde', author_name: 'Ana' }),
          item({
            id: 's',
            kind: 'STAGE_CHANGE',
            history_kind: 'LEAD_STATUS',
            from: 'CONTACTED',
            to: 'REPLIED',
          }),
          item({
            id: 'o',
            kind: 'STAGE_CHANGE',
            history_kind: 'OPPORTUNITY_STAGE',
            to: 'INTERESTED',
          }),
          item({ id: 'p', kind: 'PROPOSAL', description: 'Site', amount: 1500, status: 'SENT' }),
          item({ id: 'c', kind: 'ACTIVITY', activity_type: 'CALL', description: 'Atendeu' }),
          item({
            id: 't',
            kind: 'ACTIVITY',
            activity_type: 'TASK',
            description: 'Ligar',
            due_at: '2026-11-22T10:00:00.000Z',
            completed_at: '2026-11-22T11:00:00.000Z',
          }),
        ],
      }),
    );
    expect(t.next_action).toMatchObject({ activity_id: 'a', label: 'Próxima ação' });
    expect(t.last_contact_at).toBe('2026-11-21T09:00:00.000Z');
    const [note, lead, opp, proposal, call, task] = t.items;
    expect(note).toMatchObject({ kind: 'NOTE', summary: 'Prefere tarde', author_name: 'Ana' });
    expect(lead).toMatchObject({ kind: 'STAGE_CHANGE', author_name: 'Sistema' });
    expect(lead!.summary).toMatch(/^Lead: .+ → .+$/);
    expect(opp!.summary).toMatch(/^Oportunidade aberta/);
    expect(proposal!.summary).toMatch(/^Site: R\$\s?1\.500 \(enviada\)$/);
    expect(call).toMatchObject({ kind: 'CALL', summary: 'Ligação: Atendeu' });
    expect(task!.kind).toBe('TASK');
    expect(task!.summary).toMatch(/^Próxima ação: Ligar · para .+ \(concluída\)$/);
    expect(t.truncated).toBe(false);
  });

  it('truncated do backend passa para a tela', () => {
    const w = { last_contact_at: null, next_action: null, items: [], truncated: true };
    expect(toLeadTimeline(timelineWire.parse(w)).truncated).toBe(true);
  });

  it('data do formulário vira ISO com fuso; vazio/inválido → null', () => {
    expect(localInputToIso('2026-12-01T10:30')).toMatch(/^2026-12-01T\d{2}:30:00\.000Z$/);
    expect(localInputToIso('não é data')).toBeNull();
  });
});
