import { describe, expect, it } from 'vitest';
import { allowedUserTargets, checkUserTransition } from './lead-fsm';

describe('lead FSM (contrato LeadStatus)', () => {
  it('permite o caminho feliz do funil', () => {
    expect(checkUserTransition('NEW', 'RESEARCHED').ok).toBe(true);
    expect(checkUserTransition('INTERESTED', 'PROPOSAL').ok).toBe(true);
    expect(checkUserTransition('PROPOSAL', 'WON').ok).toBe(true);
  });
  it('recusa pular etapas e transições do sistema', () => {
    expect(checkUserTransition('NEW', 'WON')).toMatchObject({
      ok: false,
      code: 'LEAD_TRANSITION_INVALID',
    });
    expect(checkUserTransition('CONTACT_ALLOWED', 'CONTACTED')).toMatchObject({
      ok: false,
      code: 'LEAD_TRANSITION_SYSTEM_ONLY',
    });
  });
  it('exige motivo para perdido e trata OPTED_OUT como terminal', () => {
    expect(checkUserTransition('QUALIFIED', 'LOST')).toMatchObject({ code: 'REASON_REQUIRED' });
    expect(checkUserTransition('QUALIFIED', 'LOST', 'sem orçamento').ok).toBe(true);
    expect(checkUserTransition('OPTED_OUT', 'NEW').ok).toBe(false);
    expect(allowedUserTargets('WON')).toEqual([]);
  });
});
