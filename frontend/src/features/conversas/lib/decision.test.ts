import { describe, expect, it } from 'vitest';
import type { AIClassification, SuggestedReply } from '@/lib/api/contracts';
import { decideAgentAction, type DecisionInput } from './decision';

const classification: AIClassification = {
  schema_version: '1',
  run_id: '40000000-0000-4000-8000-000000000099',
  model: 'modelo-local-ficticio',
  intent: 'INTEREST',
  intent_confidence: 0.9,
  objections: [],
  signals: { requests_human: false, opt_out: false, purchase_intent: false },
  language: 'pt-BR',
};

const suggestion: SuggestedReply = {
  schema_version: '1',
  run_id: '40000000-0000-4000-8000-000000000098',
  text: 'Posso explicar como funciona.',
  recommended_action: 'RESPOND',
  confidence: 0.85,
  citations: [],
  guardrail_flags: [],
  requires_human_review: false,
};

const base: DecisionInput = { state: 'AI_ACTIVE', suppressed: false, classification, suggestion };
const signals = (s: Partial<AIClassification['signals']>) => ({
  ...classification,
  signals: { ...classification.signals, ...s },
});

describe('decideAgentAction (README, motor de decisão)', () => {
  it('1. contato suprimido ou opt-out → STOP, mesmo fora de AI_ACTIVE', () => {
    expect(decideAgentAction({ ...base, suppressed: true })).toBe('STOP');
    expect(
      decideAgentAction({
        ...base,
        state: 'HUMAN_ACTIVE',
        classification: signals({ opt_out: true }),
      }),
    ).toBe('STOP');
  });

  it('2. conversa fora de AI_ACTIVE → WAIT, mesmo com pedido de humano', () => {
    for (const state of ['HUMAN_PENDING', 'HUMAN_ACTIVE', 'AUTOMATION_PAUSED', 'CLOSED'] as const) {
      expect(
        decideAgentAction({ ...base, state, classification: signals({ requests_human: true }) }),
      ).toBe('WAIT');
    }
  });

  it('3. pediu humano ou intenção de compra → HANDOFF', () => {
    expect(decideAgentAction({ ...base, classification: signals({ requests_human: true }) })).toBe(
      'HANDOFF',
    );
    expect(decideAgentAction({ ...base, classification: signals({ purchase_intent: true }) })).toBe(
      'HANDOFF',
    );
  });

  it('4. IA indisponível, sem resposta ou confiança abaixo do limiar → HANDOFF', () => {
    expect(decideAgentAction({ ...base, aiAvailable: false })).toBe('HANDOFF');
    expect(decideAgentAction({ ...base, suggestion: null })).toBe('HANDOFF');
    expect(decideAgentAction({ ...base, suggestion: { ...suggestion, confidence: 0.3 } })).toBe(
      'HANDOFF',
    );
    expect(
      decideAgentAction({ ...base, classification: { ...classification, intent_confidence: 0.4 } }),
    ).toBe('HANDOFF');
    expect(decideAgentAction({ ...base, threshold: 0.95 })).toBe('HANDOFF');
  });

  it('5. guardrail ou revisão humana obrigatória → WAIT, mesmo com resposta automática ligada', () => {
    const flagged = { ...suggestion, guardrail_flags: ['PRICE_NOT_IN_CATALOG' as const] };
    expect(decideAgentAction({ ...base, suggestion: flagged, autoReplyEnabled: true })).toBe(
      'WAIT',
    );
    const review = { ...suggestion, requires_human_review: true };
    expect(decideAgentAction({ ...base, suggestion: review, autoReplyEnabled: true })).toBe('WAIT');
  });

  it('7. caso contrário: WAIT com rascunho por padrão; RESPOND só com resposta automática habilitada', () => {
    expect(decideAgentAction(base)).toBe('WAIT');
    expect(decideAgentAction({ ...base, autoReplyEnabled: true })).toBe('RESPOND');
  });
});
