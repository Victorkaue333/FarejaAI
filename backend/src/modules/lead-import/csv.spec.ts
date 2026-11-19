import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { CsvError, decodeCsv, detectDelimiter, detectHeader, parseCsv, readCsv, suggestMapping } from './csv';

const EXAMPLE = join(__dirname, '../../../../docs/reports/fase-1.4/csv-import/exemplo.csv');

describe('parseCsv / detectDelimiter', () => {
  it('detecta ; , e tab', () => {
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(detectDelimiter('a,b,c\n1,2,3')).toBe(',');
    expect(detectDelimiter('a\tb\tc\n1\t2\t3')).toBe('\t');
    // Vírgula dentro de endereço não engana: ; é constante em todas as linhas.
    expect(detectDelimiter('nome;endereco\nPadaria;Rua A, 10\nOficina;Av. B, 2')).toBe(';');
  });

  it('aspas, "" escapado, separador e quebra de linha dentro de aspas, CRLF; linha física no registro', () => {
    const rows = parseCsv('nome,obs\r\n"Bar ""do Zé""","linha 1\nlinha 2, com vírgula"\r\n\r\nOutro,x\r\n', ',');
    expect(rows).toEqual([
      { line: 1, cells: ['nome', 'obs'] },
      { line: 2, cells: ['Bar "do Zé"', 'linha 1\nlinha 2, com vírgula'] },
      { line: 5, cells: ['Outro', 'x'] },
    ]);
  });
});

describe('decodeCsv', () => {
  it('UTF-8 com BOM', () => {
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('Endereço;Cidade', 'utf8')]);
    expect(decodeCsv(bytes)).toEqual({ text: 'Endereço;Cidade', encoding: 'utf-8' });
  });

  it('Windows-1252 (Excel pt-BR) quando não é UTF-8 válido', () => {
    // "Endereço;São Paulo" em Windows-1252: ç = 0xE7, ã = 0xE3.
    const bytes = Buffer.from([
      ...Buffer.from('Endere', 'latin1'),
      0xe7,
      ...Buffer.from('o;S', 'latin1'),
      0xe3,
      ...Buffer.from('o Paulo', 'latin1'),
    ]);
    expect(decodeCsv(bytes)).toEqual({ text: 'Endereço;São Paulo', encoding: 'windows-1252' });
  });
});

describe('suggestMapping / detectHeader', () => {
  it('sugere por nome de coluna em pt e en, sem acento e sem repetir coluna', () => {
    const m = suggestMapping([
      'Nome da Empresa',
      'WhatsApp',
      'Endereço',
      'Bairro',
      'Cidade',
      'UF',
      'Nicho',
      'Website',
      'Instagram',
      'E-mail',
      'CNPJ',
      'Observações',
      'Place ID',
    ]);
    expect(m).toEqual({
      name: 0,
      phone: 1,
      address: 2,
      district: 3,
      city: 4,
      state: 5,
      category: 6,
      website: 7,
      instagram: 8,
      email: 9,
      cnpj: 10,
      notes: 11,
      place_id: 12,
    });
    const en = suggestMapping(['name', 'phone', 'address', 'city', 'category', 'site', 'notes', 'extra']);
    expect(en).toMatchObject({ name: 0, phone: 1, address: 2, city: 3, category: 4, website: 5, notes: 6 });
    expect(en.email).toBeNull();
  });

  it('cabeçalho: nomes conhecidos sim; linha com telefone/e-mail/URL não', () => {
    expect(detectHeader(['Nome', 'Telefone'])).toBe(true);
    expect(detectHeader(['Padaria X', '(11) 90000-0001'])).toBe(false);
    expect(detectHeader(['Padaria X', 'contato@x.example'])).toBe(false);
  });
});

describe('readCsv', () => {
  it('lê o CSV de exemplo (docs/reports/fase-1.4/csv-import/exemplo.csv)', () => {
    const csv = readCsv(readFileSync(EXAMPLE));
    expect(csv).toMatchObject({ encoding: 'utf-8', delimiter: ';', hasHeader: true });
    expect(csv.columns).toHaveLength(12);
    expect(csv.rows).toHaveLength(8);
    expect(csv.rows[0]?.cells[11]).toBe('Prefere contato à tarde; só WhatsApp');
    expect(csv.rows[0]?.line).toBe(2);
  });

  it('sem cabeçalho: colunas numeradas; usuário pode forçar', () => {
    const csv = readCsv('Padaria;(11) 90000-0001\nOficina;(11) 3000-0002');
    expect(csv.hasHeader).toBe(false);
    expect(csv.columns).toEqual(['Coluna 1', 'Coluna 2']);
    expect(csv.rows).toHaveLength(2);
    expect(readCsv('Padaria;(11) 90000-0001\nOficina;(11) 3000-0002', true).rows).toHaveLength(1);
  });

  it('limites: vazio, > 5.000 linhas, > 2 MB', () => {
    const code = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return (e as CsvError).code;
      }
      return null;
    };
    expect(code(() => readCsv('\n\n'))).toBe('CSV_EMPTY');
    expect(code(() => readCsv('nome\n' + 'x\n'.repeat(5001)))).toBe('CSV_TOO_MANY_ROWS');
    expect(code(() => readCsv('nome\n' + 'x'.repeat(2 * 1024 * 1024)))).toBe('CSV_TOO_LARGE');
    expect(readCsv('nome\n' + 'x\n'.repeat(5000)).rows).toHaveLength(5000);
    // UTF-16 LE (export do Excel "Texto Unicode"): bytes nulos → recusado em vez de gravar lixo.
    expect(code(() => readCsv(Buffer.from('Nome;Telefone\n', 'utf16le')))).toBe('CSV_UNSUPPORTED_ENCODING');
  });
});
