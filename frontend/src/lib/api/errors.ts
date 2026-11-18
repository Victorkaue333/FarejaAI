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
    'Não foi possível enviar: este contato não tem um número de WhatsApp válido cadastrado. Confira o telefone do lead no CRM.',
  SEND_UNAVAILABLE:
    'O envio está indisponível no momento. A mensagem não foi enviada; tente novamente em instantes.',
  GATEWAY_UNAVAILABLE:
    'O WhatsApp está fora do ar no momento. A mensagem não foi enviada; tente novamente em instantes.',
  SEND_OUTCOME_UNKNOWN:
    'Não foi possível confirmar se a mensagem chegou ao WhatsApp. Não reenvie: o envio fica em verificação e a equipe será avisada.',
  SEND_OUTCOME_PENDING:
    'Há um envio anterior desta conversa sem confirmação. Não reenvie: aguarde a verificação ou revise o envio na conversa.',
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
    return error.problem.detail ?? error.problem.title;
  }
  if (error instanceof TypeError)
    return 'Não foi possível falar com o servidor. Verifique se o backend está no ar.';
  return 'Ocorreu um erro inesperado.';
}
