import type { ProblemDetails } from './contracts';

/** Erro único do frontend: o cliente real e os mocks lançam o mesmo tipo. */
export class ApiError extends Error {
  readonly problem: ProblemDetails;

  constructor(problem: ProblemDetails) {
    super(problem.detail ?? problem.title);
    this.name = 'ApiError';
    this.problem = problem;
  }

  get status() {
    return this.problem.status;
  }

  get code() {
    return this.problem.code;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/** Códigos cujo `detail` do backend é técnico demais para o usuário. */
const MESSAGE_BY_CODE: Record<string, string> = {
  CONTACT_ADDRESS_INVALID:
    'Não foi possível enviar: este lead não tem celular válido para o WhatsApp (só telefone fixo ou nenhum número). Confirme um celular com a empresa.',
  CONTACT_PERMISSION_MISSING:
    'Não foi possível enviar: falta registrar a base legal para falar com este lead. Use “Registrar base legal” na conversa ou aprove o lead numa campanha.',
  CHANNEL_NOT_CONNECTED:
    'O WhatsApp não está conectado. A mensagem não foi enviada; reconecte em Configurações → WhatsApp.',
  CHANNEL_MISMATCH:
    'Esta conversa foi aberta no modo de teste. Abra a conversa de novo pelo lead para usar o WhatsApp.',
  SEND_UNAVAILABLE:
    'O envio está indisponível no momento. A mensagem não foi enviada; tente novamente em instantes.',
  GATEWAY_UNAVAILABLE:
    'O WhatsApp está fora do ar no momento. A mensagem não foi enviada; tente novamente em instantes.',
  SEND_OUTCOME_UNKNOWN:
    'Não foi possível confirmar se a mensagem chegou ao WhatsApp. Não reenvie: o envio fica em verificação e a equipe será avisada.',
  SEND_OUTCOME_PENDING:
    'Há um envio anterior desta conversa sem confirmação. Não reenvie: aguarde a verificação ou revise o envio na conversa.',
  IDEMPOTENCY_IN_PROGRESS:
    'Esta mesma ação ainda está sendo processada. Aguarde alguns segundos e confira antes de tentar de novo.',
  IDEMPOTENCY_UNAVAILABLE:
    'O servidor não consegue garantir que a ação seja feita uma vez só agora. Nada foi feito; tente de novo em instantes.',
  SEND_REVIEW_NOT_APPLICABLE:
    'Este envio não está mais aguardando revisão (já foi confirmado ou ainda está em verificação automática).',
};

/**
 * Envio que talvez tenha saído (Fase 1.4): a tela não oferece "tentar de novo" — reenviar poderia duplicar
 * a mensagem para o contato.
 */
export const isSendOutcomeUncertain = (error: unknown) =>
  isApiError(error) &&
  (error.code === 'SEND_OUTCOME_UNKNOWN' || error.code === 'SEND_OUTCOME_PENDING');

/** Mensagem em pt-BR para exibir ao usuário a partir de qualquer erro. */
export function describeError(error: unknown): string {
  if (isApiError(error)) {
    if (error.status === 401) return 'Sua sessão expirou. Entre novamente.';
    if (error.status === 403) return 'Seu papel não permite esta ação.';
    const known = error.code ? MESSAGE_BY_CODE[error.code] : undefined;
    if (known) return known;
    // 5xx sem corpo (proxy, servidor caído): o título cru ("Bad Gateway") não diz o que fazer.
    if (error.status >= 500 && error.code === `HTTP_${error.status}` && !error.problem.detail)
      return 'O servidor não respondeu agora. Tente de novo em instantes.';
    return error.problem.detail ?? error.problem.title;
  }
  if (error instanceof TypeError)
    return 'Sem conexão com o servidor. Tente de novo quando a conexão voltar.';
  return 'Ocorreu um erro inesperado.';
}

/**
 * Falha passageira (rede, 5xx, ação ainda em andamento): a tela pode oferecer "tentar de novo".
 * Nunca para envio de resultado incerto (reenviar poderia duplicar a mensagem).
 */
export function canRetry(error: unknown): boolean {
  if (isSendOutcomeUncertain(error)) return false;
  if (error instanceof TypeError) return true;
  if (!isApiError(error)) return false;
  if (error.code === 'IDEMPOTENCY_IN_PROGRESS') return true;
  return (
    (error.status >= 500 && error.status !== 501) || error.status === 408 || error.status === 429
  );
}
