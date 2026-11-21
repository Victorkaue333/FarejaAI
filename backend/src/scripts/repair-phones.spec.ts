import { describe, expect, it } from 'vitest';

import { repairedPhone } from './repair-phones';

describe('repairedPhone (reparo do DDD 55)', () => {
  it('valor gravado com o erro volta com DDI + DDD 55', () => {
    expect(repairedPhone('+55991234567')).toBe('+5555991234567');
    expect(repairedPhone('+5532221234')).toBe('+555532221234');
  });
  it('valor certo, vazio ou de outro formato não muda (idempotente)', () => {
    expect(repairedPhone('+5555991234567')).toBeNull();
    expect(repairedPhone('+558134567890')).toBeNull();
    expect(repairedPhone(repairedPhone('+55991234567'))).toBeNull();
    expect(repairedPhone(null)).toBeNull();
  });
});
