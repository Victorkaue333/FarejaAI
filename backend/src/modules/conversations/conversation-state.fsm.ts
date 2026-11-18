import type { ConversationState } from '@fareja/database';

/** Tabela de docs/contracts/README.md#conversationstate (função pura). */
const ALLOWED: Record<ConversationState, readonly ConversationState[]> = {
  AI_ACTIVE: ['HUMAN_PENDING', 'AUTOMATION_PAUSED', 'CLOSED'],
  AUTOMATION_PAUSED: ['HUMAN_PENDING', 'AI_ACTIVE', 'CLOSED'],
  HUMAN_PENDING: ['HUMAN_ACTIVE', 'CLOSED'],
  HUMAN_ACTIVE: ['AI_ACTIVE', 'CLOSED'],
  // "qualquer → CLOSED"; de CLOSED não sai (nova conversa é aberta para o lead).
  CLOSED: [],
};

export const canTransitionConversation = (from: ConversationState, to: ConversationState) => ALLOWED[from].includes(to);

/** Estados de onde a conversa pode ir para HUMAN_PENDING (handoff atômico). */
export const HANDOFF_FROM: readonly ConversationState[] = (Object.keys(ALLOWED) as ConversationState[]).filter((s) =>
  ALLOWED[s].includes('HUMAN_PENDING'),
);

/** Só AI_ACTIVE permite envio automático e avaliação de sugestão (FR-MSG-003). */
export const allowsAutomaticSend = (s: ConversationState) => s === 'AI_ACTIVE';
