/**
 * Dados da heurística "nome a confirmar" (ADR-04, complemento 2). Lista pequena de propósito: só marca
 * para revisão humana, nunca bloqueia nada. Valores já normalizados (minúsculas, sem acento), como
 * `normalizeName` produz. Ampliar aqui exige caso no contact-name-review.spec.ts.
 */

/** Palavra isolada típica de nome pessoal/religioso/afetivo de WhatsApp ("Deus é fiel", "Eu e amor", "Mãe"). */
export const SUSPICIOUS_NAME_TOKENS: readonly string[] = [
  'deus',
  'jesus',
  'cristo',
  'bencao',
  'abencoado',
  'abencoada',
  'gratidao',
  'amor',
  'mae',
  'mamae',
  'papai',
  'familia',
  'princesa',
];

/** Expressão (sequência de palavras) suspeita em qualquer posição do nome. */
export const SUSPICIOUS_NAME_PHRASES: readonly string[] = ['minha vida', 'meu mundo', 'eu e voce'];

/** Nome genérico que, sozinho, não identifica ninguém. */
export const GENERIC_NAMES: readonly string[] = [
  'cliente',
  'contato',
  'whatsapp',
  'usuario',
  'ocupado',
  'nao perturbe',
];

/** Palavras ignoradas na comparação com o nome da empresa (conectivos e sufixos societários). */
export const NAME_STOPWORDS: readonly string[] = [
  'de',
  'da',
  'do',
  'das',
  'dos',
  'e',
  'em',
  'ltda',
  'me',
  'eireli',
  'sa',
  'cia',
];

/** Sobreposição mínima de palavras (sobre o nome menor) para considerar o nome igual ao da empresa. */
export const NAME_SIMILARITY_MIN = 0.5;
