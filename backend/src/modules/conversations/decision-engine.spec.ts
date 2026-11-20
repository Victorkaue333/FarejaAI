import { describe, expect, it } from 'vitest';

import type { AIClassification, SuggestedReply } from '../ai-gateway/ai-schemas';
import { decide, type DecisionInput } from './decision-engine';

// T-MSG-004: regras 1–7 do motor (docs/contracts/README.md), uma a uma, mais "nunca promover".
const cls = (over: Partial<AIClassification> = {}): AIClassification => ({
  schema_version: '1',
  run_id: '00000000-0000-4000-8000-000000000001',
  model: 'fake',
  intent: 'QUESTION_SERVICE',
  intent_confidence: 0.9,
  objections: [],
  signals: { requests_human: false, opt_out: false, purchase_intent: false },
  language: 'pt-BR',
  ...over,
});
const sug = (over: Partial<SuggestedReply> = {}): SuggestedReply => ({
  schema_version: '1',
  run_id: '00000000-0000-4000-8000-000000000002',
  text: 'Olá! Posso explicar como funciona.',
  recommended_action: 'RESPOND',
  confidence: 0.9,
  citations: [],
  guardrail_flags: [],
  requires_human_review: false,
  ...over,
});
const base = (over: Partial<DecisionInput> = {}): DecisionInput => ({
  suppressed: false,
  conversationState: 'AI_ACTIVE',
  classification: cls(),
  suggestion: sug(),
  aiFailed: false,
  confidenceThreshold: 0.7,
  channelPolicy: { allowed: true },
  autoReplyEnabled: true,
  ...over,
});
const signals = (s: Partial<AIClassification['signals']>) =>
  cls({ signals: { requests_human: false, opt_out: false, purchase_intent: false, ...s } });

describe('motor de decisão AgentAction', () => {
  it('regra 1: contato suprimido → STOP (mesmo com tudo o mais favorável)', () => {
    expect(decide(base({ suppressed: true }))).toMatchObject({ action: 'STOP', rule: 1 });
  });
  it('regra 1: signals.opt_out → STOP com transição OPTED_OUT, antes do estado da conversa', () => {
    expect(
      decide(
        base({ classification: signals({ opt_out: true, requests_human: true }), conversationState: 'HUMAN_ACTIVE' }),
      ),
    ).toMatchObject({
      action: 'STOP',
      rule: 1,
      optOut: true,
    });
  });
  it.each(['AUTOMATION_PAUSED', 'HUMAN_PENDING', 'HUMAN_ACTIVE', 'CLOSED'] as const)(
    'regra 2: conversa em %s → WAIT',
    (state) => {
      expect(
        decide(base({ conversationState: state, classification: signals({ requests_human: true }) })),
      ).toMatchObject({ action: 'WAIT', rule: 2 });
    },
  );
  it('regra 3: requests_human → HANDOFF REQUESTED_BY_CONTACT', () => {
    expect(decide(base({ classification: signals({ requests_human: true }) }))).toMatchObject({
      action: 'HANDOFF',
      rule: 3,
      handoffReason: 'REQUESTED_BY_CONTACT',
    });
  });
  it('regra 3: purchase_intent → HANDOFF PURCHASE_INTENT (sem depender do rascunho)', () => {
    expect(decide(base({ classification: signals({ purchase_intent: true }), suggestion: null }))).toMatchObject({
      action: 'HANDOFF',
      rule: 3,
      handoffReason: 'PURCHASE_INTENT',
    });
  });
  it('regra 4: IA indisponível/inválida → HANDOFF AI_UNAVAILABLE', () => {
    expect(decide(base({ classification: null, suggestion: null, aiFailed: true }))).toMatchObject({
      action: 'HANDOFF',
      rule: 4,
      handoffReason: 'AI_UNAVAILABLE',
    });
    expect(decide(base({ suggestion: null, aiFailed: true }))).toMatchObject({
      action: 'HANDOFF',
      rule: 4,
      handoffReason: 'AI_UNAVAILABLE',
    });
  });
  it('regra 4: confiança abaixo do limiar (classificação ou rascunho) → HANDOFF LOW_CONFIDENCE', () => {
    expect(decide(base({ classification: cls({ intent_confidence: 0.5 }) }))).toMatchObject({
      action: 'HANDOFF',
      rule: 4,
      handoffReason: 'LOW_CONFIDENCE',
    });
    expect(decide(base({ suggestion: sug({ confidence: 0.69 }) }))).toMatchObject({
      action: 'HANDOFF',
      handoffReason: 'LOW_CONFIDENCE',
    });
    expect(decide(base({ suggestion: sug({ confidence: 0.7 }) })).rule).not.toBe(4);
  });
  it('regra 5: guardrail_flags ou requires_human_review → WAIT com rascunho', () => {
    expect(decide(base({ suggestion: sug({ guardrail_flags: ['PRICE_NOT_IN_CATALOG'] }) }))).toMatchObject({
      action: 'WAIT',
      rule: 5,
      draft: true,
    });
    expect(decide(base({ suggestion: sug({ requires_human_review: true }) }))).toMatchObject({
      action: 'WAIT',
      rule: 5,
    });
  });
  it('regra 6: política de canal não atendida → WAIT', () => {
    const blocked = { allowed: false as const, code: 'CONTACT_PERMISSION_MISSING' as const, detail: 'x' };
    expect(decide(base({ channelPolicy: blocked }))).toMatchObject({ action: 'WAIT', rule: 6 });
  });
  it('regra 7: RESPOND só com resposta automática habilitada; senão WAIT com rascunho', () => {
    expect(decide(base())).toMatchObject({ action: 'RESPOND', rule: 7 });
    expect(decide(base({ autoReplyEnabled: false }))).toMatchObject({ action: 'WAIT', rule: 7, draft: true });
  });
  it('nunca promove: IA recomendou WAIT/HANDOFF → backend não devolve RESPOND', () => {
    expect(decide(base({ suggestion: sug({ recommended_action: 'WAIT' }) }))).toMatchObject({
      action: 'WAIT',
      rule: 7,
    });
    expect(decide(base({ classification: cls({ recommended_action: 'HANDOFF' }) })).action).not.toBe('RESPOND');
  });
  it('regra 1: opt-out determinístico → STOP mesmo com a IA fora (B6) e fora de AI_ACTIVE', () => {
    expect(decide(base({ optOut: 'OPT_OUT', classification: null, suggestion: null, aiFailed: true }))).toMatchObject({
      action: 'STOP',
      rule: 1,
      optOut: true,
    });
    expect(decide(base({ optOut: 'OPT_OUT', conversationState: 'HUMAN_ACTIVE' })).rule).toBe(1);
  });
  it('possível opt-out → HANDOFF POLICY_BLOCK (depois da regra 2, antes da IA)', () => {
    expect(decide(base({ optOut: 'POSSIBLE_OPT_OUT', classification: null, aiFailed: true }))).toMatchObject({
      action: 'HANDOFF',
      rule: 3,
      handoffReason: 'POLICY_BLOCK',
    });
    expect(decide(base({ optOut: 'POSSIBLE_OPT_OUT', conversationState: 'HUMAN_PENDING' }))).toMatchObject({
      action: 'WAIT',
      rule: 2,
    });
    expect(decide(base({ optOut: 'NONE' }))).toMatchObject({ action: 'RESPOND', rule: 7 });
  });
  it('regra 5: validador comercial REQUIRE_HUMAN → WAIT com rascunho, mesmo sem guardrail_flags do engine', () => {
    const commercial = {
      allowed: false,
      action: 'REQUIRE_HUMAN' as const,
      violations: [{ code: 'DISCOUNT_OR_PROMO' as const, evidence: '90%', detail: 'x' }],
    };
    expect(decide(base({ commercial }))).toMatchObject({
      action: 'WAIT',
      rule: 5,
      draft: true,
      reason: 'guardrail comercial: DISCOUNT_OR_PROMO',
    });
    expect(decide(base({ commercial: { allowed: true, action: 'ALLOW', violations: [] } })).action).toBe('RESPOND');
  });
  it('primeira regra verdadeira decide (ordem)', () => {
    // suprimido + IA fora + pausa: regra 1 vence.
    expect(
      decide(base({ suppressed: true, conversationState: 'AUTOMATION_PAUSED', aiFailed: true, classification: null }))
        .rule,
    ).toBe(1);
    // pausa + IA fora: regra 2 (nada é avaliado/enviado).
    expect(decide(base({ conversationState: 'AUTOMATION_PAUSED', aiFailed: true, classification: null })).rule).toBe(2);
  });
});

describe('pós-venda (B3): cliente WON ou número de mais de um lead', () => {
  it.each(['POST_SALE', 'AMBIGUOUS_CONTACT'] as const)(
    '%s → HANDOFF com motivo próprio (regra 3), nunca rascunho',
    (h) => {
      // Mesmo com IA saudável e tudo favorável a RESPOND.
      const d = decide(base({ humanOnly: h }));
      expect(d).toMatchObject({ action: 'HANDOFF', rule: 3, handoffReason: h, signal: h });
      expect(d.draft).toBeUndefined();
      // Antes da regra 4: IA fora não vira AI_UNAVAILABLE nem pede rascunho.
      expect(decide(base({ humanOnly: h, classification: null, suggestion: null, aiFailed: true }))).toMatchObject({
        rule: 3,
        handoffReason: h,
      });
    },
  );
  it('opt-out vence o pós-venda; conversa fora de AI_ACTIVE continua regra 2', () => {
    expect(decide(base({ humanOnly: 'POST_SALE', optOut: 'OPT_OUT' }))).toMatchObject({ action: 'STOP', rule: 1 });
    expect(decide(base({ humanOnly: 'POST_SALE', classification: signals({ opt_out: true }) })).action).toBe('STOP');
    expect(decide(base({ humanOnly: 'POST_SALE', suppressed: true })).rule).toBe(1);
    expect(decide(base({ humanOnly: 'POST_SALE', conversationState: 'HUMAN_ACTIVE' }))).toMatchObject({
      action: 'WAIT',
      rule: 2,
    });
  });
});

describe('guarda de honestidade: "é robô?"', () => {
  it('pergunta se é automático nunca vira RESPOND, mesmo com tudo liberado', () => {
    expect(decide(base({ asksIfAutomated: true }))).toMatchObject({ action: 'WAIT', rule: 5, draft: true });
  });
  it('opt-out e pedido de humano continuam vencendo', () => {
    expect(decide(base({ asksIfAutomated: true, optOut: 'OPT_OUT' })).action).toBe('STOP');
    expect(decide(base({ asksIfAutomated: true, classification: signals({ requests_human: true }) })).action).toBe(
      'HANDOFF',
    );
  });
});
