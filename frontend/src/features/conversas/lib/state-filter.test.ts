import { describe, expect, it } from 'vitest';
import { matchesStateFilter, parseStateFilter } from './state-filter';

describe('parseStateFilter', () => {
  it('aceita open e ConversationState sem diferenciar caixa', () => {
    expect(parseStateFilter('open')).toBe('open');
    expect(parseStateFilter('OPEN')).toBe('open');
    expect(parseStateFilter('human_pending')).toBe('HUMAN_PENDING');
    expect(parseStateFilter('CLOSED')).toBe('CLOSED');
  });

  it('valor ausente ou desconhecido vira todas', () => {
    expect(parseStateFilter(null)).toBe('all');
    expect(parseStateFilter('')).toBe('all');
    expect(parseStateFilter('ARCHIVED')).toBe('all');
  });
});

describe('matchesStateFilter', () => {
  it('open inclui os quatro estados ativos e exclui CLOSED', () => {
    for (const s of ['AI_ACTIVE', 'AUTOMATION_PAUSED', 'HUMAN_PENDING', 'HUMAN_ACTIVE'] as const)
      expect(matchesStateFilter(s, 'open')).toBe(true);
    expect(matchesStateFilter('CLOSED', 'open')).toBe(false);
  });

  it('estado específico casa só com ele; all casa com tudo', () => {
    expect(matchesStateFilter('CLOSED', 'CLOSED')).toBe(true);
    expect(matchesStateFilter('AI_ACTIVE', 'CLOSED')).toBe(false);
    expect(matchesStateFilter('CLOSED', 'all')).toBe(true);
  });
});
