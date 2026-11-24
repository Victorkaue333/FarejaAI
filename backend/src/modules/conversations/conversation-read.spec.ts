import { describe, expect, it } from 'vitest';

import { canHideMessage, insightOf, isArchivedFor, PREVIEW_MAX, previewOf } from './conversation-read';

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

describe('isArchivedFor (arquivada da pessoa)', () => {
  const archivedAt = new Date('2026-11-24T10:00:00Z');
  it('sem marca não está arquivada', () => {
    expect(isArchivedFor({ archivedAt: null, lastInboundAt: null, handoffPending: false })).toBe(false);
  });
  it('arquivada continua arquivada sem novidade', () => {
    const before = new Date('2026-11-24T09:00:00Z');
    expect(isArchivedFor({ archivedAt, lastInboundAt: before, handoffPending: false })).toBe(true);
  });
  it('mensagem recebida depois de arquivar traz a conversa de volta', () => {
    const after = new Date('2026-11-24T11:00:00Z');
    expect(isArchivedFor({ archivedAt, lastInboundAt: after, handoffPending: false })).toBe(false);
  });
  it('handoff pendente nunca fica escondido na pasta', () => {
    expect(isArchivedFor({ archivedAt, lastInboundAt: null, handoffPending: true })).toBe(false);
  });
});

describe('canHideMessage', () => {
  it('envio sem confirmação, rascunho e fila não podem sumir (a revisão destrava a conversa)', () => {
    for (const st of ['OUTCOME_UNKNOWN', 'DRAFT', 'QUEUED']) expect(canHideMessage(st)).toBe(false);
    for (const st of ['RECEIVED', 'SENT', 'DELIVERED', 'FAILED']) expect(canHideMessage(st)).toBe(true);
  });
});
