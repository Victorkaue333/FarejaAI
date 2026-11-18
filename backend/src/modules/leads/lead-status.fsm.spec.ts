import type { LeadStatus } from '@fareja/database';
import { describe, expect, it } from 'vitest';

import { LEAD_STATUSES } from '../ai-gateway/ai-schemas';
import { checkLeadTransition, prospectingStatusFor, type TransitionActor } from './lead-status.fsm';

// T-LEAD-004: tabela de docs/contracts/README.md#leadstatus, transição a transição.
const SALES: TransitionActor = { kind: 'USER', role: 'sales' };
const ADMIN: TransitionActor = { kind: 'USER', role: 'admin' };
const VIEWER: TransitionActor = { kind: 'USER', role: 'viewer' };
const SYSTEM: TransitionActor = { kind: 'SYSTEM' };
const NON_TERMINAL: LeadStatus[] = [
  'NEW',
  'RESEARCHED',
  'QUALIFIED',
  'CONTACT_ALLOWED',
  'CONTACTED',
  'REPLIED',
  'INTERESTED',
  'PROPOSAL',
];

/** Matriz esperada: from → to → [quem pode, precondição]. Tudo fora dela é 409. */
type Who = 'sales' | 'system' | 'sales|system' | 'admin' | 'any';
const VALID: [LeadStatus, LeadStatus, Who, string?][] = [
  ['NEW', 'RESEARCHED', 'sales|system'],
  ['RESEARCHED', 'QUALIFIED', 'sales', 'SCORE'],
  ['QUALIFIED', 'CONTACT_ALLOWED', 'sales', 'PERMISSION'],
  ['CONTACT_ALLOWED', 'CONTACTED', 'system'],
  ['CONTACTED', 'REPLIED', 'system'],
  ['REPLIED', 'INTERESTED', 'sales'],
  ['INTERESTED', 'PROPOSAL', 'sales', 'PROPOSAL'],
  ['PROPOSAL', 'WON', 'sales'],
  ...NON_TERMINAL.map((s) => [s, 'LOST', 'sales', 'REASON'] as [LeadStatus, LeadStatus, Who, string]),
  ['LOST', 'RESEARCHED', 'admin'],
  ...(LEAD_STATUSES.filter((s) => s !== 'OPTED_OUT') as LeadStatus[]).map(
    (s) => [s, 'OPTED_OUT', 'any'] as [LeadStatus, LeadStatus, Who],
  ),
];

describe('LeadStatus FSM', () => {
  it.each(VALID)('%s → %s é permitida para %s', (from, to, who, pre) => {
    const allowed: TransitionActor[] =
      who === 'system'
        ? [SYSTEM]
        : who === 'sales|system' || who === 'any'
          ? [SALES, ADMIN, SYSTEM]
          : who === 'admin'
            ? [ADMIN]
            : [SALES, ADMIN];
    for (const actor of allowed) expect(checkLeadTransition(from, to, actor)).toEqual({ ok: true, pre });
    if (who === 'system') {
      expect(checkLeadTransition(from, to, SALES)).toMatchObject({ ok: false, code: 'LEAD_TRANSITION_INVALID' });
    }
    if (who === 'sales' || who === 'admin') {
      expect(checkLeadTransition(from, to, SYSTEM)).toMatchObject({ ok: false, code: 'LEAD_TRANSITION_INVALID' });
    }
    if (who === 'admin') expect(checkLeadTransition(from, to, SALES)).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    // viewer nunca dispara transição.
    expect(checkLeadTransition(from, to, VIEWER).ok).toBe(false);
  });

  const validSet = new Set(VALID.map(([f, t]) => `${f}>${t}`));
  const invalid = (LEAD_STATUSES as readonly LeadStatus[]).flatMap((from) =>
    (LEAD_STATUSES as readonly LeadStatus[])
      .filter((to) => !validSet.has(`${from}>${to}`))
      .map((to) => [from, to] as const),
  );

  it.each(invalid)('%s → %s é inválida (409) para qualquer ator', (from, to) => {
    for (const actor of [SALES, ADMIN, { kind: 'USER', role: 'owner' } as TransitionActor, SYSTEM]) {
      expect(checkLeadTransition(from, to, actor)).toMatchObject({ ok: false, code: 'LEAD_TRANSITION_INVALID' });
    }
  });

  it('cobre as 121 combinações', () => {
    expect(validSet.size + invalid.length).toBe(LEAD_STATUSES.length ** 2);
  });

  it('OPTED_OUT é terminal e irreversível', () => {
    for (const to of LEAD_STATUSES) expect(checkLeadTransition('OPTED_OUT', to as LeadStatus, ADMIN).ok).toBe(false);
  });

  it('mapeia situação comercial da empresa (FR-LEAD-005)', () => {
    expect(prospectingStatusFor('OPTED_OUT')).toBe('DO_NOT_CONTACT');
    expect(prospectingStatusFor('WON')).toBe('CLIENT');
    expect(prospectingStatusFor('LOST', 'PROPOSAL_REJECTED')).toBe('PROPOSAL_REJECTED');
    expect(prospectingStatusFor('LOST', 'OTHER')).toBeUndefined();
    expect(prospectingStatusFor('PROPOSAL')).toBe('IN_NEGOTIATION');
    expect(prospectingStatusFor('REPLIED')).toBe('CONTACTED');
  });
});
