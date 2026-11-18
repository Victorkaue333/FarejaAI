import { describe, expect, it } from 'vitest';
import { ApiError, describeError } from './errors';

const problem = (status: number, code: string, detail: string) =>
  new ApiError({ type: 'about:blank', title: 'Erro', status, code, requestId: 'r', detail });

describe('describeError', () => {
  it('traduz CONTACT_ADDRESS_INVALID (422) em mensagem clara, sem o detalhe técnico', () => {
    const text = describeError(
      problem(422, 'CONTACT_ADDRESS_INVALID', 'Contato sem telefone E.164 válido.'),
    );
    expect(text).toMatch(/número de WhatsApp válido/);
    expect(text).not.toMatch(/E\.164/);
  });

  it('mantém o detail do backend para códigos sem tradução', () => {
    expect(describeError(problem(409, 'X', 'Detalhe do backend.'))).toBe('Detalhe do backend.');
  });
});
