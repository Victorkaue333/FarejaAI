import { describe, expect, it } from 'vitest';

import { type ContactFacts, evaluateContactPolicy } from './contact-policy';
import { normalizeContact } from './suppression';

const ok: ContactFacts = {
  kind: 'AUTOMATIC',
  channel: 'WHATSAPP',
  leadStatus: 'CONTACTED',
  suppressed: false,
  hasValidPermission: true,
  conversationState: 'AI_ACTIVE',
};

describe('política de contato (SDD §10.4)', () => {
  it('libera envio automático com permissão, lead contatável e AI_ACTIVE', () => {
    expect(evaluateContactPolicy(ok)).toEqual({ allowed: true });
  });
  it('supressão bloqueia qualquer envio, inclusive humano simulado (T-COMP-002)', () => {
    for (const kind of ['AUTOMATIC', 'HUMAN'] as const) {
      expect(evaluateContactPolicy({ ...ok, kind, channel: 'SIMULATED', suppressed: true })).toMatchObject({
        allowed: false,
        code: 'CONTACT_SUPPRESSED',
      });
    }
  });
  it('lead OPTED_OUT bloqueia mesmo sem supressão registrada', () => {
    expect(
      evaluateContactPolicy({ ...ok, kind: 'HUMAN', channel: 'SIMULATED', leadStatus: 'OPTED_OUT' }),
    ).toMatchObject({ code: 'LEAD_OPTED_OUT' });
  });
  it('sem permissão: bloqueia automático e humano em canal real; humano simulado passa', () => {
    expect(evaluateContactPolicy({ ...ok, hasValidPermission: false })).toMatchObject({
      code: 'CONTACT_PERMISSION_MISSING',
    });
    expect(evaluateContactPolicy({ ...ok, kind: 'HUMAN', hasValidPermission: false })).toMatchObject({
      code: 'CONTACT_PERMISSION_MISSING',
    });
    expect(evaluateContactPolicy({ ...ok, kind: 'HUMAN', channel: 'SIMULATED', hasValidPermission: false })).toEqual({
      allowed: true,
    });
  });
  it('automático exige lead a partir de CONTACT_ALLOWED', () => {
    for (const leadStatus of ['NEW', 'RESEARCHED', 'QUALIFIED', 'WON', 'LOST'] as const) {
      expect(evaluateContactPolicy({ ...ok, leadStatus })).toMatchObject({ code: 'LEAD_NOT_CONTACTABLE' });
    }
    expect(evaluateContactPolicy({ ...ok, kind: 'HUMAN', leadStatus: 'QUALIFIED' })).toEqual({ allowed: true });
  });
  it('automático só em AI_ACTIVE; humano em qualquer estado menos CLOSED (FR-MSG-003)', () => {
    for (const s of ['HUMAN_PENDING', 'HUMAN_ACTIVE', 'AUTOMATION_PAUSED', 'CLOSED'] as const) {
      expect(evaluateContactPolicy({ ...ok, conversationState: s })).toMatchObject({
        code: 'CONVERSATION_STATE_BLOCKS_SEND',
      });
    }
    for (const s of ['HUMAN_PENDING', 'HUMAN_ACTIVE', 'AUTOMATION_PAUSED', 'AI_ACTIVE'] as const) {
      expect(evaluateContactPolicy({ ...ok, kind: 'HUMAN', conversationState: s })).toEqual({ allowed: true });
    }
    expect(evaluateContactPolicy({ ...ok, kind: 'HUMAN', conversationState: 'CLOSED' })).toMatchObject({
      code: 'CONVERSATION_STATE_BLOCKS_SEND',
    });
  });
  it('normaliza contato para comparação', () => {
    expect(normalizeContact('WHATSAPP', '+55 (11) 98765-4321')).toBe('+5511987654321');
    expect(normalizeContact('EMAIL', ' Ana@Exemplo.TEST ')).toBe('ana@exemplo.test');
  });
});
