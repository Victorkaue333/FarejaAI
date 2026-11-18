import type { ConversationState } from '@fareja/database';
import { describe, expect, it } from 'vitest';

import { allowsAutomaticSend, canTransitionConversation, HANDOFF_FROM } from './conversation-state.fsm';

const STATES: ConversationState[] = ['AI_ACTIVE', 'AUTOMATION_PAUSED', 'HUMAN_PENDING', 'HUMAN_ACTIVE', 'CLOSED'];
// Tabela de docs/contracts/README.md#conversationstate.
const VALID = new Set([
  'AI_ACTIVE>HUMAN_PENDING',
  'AUTOMATION_PAUSED>HUMAN_PENDING',
  'HUMAN_PENDING>HUMAN_ACTIVE',
  'HUMAN_ACTIVE>AI_ACTIVE',
  'AI_ACTIVE>AUTOMATION_PAUSED',
  'AUTOMATION_PAUSED>AI_ACTIVE',
  'AI_ACTIVE>CLOSED',
  'AUTOMATION_PAUSED>CLOSED',
  'HUMAN_PENDING>CLOSED',
  'HUMAN_ACTIVE>CLOSED',
]);

describe('ConversationState', () => {
  const pairs = STATES.flatMap((f) => STATES.map((t) => [f, t] as const));
  it.each(pairs)('%s → %s', (from, to) => {
    expect(canTransitionConversation(from, to)).toBe(VALID.has(`${from}>${to}`));
  });
  it('handoff só a partir de AI_ACTIVE ou AUTOMATION_PAUSED', () => {
    expect([...HANDOFF_FROM].sort()).toEqual(['AI_ACTIVE', 'AUTOMATION_PAUSED']);
  });
  it('só AI_ACTIVE permite envio automático', () => {
    expect(STATES.filter(allowsAutomaticSend)).toEqual(['AI_ACTIVE']);
  });
});
