import type { Channel } from '@fareja/database';

import type { Tx } from '../../infra/infra.module';

/**
 * Normaliza o endereço de contato para comparação com supressões/permissões.
 * Telefone (PHONE, WHATSAPP, SIMULATED) → E.164 com "+" (só dígitos); e-mail → minúsculo.
 * shortcut: não infere DDI (assume número já com código do país), trocar por libphonenumber com o canal real.
 */
export function normalizeContact(channel: Channel, raw: string): string {
  const v = raw.trim();
  if (channel === 'EMAIL') return v.toLowerCase();
  const digits = v.replace(/\D/g, '');
  return digits ? `+${digits}` : v;
}

/** Supressão ativa da empresa inteira ou do contato (canal + contato normalizado). */
export async function isSuppressed(
  tx: Tx,
  organizationId: string,
  target: { companyId?: string | null; leadId?: string | null; channel?: Channel; contact?: string | null },
): Promise<boolean> {
  const or: object[] = [];
  if (target.companyId) or.push({ companyId: target.companyId, normalizedContact: null });
  if (target.leadId) or.push({ leadId: target.leadId, normalizedContact: null });
  if (target.channel && target.contact) {
    or.push({ channel: target.channel, normalizedContact: normalizeContact(target.channel, target.contact) });
  }
  if (or.length === 0) return false;
  const hit = await tx.contactSuppression.findFirst({
    where: { organizationId, revokedAt: null, OR: or },
    select: { id: true },
  });
  return Boolean(hit);
}

/** Permissão válida = registro mais recente (lead, canal) GRANTED e não vencido (FR-COMP-001). */
export async function hasValidPermission(tx: Tx, organizationId: string, leadId: string, channel?: Channel) {
  const channels: Channel[] = channel ? [channel] : ['SIMULATED', 'WHATSAPP', 'EMAIL', 'PHONE'];
  for (const ch of channels) {
    const latest = await tx.contactPermission.findFirst({
      where: { organizationId, leadId, channel: ch },
      orderBy: { createdAt: 'desc' },
    });
    if (latest?.status === 'GRANTED' && (!latest.validUntil || latest.validUntil > new Date())) return true;
  }
  return false;
}
