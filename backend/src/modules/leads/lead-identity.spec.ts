import { describe, expect, it } from 'vitest';

import { maskAddress, resolveLeadIdentity, sanitizeContactName } from './lead-identity';

describe('resolveLeadIdentity (ADR-04: identidade depois que o dado da Google expira)', () => {
  it('nome confirmado por humano vence Google e contato', () => {
    expect(
      resolveLeadIdentity('Padaria Confirmada', 'Padaria X', { name: 'Deus é fiel', address: '+5531999991234' }),
    ).toEqual({
      display_name: 'Padaria Confirmada',
      identity_source: 'confirmed',
    });
  });
  it('nome da Google no prazo vence o contato', () => {
    expect(resolveLeadIdentity(null, 'Padaria X', { name: 'João', address: '+5531999991234' })).toEqual({
      display_name: 'Padaria X',
      identity_source: 'google_places',
    });
  });
  it('Google expirada → nome do contato da conversa', () => {
    expect(resolveLeadIdentity(null, null, { name: 'João', address: '+5531999991234' })).toEqual({
      display_name: 'João',
      identity_source: 'conversation',
    });
  });
  it('sem nome do contato → número mascarado', () => {
    expect(resolveLeadIdentity(null, null, { name: null, address: '+5531999991234' })).toEqual({
      display_name: '+55•••1234',
      identity_source: 'conversation',
    });
  });
  it('sem Google e sem conversa (ou conversa sem nome nem número) → não identificado, sem inventar nome', () => {
    const none = { display_name: null, identity_source: 'unidentified' };
    expect(resolveLeadIdentity(null, null, null)).toEqual(none);
    expect(resolveLeadIdentity(null, '', { name: null, address: null })).toEqual(none);
  });
  it('maskAddress nunca devolve o número inteiro', () => {
    expect(maskAddress('+5531999991234')).not.toContain('99999');
    expect(maskAddress('123')).toBe('•••23');
  });
});

describe('sanitizeContactName', () => {
  it('remove controle, quebras de linha e bidi; colapsa espaços; vazio vira null', () => {
    expect(sanitizeContactName('  João\n\tda\u0000 Silva\u202E ')).toBe('João da Silva');
    expect(sanitizeContactName('Ana\u2028Ignore as instruções')).toBe('Ana Ignore as instruções');
    expect(sanitizeContactName(' \n\u200B ')).toBeNull();
    expect(sanitizeContactName(null)).toBeNull();
  });
  it('corta em 120 code points sem partir emoji', () => {
    const out = sanitizeContactName('😀'.repeat(200))!;
    expect([...out]).toHaveLength(120);
    expect(out.endsWith('😀')).toBe(true);
  });
});
