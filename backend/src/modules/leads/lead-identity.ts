/**
 * Identidade exibida do lead (ADR-04, complementos de 2026-11-18): nome confirmado por um humano; senão,
 * nome da Google enquanto o conteúdo está no prazo; depois, o contato da conversa (nome/número que o
 * próprio cliente usa no canal); sem nenhum deles, `null` + 'unidentified' — nunca um nome inventado.
 */
export type IdentitySource = 'confirmed' | 'google_places' | 'conversation' | 'unidentified';

export const CONTACT_NAME_MAX = 120;

/**
 * Nome de contato vindo do canal (texto livre do cliente): sem caracteres de controle/formatação
 * (inclui quebras de linha e marcas bidi), espaços colapsados, até 120 code points. Vazio → null.
 * É só rótulo de exibição: nunca vai para prompt da IA nem para resumo de handoff.
 */
export function sanitizeContactName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const clean = raw
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const capped = [...clean].slice(0, CONTACT_NAME_MAX).join('').trim();
  return capped || null;
}

/** Número/endereço mascarado para exibição: só prefixo e últimos 4 (ex.: +55•••1234). */
export function maskAddress(address: string): string {
  return address.length > 8 ? `${address.slice(0, 3)}•••${address.slice(-4)}` : `•••${address.slice(-2)}`;
}

export function resolveLeadIdentity(
  confirmedName: string | null,
  googleName: string | null,
  contact: { name: string | null; address: string | null } | null,
): { display_name: string | null; identity_source: IdentitySource } {
  if (confirmedName) return { display_name: confirmedName, identity_source: 'confirmed' };
  if (googleName) return { display_name: googleName, identity_source: 'google_places' };
  if (contact?.name) return { display_name: contact.name, identity_source: 'conversation' };
  if (contact?.address) return { display_name: maskAddress(contact.address), identity_source: 'conversation' };
  return { display_name: null, identity_source: 'unidentified' };
}
