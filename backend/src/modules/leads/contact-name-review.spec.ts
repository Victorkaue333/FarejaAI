import { describe, expect, it } from 'vitest';

import { nameSimilarity, normalizeName, reviewContactName, suspiciousNameReasons } from './contact-name-review';

describe('suspiciousNameReasons (ADR-04 complemento 2: nome a confirmar)', () => {
  it.each([
    ['Deus é bom', 'GENERIC_PHRASE'],
    ['Deus é fiel 🙏', 'GENERIC_PHRASE'],
    ['Eu e amor', 'GENERIC_PHRASE'],
    ['Amor', 'GENERIC_PHRASE'],
    ['Mãe', 'GENERIC_PHRASE'],
    ['Família Souza', 'GENERIC_PHRASE'],
    ['Bênção', 'GENERIC_PHRASE'],
    ['Minha vida ❤️', 'GENERIC_PHRASE'],
    ['Cliente', 'GENERIC_PHRASE'],
    ['🙏🙏🙏', 'NO_LETTERS'],
    ['...', 'NO_LETTERS'],
    ['Jo', 'TOO_SHORT'],
    ['www.padaria.com.br', 'URL'],
    ['Loja https://x.ly/a', 'URL'],
    ['Pedro 31 99999-1234', 'PHONE_NUMBER'],
  ])('%s → %s', (name, reason) => {
    expect(suspiciousNameReasons(name)).toContain(reason);
  });

  it.each(['Padaria Boa Massa', 'João Silva', 'Ana', 'Mercado 24 horas', 'Amorim Materiais', 'Paizinho Lanches'])(
    'nome comum não é suspeito: %s',
    (name) => {
      expect(suspiciousNameReasons(name)).toEqual([]);
    },
  );
});

describe('nameSimilarity', () => {
  it('normaliza acento, caixa e pontuação', () => {
    expect(normalizeName('  Padaria  São-João! ')).toBe('padaria sao joao');
  });
  it('sobreposição de palavras sobre o nome menor; conectivos e sufixos ignorados', () => {
    expect(nameSimilarity('João - Padaria Boa Vista', 'Padaria Boa Vista')).toBe(1);
    expect(nameSimilarity('Padaria da Boa Vista LTDA', 'padaria boa vista')).toBe(1);
    expect(nameSimilarity('Boa Vista Lanches', 'Padaria Boa Vista')).toBeCloseTo(2 / 3);
    expect(nameSimilarity('João Silva', 'Padaria Boa Vista')).toBe(0);
  });
  it('nome colado contém o outro → 1', () => {
    expect(nameSimilarity('PadariaBoaVista', 'Padaria Boa Vista')).toBe(1);
  });
});

describe('reviewContactName', () => {
  it('suspeito → revisão, com ou sem nome da empresa', () => {
    expect(reviewContactName('Deus é fiel', null)).toEqual({ review: true, reasons: ['GENERIC_PHRASE'] });
    expect(reviewContactName('Deus é fiel', 'Padaria X').reasons).toEqual(['GENERIC_PHRASE', 'COMPANY_NAME_MISMATCH']);
  });
  it('diferente da empresa → revisão; parecido → não', () => {
    expect(reviewContactName('João Silva', 'Padaria Boa Vista')).toEqual({
      review: true,
      reasons: ['COMPANY_NAME_MISMATCH'],
    });
    expect(reviewContactName('Padaria Boa Vista - Pedidos', 'Padaria Boa Vista')).toEqual({
      review: false,
      reasons: [],
    });
  });
  it('sem nome da empresa (Google vencida) e nome comum → sem revisão', () => {
    expect(reviewContactName('João Silva', null)).toEqual({ review: false, reasons: [] });
  });
});
