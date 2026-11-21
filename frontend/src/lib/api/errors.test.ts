import { describe, expect, it } from 'vitest';
import { ApiError, canRetry, describeError, isSendOutcomeUncertain } from './errors';

const problem = (status: number, code: string, detail: string) =>
  new ApiError({ type: 'about:blank', title: 'Erro', status, code, requestId: 'r', detail });

describe('describeError', () => {
  it('traduz CONTACT_ADDRESS_INVALID (422) em mensagem clara, sem o detalhe técnico', () => {
    const text = describeError(
      problem(422, 'CONTACT_ADDRESS_INVALID', 'Contato sem telefone E.164 válido.'),
    );
    expect(text).toMatch(/celular válido para o WhatsApp/);
    expect(text).not.toMatch(/E\.164/);
  });

  it('mantém o detail do backend para códigos sem tradução', () => {
    expect(describeError(problem(409, 'X', 'Detalhe do backend.'))).toBe('Detalhe do backend.');
  });

  it('Fase 1.4: 503 diz que não foi enviada; desconhecido/pendente diz para não reenviar', () => {
    expect(describeError(problem(503, 'SEND_UNAVAILABLE', 'x'))).toMatch(/não foi enviada/);
    expect(describeError(problem(503, 'GATEWAY_UNAVAILABLE', 'x'))).toMatch(/não foi enviada/);
    expect(describeError(problem(502, 'SEND_OUTCOME_UNKNOWN', 'x'))).toMatch(/Não reenvie/);
    expect(describeError(problem(409, 'SEND_OUTCOME_PENDING', 'x'))).toMatch(/Não reenvie/);
  });

  it('isSendOutcomeUncertain só para SEND_OUTCOME_UNKNOWN e SEND_OUTCOME_PENDING', () => {
    expect(isSendOutcomeUncertain(problem(502, 'SEND_OUTCOME_UNKNOWN', 'x'))).toBe(true);
    expect(isSendOutcomeUncertain(problem(409, 'SEND_OUTCOME_PENDING', 'x'))).toBe(true);
    expect(isSendOutcomeUncertain(problem(503, 'GATEWAY_UNAVAILABLE', 'x'))).toBe(false);
    expect(isSendOutcomeUncertain(new Error('x'))).toBe(false);
  });
});

describe('falhas de rede e 5xx', () => {
  it('5xx sem corpo vira mensagem clara; com detail ou código conhecido, mantém', () => {
    const bare = new ApiError({
      type: 'about:blank',
      title: 'Bad Gateway',
      status: 502,
      code: 'HTTP_502',
      requestId: 'r',
    });
    expect(describeError(bare)).toMatch(/tente de novo/i);
    expect(describeError(problem(503, 'GATEWAY_UNAVAILABLE', 'x'))).toMatch(/não foi enviada/);
    expect(describeError(problem(501, 'ROUTE_NOT_IN_CONTRACT', 'Rota fora do contrato.'))).toBe(
      'Rota fora do contrato.',
    );
    expect(describeError(new TypeError('Failed to fetch'))).toMatch(/Sem conexão/);
  });

  it('canRetry: rede, 5xx e ação em andamento sim; 4xx, 501 e envio incerto não', () => {
    expect(canRetry(new TypeError('Failed to fetch'))).toBe(true);
    expect(canRetry(problem(503, 'SEND_UNAVAILABLE', 'x'))).toBe(true);
    expect(canRetry(problem(409, 'IDEMPOTENCY_IN_PROGRESS', 'x'))).toBe(true);
    expect(canRetry(problem(502, 'SEND_OUTCOME_UNKNOWN', 'x'))).toBe(false);
    expect(canRetry(problem(501, 'ROUTE_NOT_IN_CONTRACT', 'x'))).toBe(false);
    expect(canRetry(problem(422, 'X', 'x'))).toBe(false);
  });
});
