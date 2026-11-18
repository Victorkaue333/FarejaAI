import { describe, expect, it } from 'vitest';

import { postSaleCategory } from './post-sale';

describe('postSaleCategory (pós-venda, determinístico)', () => {
  it.each([
    ['Oi, queria mudar uma foto do site', 'PROJECT_CHANGE'],
    ['Dá pra alterar o telefone no rodapé?', 'PROJECT_CHANGE'],
    ['O site está fora do ar desde ontem', 'SUPPORT'],
    ['Não consigo, a página não carrega', 'SUPPORT'],
    ['Esqueci a senha do painel', 'SUPPORT'],
    ['Queria um orçamento de uma loja virtual também', 'NEW_SERVICE'],
    ['Vocês fazem outro site pra minha outra loja?', 'NEW_SERVICE'],
    ['Bom dia! Tudo bem?', 'GENERAL'],
    ['', 'GENERAL'],
  ] as const)('%j → %s', (text, expected) => {
    expect(postSaleCategory(text)).toBe(expected);
  });
  it('mídia sem texto → GENERAL', () => {
    expect(postSaleCategory(null)).toBe('GENERAL');
  });
});
