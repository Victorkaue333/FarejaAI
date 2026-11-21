import { describe, expect, it } from 'vitest';

import { insightOf, PREVIEW_MAX, previewOf } from './conversation-read';

describe('previewOf', () => {
  it('uma linha só, sem espaços sobrando', () => {
    expect(previewOf('  Oi,\n\ntudo   bem?  ')).toBe('Oi, tudo bem?');
  });

  it('corta textos longos com reticências dentro do limite', () => {
    const p = previewOf('a'.repeat(500));
    expect(p.length).toBe(PREVIEW_MAX);
    expect(p.endsWith('…')).toBe(true);
  });
});

const classification = { intent: 'INTERESTED', confidence: 0.9 };
const suggestion = { text: 'Posso te mandar a proposta?' };
const ok = (output: object) => ({ status: 'SUCCEEDED' as const, output });

describe('insightOf', () => {
  it('sem avaliação gravada = vazio (a tela mostra "sem análise")', () => {
    expect(insightOf({ analyzed: null, classify: null, suggest: null, outdated: false })).toEqual({});
    expect(
      insightOf({ analyzed: { decidedAction: null }, classify: ok(classification), suggest: null, outdated: false }),
    ).toEqual({});
  });

  it('mesma forma do POST /suggestions: classificação, rascunho e decisão gravada', () => {
    expect(
      insightOf({
        analyzed: { decidedAction: 'RESPOND' },
        classify: ok(classification),
        suggest: ok(suggestion),
        outdated: false,
      }),
    ).toEqual({ classification, suggestion, decision: 'RESPOND', ai_available: true });
  });

  it('mensagem nova depois da análise: o rascunho antigo não volta', () => {
    const r = insightOf({
      analyzed: { decidedAction: 'RESPOND' },
      classify: ok(classification),
      suggest: ok(suggestion),
      outdated: true,
    });
    expect(r).toEqual({ classification, decision: 'RESPOND', ai_available: true, outdated: true });
  });

  it('IA fora: decisão de handoff sem classificação, ai_available=false', () => {
    expect(
      insightOf({
        analyzed: { decidedAction: 'HANDOFF' },
        classify: { status: 'FAILED', output: null },
        suggest: null,
        outdated: false,
      }),
    ).toEqual({ decision: 'HANDOFF', ai_available: false });
  });

  it('opt-out sem IA (regra 1): só a decisão', () => {
    expect(insightOf({ analyzed: { decidedAction: 'STOP' }, classify: null, suggest: null, outdated: false })).toEqual({
      decision: 'STOP',
    });
  });
});
