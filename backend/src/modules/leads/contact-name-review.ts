import {
  GENERIC_NAMES,
  NAME_SIMILARITY_MIN,
  NAME_STOPWORDS,
  SUSPICIOUS_NAME_PHRASES,
  SUSPICIOUS_NAME_TOKENS,
} from './suspicious-contact-names';

export type NameReviewReason =
  'NO_LETTERS' | 'TOO_SHORT' | 'URL' | 'PHONE_NUMBER' | 'GENERIC_PHRASE' | 'COMPANY_NAME_MISMATCH';

/** Minúsculas, sem acento, só letras/dígitos separados por um espaço. */
export function normalizeName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const STOP = new Set(NAME_STOPWORDS);
const tokens = (s: string) =>
  new Set(
    normalizeName(s)
      .split(' ')
      .filter((t) => t.length >= 2 && !STOP.has(t)),
  );

/**
 * Semelhança 0..1 entre dois nomes: sobreposição de palavras normalizadas sobre o conjunto menor
 * (coeficiente de overlap); 1 quando um nome, sem espaços, contém o outro ("PadariaBoa" × "Padaria Boa").
 */
export function nameSimilarity(a: string, b: string): number {
  const ca = normalizeName(a).replaceAll(' ', '');
  const cb = normalizeName(b).replaceAll(' ', '');
  if (Math.min(ca.length, cb.length) >= 4 && (ca.includes(cb) || cb.includes(ca))) return 1;
  const A = tokens(a);
  const B = tokens(b);
  if (A.size === 0 || B.size === 0) return 0;
  let common = 0;
  for (const t of A) if (B.has(t)) common++;
  return common / Math.min(A.size, B.size);
}

/** Motivos de suspeita do nome do contato no canal (vazio = não suspeito). Determinístico. */
export function suspiciousNameReasons(name: string): NameReviewReason[] {
  const letters = name.match(/\p{L}/gu)?.length ?? 0;
  if (letters === 0) return ['NO_LETTERS']; // vazio, só emoji/símbolos/dígitos
  const reasons: NameReviewReason[] = [];
  if (letters < 3) reasons.push('TOO_SHORT');
  if (/https?:\/\/|www\.|\b[\w-]+\.(com|net|org|br|me|ly|link)\b/i.test(name)) reasons.push('URL');
  if (/(?:\d[\s().+-]*){8,}/.test(name)) reasons.push('PHONE_NUMBER');
  const norm = normalizeName(name);
  const words = norm.split(' ');
  const padded = ` ${norm} `;
  if (
    GENERIC_NAMES.includes(norm) ||
    words.some((w) => SUSPICIOUS_NAME_TOKENS.includes(w)) ||
    SUSPICIOUS_NAME_PHRASES.some((p) => padded.includes(` ${p} `))
  )
    reasons.push('GENERIC_PHRASE');
  return reasons;
}

/**
 * ADR-04 (complemento 2): o nome do contato no canal é só sugestão. Pede confirmação humana quando é
 * suspeito ou, havendo nome da empresa (Google no prazo), quando é pouco parecido com ele.
 */
export function reviewContactName(
  contactName: string,
  companyName: string | null,
): { review: boolean; reasons: NameReviewReason[] } {
  const reasons = suspiciousNameReasons(contactName);
  if (companyName && nameSimilarity(contactName, companyName) < NAME_SIMILARITY_MIN)
    reasons.push('COMPANY_NAME_MISMATCH');
  return { review: reasons.length > 0, reasons };
}
