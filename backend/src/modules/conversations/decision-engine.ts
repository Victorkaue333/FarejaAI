import type { AgentAction, ConversationState, HandoffReason } from '@fareja/database';

import type { AIClassification, SuggestedReply } from '../ai-gateway/ai-schemas';
import type { PolicyResult } from '../compliance/contact-policy';
import type { OptOutVerdict } from '../compliance/opt-out-detector';
import type { CommercialCheck } from './commercial-guardrails';

/**
 * Motor de decisão AgentAction (docs/contracts/README.md, regras 1–7, primeira verdadeira decide).
 * Função pura; o service aplica os efeitos (handoff, opt-out) e persiste em ai_runs.
 */
export interface DecisionInput {
  /** Supressão ativa ou lead OPTED_OUT (regra 1, sem depender da IA). */
  suppressed: boolean;
  conversationState: ConversationState;
  /** null = IA indisponível ou resposta fora do schema (regra 4). */
  classification: AIClassification | null;
  /** null = não pedida (regra decidida antes) ou indisponível/inválida. */
  suggestion: SuggestedReply | null;
  aiFailed: boolean;
  /** app_settings.ai_confidence_threshold ou AI_CONFIDENCE_THRESHOLD_DEFAULT quando nulo. */
  confidenceThreshold: number;
  /** Política de canal para envio AUTOMÁTICO (permissão, status do lead, estado; janela/taxa). */
  channelPolicy: PolicyResult;
  /** app_settings.auto_reply_enabled E conversations.auto_reply_enabled. */
  autoReplyEnabled: boolean;
  /** Detector determinístico de opt-out sobre a mensagem recebida (independe da IA). */
  optOut?: OptOutVerdict;
  /** Validador comercial do backend sobre o rascunho (catálogo da org; não confia nas flags do engine). */
  commercial?: CommercialCheck | null;
  /** Pós-venda (B3): lead cliente (WON) ou número de mais de um lead → só humano, nunca rascunho. */
  humanOnly?: HumanOnlySignal | null;
  /** Contato perguntou se é robô/automático: o rascunho nunca sai sozinho (guarda de honestidade). */
  asksIfAutomated?: boolean;
}

export type HumanOnlySignal = 'POST_SALE' | 'AMBIGUOUS_CONTACT';

export interface Decision {
  action: AgentAction;
  rule: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  handoffReason?: HandoffReason;
  /** STOP por sinal de opt-out da IA: aplicar transição OPTED_OUT (regra 1). */
  optOut?: boolean;
  /** WAIT com rascunho para revisão humana (regras 5 e 7, e rebaixamento). */
  draft?: boolean;
  /** Vai para a notificação do handoff (pós-venda/contato ambíguo). */
  signal?: HumanOnlySignal;
  reason: string;
}

export function decide(i: DecisionInput): Decision {
  // 1. Contato suprimido ou signals.opt_out → STOP (+ OPTED_OUT).
  if (i.suppressed) return { action: 'STOP', rule: 1, reason: 'contato suprimido ou lead OPTED_OUT' };
  if (i.optOut === 'OPT_OUT') {
    return { action: 'STOP', rule: 1, optOut: true, reason: 'pedido de opt-out (detector determinístico)' };
  }
  if (i.classification?.signals.opt_out) {
    return { action: 'STOP', rule: 1, optOut: true, reason: 'sinal opt_out da classificação' };
  }
  // 2. Conversa fora de AI_ACTIVE → WAIT (nada é enviado).
  if (i.conversationState !== 'AI_ACTIVE') {
    return { action: 'WAIT', rule: 2, reason: `conversa em ${i.conversationState}` };
  }
  // Possível opt-out (ambíguo): humano decide; nunca suprime sozinho, nunca deixa a IA responder.
  if (i.optOut === 'POSSIBLE_OPT_OUT') {
    return { action: 'HANDOFF', rule: 3, handoffReason: 'POLICY_BLOCK', reason: 'possível opt-out: revisão humana' };
  }
  // Cliente com negócio ganho (ou número de mais de um lead): não volta ao funil, a IA não redige; humano atende.
  if (i.humanOnly) {
    const reason =
      i.humanOnly === 'POST_SALE' ? 'cliente (negócio ganho): atendimento humano' : 'número de mais de um lead';
    return { action: 'HANDOFF', rule: 3, handoffReason: i.humanOnly, signal: i.humanOnly, reason };
  }
  // 3. Pedido de humano ou intenção de compra → HANDOFF.
  if (i.classification?.signals.requests_human) {
    return { action: 'HANDOFF', rule: 3, handoffReason: 'REQUESTED_BY_CONTACT', reason: 'contato pediu humano' };
  }
  if (i.classification?.signals.purchase_intent) {
    return { action: 'HANDOFF', rule: 3, handoffReason: 'PURCHASE_INTENT', reason: 'intenção de compra' };
  }
  // 4. IA indisponível, resposta inválida ou confiança abaixo do limiar → HANDOFF.
  if (i.aiFailed || !i.classification || !i.suggestion) {
    return {
      action: 'HANDOFF',
      rule: 4,
      handoffReason: 'AI_UNAVAILABLE',
      reason: 'IA indisponível ou resposta inválida',
    };
  }
  // Conta a menor das duas confianças declaradas (classificação e rascunho).
  const confidence = Math.min(i.classification.intent_confidence, i.suggestion.confidence);
  if (confidence < i.confidenceThreshold) {
    return {
      action: 'HANDOFF',
      rule: 4,
      handoffReason: 'LOW_CONFIDENCE',
      reason: `confiança ${confidence} < ${i.confidenceThreshold}`,
    };
  }
  // Honestidade: pergunta "é robô?" nunca recebe resposta automática (nem afirmando ser pessoa, nem negando automação).
  if (i.asksIfAutomated) {
    return {
      action: 'WAIT',
      rule: 5,
      draft: true,
      reason: 'contato perguntou se fala com robô/automação: revisão humana',
    };
  }
  // 5. Guardrails ou revisão exigida → WAIT com rascunho.
  if (i.suggestion.guardrail_flags.length > 0 || i.suggestion.requires_human_review) {
    return { action: 'WAIT', rule: 5, draft: true, reason: 'guardrail ou revisão humana exigida' };
  }
  if (i.commercial?.action === 'REQUIRE_HUMAN') {
    const codes = [...new Set(i.commercial.violations.map((v) => v.code))].join(',');
    return { action: 'WAIT', rule: 5, draft: true, reason: `guardrail comercial: ${codes}` };
  }
  // 6. Política de canal, janela ou limite de taxa → WAIT.
  if (!i.channelPolicy.allowed) return { action: 'WAIT', rule: 6, draft: true, reason: i.channelPolicy.code };
  // 7. RESPOND só com resposta automática habilitada; senão WAIT com rascunho.
  if (!i.autoReplyEnabled) return { action: 'WAIT', rule: 7, draft: true, reason: 'resposta automática desabilitada' };
  // Nunca promover: se a IA não recomendou RESPOND, o backend não responde sozinho.
  const recommended = [i.suggestion.recommended_action, i.classification.recommended_action];
  if (recommended.some((a) => a !== undefined && a !== 'RESPOND')) {
    return { action: 'WAIT', rule: 7, draft: true, reason: 'IA não recomendou RESPOND (backend não promove)' };
  }
  return { action: 'RESPOND', rule: 7, reason: 'todas as regras atendidas' };
}
