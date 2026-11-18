import type { AgentAction, AIClassification, SuggestedReply } from '@/lib/api/contracts';

const severity: Record<AgentAction, number> = { RESPOND: 0, WAIT: 1, HANDOFF: 2, STOP: 3 };

/** Limiar ilustrativo do modo demonstração; o real é configuração do backend. */
export const MOCK_CONFIDENCE_THRESHOLD = 0.6;

/**
 * Espelho do motor de decisão do backend (docs/contracts/README.md, "AgentAction"), usado
 * só no simulador em modo mock. Assume conversa em AI_ACTIVE. Pode rebaixar a recomendação
 * da IA, nunca promovê-la.
 */
export function decideAction(
  classification: AIClassification,
  suggestion: SuggestedReply,
  { autoReplyEnabled = false }: { autoReplyEnabled?: boolean } = {},
): AgentAction {
  const { signals } = classification;
  let decided: AgentAction;
  if (signals.opt_out) decided = 'STOP';
  else if (signals.requests_human || signals.purchase_intent) decided = 'HANDOFF';
  else if (suggestion.confidence < MOCK_CONFIDENCE_THRESHOLD) decided = 'HANDOFF';
  else if (suggestion.guardrail_flags.length > 0 || suggestion.requires_human_review)
    decided = 'WAIT';
  else decided = autoReplyEnabled ? 'RESPOND' : 'WAIT';
  return severity[decided] >= severity[suggestion.recommended_action]
    ? decided
    : suggestion.recommended_action;
}
