import { describe, expect, it } from 'vitest';
import { pageList } from './pagination';

describe('pageList', () => {
  it('mostra todas as páginas quando são poucas', () => {
    expect(pageList(1, 3)).toEqual([1, 2, 3]);
  });
  it('resume com reticências mantendo primeira, última e vizinhas', () => {
    expect(pageList(1, 48)).toEqual([1, 2, '…', 48]);
    expect(pageList(10, 48)).toEqual([1, '…', 9, 10, 11, '…', 48]);
    expect(pageList(48, 48)).toEqual([1, '…', 47, 48]);
  });
});
