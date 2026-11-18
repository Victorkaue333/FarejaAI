import { describe, expect, it } from 'vitest';
import { mockSimulationCases } from '../mocks/agente';
import { decideAction } from './decide-action';

const [optOut, human, price, interest] = mockSimulationCases;

describe('decideAction (espelho do motor do backend)', () => {
  it('opt-out sempre para o contato', () => {
    expect(decideAction(optOut!.classification, optOut!.suggestion)).toBe('STOP');
  });

  it('pedido de humano transfere', () => {
    expect(decideAction(human!.classification, human!.suggestion)).toBe('HANDOFF');
  });

  it('guardrail segura a resposta para revisão', () => {
    expect(decideAction(price!.classification, price!.suggestion)).toBe('WAIT');
  });

  it('responde só com resposta automática habilitada', () => {
    expect(decideAction(interest!.classification, interest!.suggestion)).toBe('WAIT');
    expect(
      decideAction(interest!.classification, interest!.suggestion, { autoReplyEnabled: true }),
    ).toBe('RESPOND');
  });

  it('nunca promove a recomendação da IA', () => {
    const suggestion = { ...interest!.suggestion, recommended_action: 'HANDOFF' as const };
    expect(decideAction(interest!.classification, suggestion, { autoReplyEnabled: true })).toBe(
      'HANDOFF',
    );
  });
});
