import type { AgentAction, AiRun } from '@fareja/database';

/** Prévia da lista: uma linha curta (sem quebras), o bastante para reconhecer a conversa. */
export const PREVIEW_MAX = 80;

export function previewOf(body: string): string {
  const line = body.replace(/\s+/g, ' ').trim();
  return line.length > PREVIEW_MAX ? `${line.slice(0, PREVIEW_MAX - 1).trimEnd()}…` : line;
}

/**
 * Arquivada para a pessoa (FR-MSG-005): marca dela e nada novo depois. Mensagem recebida após arquivar ou
 * handoff pendente tira da pasta, para uma conversa que precisa de alguém nunca ficar escondida.
 */
export function isArchivedFor(p: { archivedAt: Date | null; lastInboundAt: Date | null; handoffPending: boolean }) {
  if (!p.archivedAt || p.handoffPending) return false;
  return !p.lastInboundAt || p.lastInboundAt <= p.archivedAt;
}

/**
 * Mensagens que não podem sumir da tela: envio sem confirmação (a revisão dela é o único jeito de destravar a
 * conversa), rascunho e envio ainda na fila.
 */
export const UNHIDEABLE_STATUSES = ['OUTCOME_UNKNOWN', 'DRAFT', 'QUEUED'] as const;
export const canHideMessage = (status: string) => !(UNHIDEABLE_STATUSES as readonly string[]).includes(status);

type Run = Pick<AiRun, 'status' | 'output'>;

/**
 * Última análise gravada (GET /v1/conversations/{id}/insight), no formato de POST /suggestions.
 * `analyzed` é a última mensagem recebida que o motor avaliou: decidedAction = decisão final; aiRunId = a
 * classificação. `suggest` é o rascunho gerado logo depois dessa classificação (mesma avaliação).
 * Se chegou mensagem depois (`outdated`), o rascunho antigo não volta: ele não responde a mensagem nova.
 * Sem avaliação = `{}` (a tela mostra "sem análise").
 */
export function insightOf(p: {
  analyzed: { decidedAction: AgentAction | null } | null;
  classify: Run | null;
  suggest: Run | null;
  outdated: boolean;
}) {
  const decision = p.analyzed?.decidedAction;
  if (!decision) return {};
  const classification = p.classify?.status === 'SUCCEEDED' ? p.classify.output : null;
  const suggestion = p.suggest?.status === 'SUCCEEDED' ? p.suggest.output : null;
  return {
    ...(classification ? { classification } : {}),
    ...(suggestion && !p.outdated ? { suggestion } : {}),
    decision,
    // Mesma leitura do POST: IA respondeu à classificação e, se o rascunho foi pedido, também a ele.
    ...(p.classify ? { ai_available: Boolean(classification) && (!p.suggest || Boolean(suggestion)) } : {}),
    ...(p.outdated ? { outdated: true } : {}),
  };
}
