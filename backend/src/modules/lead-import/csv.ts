/**
 * Leitura de CSV para a importação de leads (FR-LEAD-006): encoding, separador, cabeçalho e mapeamento
 * sugerido. Funções puras, sem dependência: o arquivo nunca é gravado, só lido na memória da requisição.
 */

export const MAX_BYTES = 2 * 1024 * 1024;
export const MAX_ROWS = 5000;
export const SAMPLE_ROWS = 20;
const MAX_CELL = 1000;

export type Encoding = 'utf-8' | 'windows-1252';
export type Delimiter = ',' | ';' | '\t';

/** UTF-8 estrito; se não for UTF-8 válido, Windows-1252 (Excel em pt-BR). BOM removido. */
export function decodeCsv(bytes: Uint8Array): { text: string; encoding: Encoding } {
  let text: string;
  let encoding: Encoding = 'utf-8';
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes);
    encoding = 'windows-1252';
  }
  return { text: stripBom(text), encoding };
}

const stripBom = (text: string) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

export interface CsvRow {
  /** Linha física (1-based) em que o registro começa, para o relatório. */
  line: number;
  cells: string[];
}

/** RFC 4180: aspas, "" escapado, quebra de linha dentro de aspas, CRLF/LF/CR. Linhas vazias saem. */
export function parseCsv(text: string, delimiter: Delimiter): CsvRow[] {
  const rows: CsvRow[] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  const endRow = () => {
    row.push(cell);
    if (row.some((c) => c.trim() !== ''))
      rows.push({ line: start, cells: row.map((c) => c.trim().slice(0, MAX_CELL)) });
    row = [];
    cell = '';
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const isBreak = ch === '\n' || ch === '\r';
    if (ch === '\r' && text[i + 1] === '\n') i++;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += isBreak ? '\n' : ch;
      if (isBreak) line++;
    } else if (ch === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (isBreak) {
      endRow();
      start = ++line;
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) endRow();
  return rows;
}

/** Separador com mais colunas constantes nas primeiras linhas (empate: o que aparece mais). */
export function detectDelimiter(text: string): Delimiter {
  const head = text
    .split(/\r?\n|\r/)
    .slice(0, 20)
    .join('\n');
  let best: Delimiter = ',';
  let bestScore = -1;
  for (const d of [';', ',', '\t'] as Delimiter[]) {
    const widths = parseCsv(head, d)
      .slice(0, 10)
      .map((r) => r.cells.length);
    const w0 = widths[0] ?? 0;
    if (w0 < 2) continue;
    const score = widths.filter((w) => w === w0).length * 100 + w0;
    if (score > bestScore) {
      best = d;
      bestScore = score;
    }
  }
  return best;
}

export const IMPORT_FIELDS = [
  'name',
  'phone',
  'address',
  'district',
  'city',
  'state',
  'category',
  'website',
  'instagram',
  'email',
  'cnpj',
  'notes',
  'place_id',
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export type Mapping = Partial<Record<ImportField, number | null>>;

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Nomes de coluna conhecidos (pt/en), já sem acento e em minúsculas. Ordem = prioridade. */
const ALIASES: Record<ImportField, string[]> = {
  name: [
    'nome',
    'name',
    'empresa',
    'nome da empresa',
    'razao social',
    'nome fantasia',
    'business name',
    'title',
    'titulo',
    'company',
  ],
  phone: ['telefone', 'phone', 'whatsapp', 'celular', 'fone', 'tel', 'phone number', 'telefone 1', 'contato'],
  address: ['endereco', 'address', 'logradouro', 'rua', 'endereco completo', 'full address', 'street'],
  district: ['bairro', 'district', 'neighborhood', 'neighbourhood'],
  city: ['cidade', 'city', 'municipio', 'town'],
  state: ['uf', 'estado', 'state'],
  category: ['categoria', 'category', 'nicho', 'segmento', 'ramo', 'tipo', 'type', 'atividade'],
  website: ['site', 'website', 'web site', 'url', 'site oficial', 'homepage'],
  instagram: ['instagram', 'insta', 'ig'],
  email: ['email', 'e mail', 'mail'],
  cnpj: ['cnpj'],
  notes: ['observacao', 'observacoes', 'obs', 'notes', 'nota', 'notas', 'note', 'comentario', 'comments'],
  place_id: ['place id', 'placeid', 'google place id', 'id google', 'google id'],
};

/** Mapeamento sugerido por nome de coluna: igualdade primeiro, depois "contém"; cada coluna uma vez. */
export function suggestMapping(header: string[]): Mapping {
  const cols = header.map(fold);
  const used = new Set<number>();
  const out: Mapping = {};
  for (const pass of ['exact', 'contains'] as const) {
    for (const field of IMPORT_FIELDS) {
      if (out[field] != null) continue;
      for (const alias of ALIASES[field]) {
        const i = cols.findIndex(
          (c, idx) =>
            !used.has(idx) &&
            c !== '' &&
            (pass === 'exact' ? c === alias : alias.length >= 4 && ` ${c} `.includes(` ${alias} `)),
        );
        if (i >= 0) {
          out[field] = i;
          used.add(i);
          break;
        }
      }
    }
  }
  for (const field of IMPORT_FIELDS) out[field] ??= null;
  return out;
}

/** Primeira linha é cabeçalho se não tiver cara de dado (telefone, e-mail, URL). */
export function detectHeader(first: string[]): boolean {
  return !first.some((c) => /\d{6,}/.test(c.replace(/\D/g, '')) || c.includes('@') || /https?:|www\./i.test(c));
}

export interface ParsedCsv {
  encoding: Encoding;
  delimiter: Delimiter;
  hasHeader: boolean;
  columns: string[];
  rows: CsvRow[];
}

export class CsvError extends Error {
  constructor(
    readonly code: 'CSV_EMPTY' | 'CSV_TOO_LARGE' | 'CSV_TOO_MANY_ROWS' | 'CSV_UNSUPPORTED_ENCODING',
    message: string,
  ) {
    super(message);
  }
}

/** Arquivo inteiro → colunas e linhas. `hasHeader` informado pelo usuário vence a detecção. */
export function readCsv(input: Uint8Array | string, hasHeader?: boolean): ParsedCsv {
  const size = typeof input === 'string' ? Buffer.byteLength(input, 'utf8') : input.byteLength;
  if (size > MAX_BYTES) throw new CsvError('CSV_TOO_LARGE', 'Arquivo acima de 2 MB.');
  const { text, encoding } =
    typeof input === 'string' ? { text: stripBom(input), encoding: 'utf-8' as const } : decodeCsv(input);
  // Byte nulo = UTF-16 ou binário (o Postgres recusaria o texto): pedir CSV em UTF-8.
  if (text.includes(String.fromCharCode(0)))
    throw new CsvError('CSV_UNSUPPORTED_ENCODING', 'Salve a planilha como CSV UTF-8 (UTF-16 não é aceito).');
  const delimiter = detectDelimiter(text);
  const all = parseCsv(text, delimiter);
  const first = all[0];
  if (!first) throw new CsvError('CSV_EMPTY', 'Arquivo sem linhas.');
  const header = hasHeader ?? detectHeader(first.cells);
  const width = Math.max(...all.map((r) => r.cells.length));
  const columns = Array.from({ length: width }, (_, i) => (header && first.cells[i]) || `Coluna ${i + 1}`);
  const rows = header ? all.slice(1) : all;
  if (rows.length > MAX_ROWS) throw new CsvError('CSV_TOO_MANY_ROWS', `Mais de ${MAX_ROWS} linhas.`);
  return { encoding, delimiter, hasHeader: header, columns, rows };
}
