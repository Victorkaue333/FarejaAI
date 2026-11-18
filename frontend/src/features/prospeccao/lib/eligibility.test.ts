import { describe, expect, it } from 'vitest';
import { mockCandidates } from '../mocks/prospecting';
import { candidateView, canContact } from './eligibility';
import { isScoreProvisional, isSimulatedPlace, nicheLabel } from './display';
import { initials } from '@/lib/format';

describe('rótulos de exibição', () => {
  it('iniciais ignoram o sufixo "(fictícia)"', () => {
    expect(initials('Barbearia Exemplo 3 (fictícia)')).toBe('B3');
    expect(initials('Owner Dev (fictício)')).toBe('OD');
    expect(initials('?')).toBe('?');
  });
  it('nicho ignora tipos genéricos da Places', () => {
    expect(nicheLabel({ types: ['point_of_interest'] })).toBe('Sem categoria');
    expect(nicheLabel({ types: ['establishment', 'bakery'] })).toBe('Padaria');
  });
  it('score provisório e origem simulada', () => {
    expect(isScoreProvisional({ details: null })).toBe(true);
    expect(isScoreProvisional({ details: {}, score_is_provisional: true })).toBe(true);
    expect(isScoreProvisional({ details: {}, score_is_provisional: false })).toBe(false);
    expect(isSimulatedPlace({ place_id: 'sim_gen_1' })).toBe(true);
    expect(isSimulatedPlace({ place_id: 'ChIJ123' })).toBe(false);
  });
});

const byStatus = (s: string) => mockCandidates.find((c) => c.prospecting_status === s)!;

describe('canContact (FR-LEAD-005)', () => {
  it('só empresa nova e sem dúvida de identidade pode ser contatada', () => {
    const fresh = mockCandidates.find((c) => candidateView(c) === 'new')!;
    expect(canContact(fresh)).toEqual({ allowed: true });
  });

  it.each(['LEAD_SAVED', 'CONTACTED', 'IN_NEGOTIATION', 'PROPOSAL_REJECTED', 'CLIENT'])(
    'empresa %s nunca reabre contato',
    (status) => {
      expect(canContact(byStatus(status))).toMatchObject({
        allowed: false,
        reason: 'ALREADY_PROSPECTED',
      });
    },
  );

  it('DO_NOT_CONTACT bloqueia com motivo próprio', () => {
    expect(canContact(byStatus('DO_NOT_CONTACT'))).toMatchObject({
      allowed: false,
      reason: 'DO_NOT_CONTACT',
    });
  });

  it('identidade incerta (LOW) vai para revisão e não pode ser contatada', () => {
    const uncertain = mockCandidates.find((c) => c.match.confidence === 'LOW')!;
    expect(candidateView(uncertain)).toBe('uncertain');
    expect(canContact(uncertain)).toMatchObject({ allowed: false, reason: 'NEEDS_REVIEW' });
  });
});
