import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { nameAddressKey } from '../prospecting/prospecting.rules';
import { readCsv, suggestMapping } from './csv';
import { importNote, inFileKeys, normalizeCnpj, normalizeImportPhone, rowToImport } from './lead-import.rules';

const EXAMPLE = join(__dirname, '../../../../docs/reports/fase-1.4/csv-import/exemplo.csv');

describe('normalizeImportPhone (E.164 BR, regra da prospecção)', () => {
  it.each([
    ['(11) 98765-4321', '+5511987654321'], // celular com 9
    ['(11) 8765-4321', '+551187654321'], // sem o 9 (fixo ou celular antigo): não inventa dígito
    ['11 3000-0002', '+551130000002'],
    ['+55 11 98765-4321', '+5511987654321'],
    ['0 11 98765-4321', '+5511987654321'], // 0 de tronco
    ['0055 11 98765-4321', '+5511987654321'],
    ['(11) 98765-4321 / (11) 3000-0002', '+5511987654321'], // só o primeiro
    ['(55) 99123-4567', '+5555991234567'], // DDD 55 (RS) não é DDI
  ])('%s → %s', (raw, e164) => expect(normalizeImportPhone(raw)).toBe(e164));

  it('curto demais → null', () => expect(normalizeImportPhone('(11) 1234')).toBeNull());
});

describe('normalizeCnpj', () => {
  it('valida dígitos verificadores', () => {
    expect(normalizeCnpj('11.222.333/0001-81')).toBe('11222333000181');
    expect(normalizeCnpj('11.222.333/0001-82')).toBeNull();
    expect(normalizeCnpj('00000000000000')).toBeNull();
  });
});

describe('rowToImport com o CSV de exemplo', () => {
  const csv = readCsv(readFileSync(EXAMPLE));
  const mapping = suggestMapping(csv.columns);
  const out = csv.rows.map((r) => rowToImport(r, mapping));

  it('linhas válidas e inválidas com número da linha e motivo', () => {
    expect(out.map((o) => (o.ok ? 'ok' : `${o.line}:${o.reason}`))).toEqual([
      'ok',
      'ok',
      'ok',
      'ok',
      '6:NO_CONTACT_OR_LOCATION',
      '7:NAME_MISSING',
      '8:PHONE_INVALID',
      'ok',
    ]);
  });

  it('normaliza e detecta "sem site" / "só rede social" pela regra existente', () => {
    const [padaria, oficina, salao, , , , , loja] = out.map((o) => (o.ok ? o.row : null));
    expect(padaria).toMatchObject({
      phone: '+5511900000001',
      address: 'Rua das Flores, 10, Centro, São Paulo, SP',
      websiteUri: 'https://instagram.com/paoquente.ficticia',
      hasWebsite: true,
      websiteIsSocialOnly: true,
      domain: null,
      category: 'Padaria',
      nak: nameAddressKey('Padaria Pão Quente (fictícia)', 'Rua das Flores, 10, Centro, São Paulo, SP'),
    });
    expect(oficina).toMatchObject({ phone: '+551130000002', hasWebsite: false, websiteIsSocialOnly: false });
    expect(salao).toMatchObject({ websiteIsSocialOnly: true, email: 'contato@salaobela.example' });
    expect(loja).toMatchObject({
      domain: 'lojacomsite.example',
      cnpj: '11222333000181',
      websiteIsSocialOnly: false,
    });
    expect(importNote(padaria!)).toBe('Importado de CSV.\nObservação: Prefere contato à tarde; só WhatsApp');
    expect(importNote(oficina!)).toBeNull();
  });

  it('chaves de duplicata no arquivo: linha 5 repete a linha 2 (nome + endereço)', () => {
    const rows = out.flatMap((o) => (o.ok ? [o.row] : []));
    const first = new Set(inFileKeys(rows[0]!));
    expect(inFileKeys(rows[3]!).some((k) => first.has(k))).toBe(true);
    expect(inFileKeys(rows[1]!).some((k) => first.has(k))).toBe(false);
    expect(inFileKeys(rows[4]!)).toEqual(
      expect.arrayContaining(['cnpj:11222333000181', 'dp:lojacomsite.example|+5519988880004']),
    );
  });

  it('marcadores de vazio ("-", "N/A", "não tem") não invalidam a linha nem viram "tem site"', () => {
    const m = { name: 0, phone: 1, website: 2, cnpj: 3, email: 4, address: 5 };
    const out = rowToImport({ line: 2, cells: ['Bar (fictício)', '-', 'não tem', 'N/A', '—', 'Rua A, 1'] }, m);
    expect(out).toMatchObject({
      ok: true,
      row: { phone: null, cnpj: null, email: null, websiteUri: null, hasWebsite: false, domain: null },
    });
    const free = rowToImport(
      { line: 3, cells: ['Bar (fictício)', 'sem número', 'site em construção', '', '', 'Rua A, 1'] },
      m,
    );
    expect(free).toMatchObject({ ok: true, row: { phone: null, hasWebsite: false } });
  });

  it('nome + telefone sem endereço também é chave de duplicata no arquivo', () => {
    const m = { name: 0, phone: 1 };
    const a = rowToImport({ line: 2, cells: ['Bar (fictício)', '(11) 90000-0001'] }, m);
    const b = rowToImport({ line: 3, cells: ['BAR  (Fictício)', '11 90000-0001'] }, m);
    if (!a.ok || !b.ok) throw new Error('linhas válidas');
    expect(inFileKeys(b.row).some((k) => inFileKeys(a.row).includes(k))).toBe(true);
  });

  it('e-mail malformado e CNPJ inválido são inválidos', () => {
    const m = { name: 0, email: 1, cnpj: 2 };
    expect(rowToImport({ line: 3, cells: ['X', 'sem-arroba', ''] }, m)).toEqual({
      ok: false,
      line: 3,
      reason: 'EMAIL_INVALID',
    });
    expect(rowToImport({ line: 4, cells: ['X', '', '123'] }, m)).toEqual({
      ok: false,
      line: 4,
      reason: 'CNPJ_INVALID',
    });
  });
});
