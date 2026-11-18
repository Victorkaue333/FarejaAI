import type {
  AgentAction,
  AIClassification,
  ConversationState,
  SuggestedReply,
} from '@/lib/api/contracts';

/** Limiar de confiança ainda não definido no contrato (README, regra 4): valor provisório do mock. */
export const CONFIDENCE_THRESHOLD = 0.6;

export interface DecisionInput {
  state: ConversationState;
  /** Contato suprimido (lead OPTED_OUT ou lista de não contato). */
  suppressed: boolean;
  classification?: AIClassification | null;
  suggestion?: SuggestedReply | null;
  aiAvailable?: boolean;
  threshold?: number;
  /** Resposta automática habilitada pela organização; desligada por padrão. */
  autoReplyEnabled?: boolean;
}

/**
 * Motor de decisão do backend (docs/contracts/README.md, "AgentAction"), na ordem: a primeira
 * regra verdadeira decide. Usado só pelo mock da API; a tela exibe a decisão que a API devolve.
 * A regra 6 (política de canal, janela de horário, limite de taxa) não é modelada no mock.
 */
export function decideAgentAction({
  state,
  suppressed,
  classification,
  suggestion,
  aiAvailable = true,
  threshold = CONFIDENCE_THRESHOLD,
  autoReplyEnabled = false,
}: DecisionInput): AgentAction {
  if (suppressed || classification?.signals.opt_out) return 'STOP';
  if (state !== 'AI_ACTIVE') return 'WAIT';
  if (classification?.signals.requests_human || classification?.signals.purchase_intent)
    return 'HANDOFF';
  if (!aiAvailable || !classification || !suggestion) return 'HANDOFF';
  if (Math.min(classification.intent_confidence, suggestion.confidence) < threshold)
    return 'HANDOFF';
  if (suggestion.guardrail_flags.length > 0 || suggestion.requires_human_review) return 'WAIT';
  return autoReplyEnabled ? 'RESPOND' : 'WAIT';
}
