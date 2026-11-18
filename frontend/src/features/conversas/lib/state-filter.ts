import { CONVERSATION_STATES, type ConversationState } from '@/lib/api/contracts';

/** "Abertas": toda conversa que ainda não foi encerrada (deep link `?state=open` do Dashboard). */
export const OPEN_STATES: readonly ConversationState[] = [
  'AI_ACTIVE',
  'AUTOMATION_PAUSED',
  'HUMAN_PENDING',
  'HUMAN_ACTIVE',
];

export type StateFilter = 'all' | 'open' | ConversationState;

/** Lê `?state=`: `open` ou um ConversationState (sem diferenciar caixa); qualquer outro valor vira "todas". */
export function parseStateFilter(raw: string | null | undefined): StateFilter {
  const value = raw?.trim() ?? '';
  if (value.toLowerCase() === 'open') return 'open';
  const upper = value.toUpperCase();
  return (CONVERSATION_STATES as readonly string[]).includes(upper)
    ? (upper as ConversationState)
    : 'all';
}

export const matchesStateFilter = (state: ConversationState, filter: StateFilter) =>
  filter === 'all' || (filter === 'open' ? OPEN_STATES.includes(state) : state === filter);
