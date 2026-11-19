import { sanitizeContactName } from '../leads/lead-identity';
import { isSocialOnly, nameAddressKey, normalizeDomain, normalizePhone } from '../prospecting/prospecting.rules';
import type { CsvRow, ImportField, Mapping } from './csv';

/**
 * Regras puras de uma linha do CSV (FR-LEAD-006): validação, normalização e chaves de deduplicação.
 * Reaproveita as regras da prospecção (telefone E.164, domínio, rede social, chave nome+endereço).
 */

export type InvalidReason =
  'NAME_MISSING' | 'NO_CONTACT_OR_LOCATION' | 'PHONE_INVALID' | 'CNPJ_INVALID' | 'EMAIL_INVALID';

export interface ImportRow {
  line: number;
  name: string;
  /** Endereço composto (endereço, bairro, cidade, UF): exibição e chave nome+endereço. */
  address: string | null;
  category: string | null;
  phoneRaw: string | null;
  phone: string | null;
  email: string | null;
  cnpj: string | null;
  placeId: string | null;
  /** Site próprio; sem ele, o Instagram entra como link (sinal "só rede social"). */
  websiteUri: string | null;
  instagram: string | null;
  domain: string | null;
  hasWebsite: boolean;
  websiteIsSocialOnly: boolean;
  nak: string | null;
  notes: string | null;
}

/** CNPJ com dígitos verificadores válidos → 14 dígitos; senão null. */
export function normalizeCnpj(raw: string): string | null {
  const d = raw.replace(/\D/g, '');
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return null;
  const check = (len: number) => {
    const weights = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce((s, w, i) => s + w * Number(d[i]), 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return check(12) === Number(d[12]) && check(13) === Number(d[13]) ? d : null;
}

/**
 * Telefone BR → E.164 pela regra da prospecção (normalizePhone): só o primeiro número da célula, sem o 0
 * de tronco/DDI discado ("0 11 ...", "0055 ..."). Não insere nem remove o nono dígito.
 */
export function normalizeImportPhone(raw: string): string | null {
  const first = raw.split(/[/;|,]| e | ou /i).find((p) => /\d/.test(p)) ?? '';
  return normalizePhone(first.trim().replace(/^\+?0+/, ''));
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Marcadores de "vazio" comuns em exportações: tratados como célula vazia. */
const PLACEHOLDER =
  /^(-+|—|\.+|n\/?a|n\/?d|null|none|nenhum|nenhuma|sem|sem site|sem telefone|sem email|sem e-mail|não tem|nao tem|não possui|nao possui|não informado|nao informado)$/i;
const digitsOrNull = (v: string | null) => (v && /\d/.test(v) ? v : null);

/** Instagram como URL: "@perfil" ou "perfil" → https://instagram.com/perfil. */
function instagramUrl(raw: string): string {
  const v = raw.trim();
  if (/instagram\.com/i.test(v)) return /^https?:\/\//i.test(v) ? v : `https://${v.replace(/^\/+/, '')}`;
  return `https://instagram.com/${v.replace(/^@/, '')}`;
}

export function rowToImport(
  row: CsvRow,
  mapping: Mapping,
): { ok: true; row: ImportRow } | { ok: false; line: number; reason: InvalidReason } {
  const get = (f: ImportField) => {
    const i = mapping[f];
    const v = i == null ? '' : (row.cells[i] ?? '').trim();
    return v === '' || PLACEHOLDER.test(v) ? null : v;
  };
  const fail = (reason: InvalidReason) => ({ ok: false as const, line: row.line, reason });

  const name = sanitizeContactName(get('name'));
  if (!name) return fail('NAME_MISSING');
  // Célula sem nenhum dígito (ex.: "sem telefone") conta como vazia, não como inválida.
  const phoneRaw = digitsOrNull(get('phone'));
  const phone = phoneRaw ? normalizeImportPhone(phoneRaw) : null;
  if (phoneRaw && !phone) return fail('PHONE_INVALID');
  const cnpjRaw = digitsOrNull(get('cnpj'));
  const cnpj = cnpjRaw ? normalizeCnpj(cnpjRaw) : null;
  if (cnpjRaw && !cnpj) return fail('CNPJ_INVALID');
  const emailRaw = get('email');
  const email = emailRaw ? emailRaw.toLowerCase() : null;
  if (email && !EMAIL.test(email)) return fail('EMAIL_INVALID');

  const address =
    [get('address'), get('district'), get('city'), get('state')].filter((v): v is string => Boolean(v)).join(', ') ||
    null;
  // Site precisa ter cara de endereço (host com ponto); texto livre ("não tem") não vira "tem site".
  const siteRaw = get('website');
  const site = siteRaw && /^\S+\.\S+$/.test(siteRaw) ? siteRaw : null;
  const instagramRaw = get('instagram');
  const instagram = instagramRaw ? instagramUrl(instagramRaw) : null;
  const websiteUri = site ?? instagram;
  const placeId = get('place_id');
  if (!phone && !address && !websiteUri && !email && !cnpj && !placeId) return fail('NO_CONTACT_OR_LOCATION');

  return {
    ok: true,
    row: {
      line: row.line,
      name,
      address,
      category: get('category'),
      phoneRaw,
      phone,
      email,
      cnpj,
      placeId,
      websiteUri,
      instagram: site ? instagram : null,
      domain: normalizeDomain(site),
      hasWebsite: Boolean(websiteUri),
      websiteIsSocialOnly: isSocialOnly(websiteUri),
      nak: nameAddressKey(name, address),
      notes: get('notes'),
    },
  };
}

/** Chaves de duplicata dentro do arquivo: mesmas da regra global (place_id, CNPJ, domínio+telefone, nome+endereço). */
export function inFileKeys(r: ImportRow): string[] {
  const keys: string[] = [];
  if (r.placeId) keys.push(`place:${r.placeId}`);
  if (r.cnpj) keys.push(`cnpj:${r.cnpj}`);
  if (r.domain && r.phone) keys.push(`dp:${r.domain}|${r.phone}`);
  if (r.nak) keys.push(`nak:${r.nak}`);
  // Linha só com nome + telefone (sem endereço) também se repete em exportações.
  const np = r.phone ? nameAddressKey(r.name, r.phone) : null;
  if (np) keys.push(`np:${np}`);
  return keys;
}

/** Nota do lead com o que não tem coluna própria (dado do usuário, nunca vai para log). */
export function importNote(r: ImportRow): string | null {
  const parts = [
    r.email && `E-mail: ${r.email}`,
    r.instagram && `Instagram: ${r.instagram}`,
    r.notes && `Observação: ${r.notes}`,
  ].filter(Boolean);
  return parts.length ? `Importado de CSV.\n${parts.join('\n')}`.slice(0, 5000) : null;
}
