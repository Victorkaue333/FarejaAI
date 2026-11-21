/**
 * Reparo dos telefones gravados com o erro do DDD 55 (só desenvolvimento): antes da correção de normalizePhone,
 * "(55) 99123-4567" virava "+55991234567" (o DDD 55 era lido como DDI). Valor "+55" seguido de 8 ou 9 dígitos
 * nunca é número brasileiro válido (com DDI são 12 ou 13 dígitos), então é recalculado pela função corrigida.
 * Idempotente: o valor reparado tem 12/13 dígitos e não casa de novo. Imprime só contagens (nenhum número).
 *
 *   pnpm --dir backend run repair:phones
 *
 * Corrige prospecting.companies.normalized_phone e messaging.conversations.contact_address (menos os de origem
 * CHANNEL, que vieram do próprio canal e nunca passaram pela função). core.contact_suppressions não aceita UPDATE
 * (trigger): para o opt-out continuar valendo depois do reparo, cada supressão ativa com o número errado ganha uma
 * supressão nova com o número certo (só INSERT; a antiga fica). core.contact_permissions (append-only) só é contada:
 * a permissão vale por lead e canal, não pelo número.
 */
import { createPrismaClient } from '@fareja/database';

import { normalizePhone } from '../modules/prospecting/prospecting.rules';

const BROKEN = /^\+55\d{8,9}$/;

/** Valor gravado com o erro → valor correto; qualquer outro valor → null (não mexe). */
export const repairedPhone = (stored: string | null | undefined) =>
  stored && BROKEN.test(stored) ? normalizePhone(stored.slice(1)) : null;

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('repair:phones é só para desenvolvimento.');
  if (!process.env.DATABASE_URL) throw new Error('Defina DATABASE_URL no .env.');
  const db = createPrismaClient(process.env.DATABASE_URL);
  try {
    const out: string[] = [];
    const companies = await db.company.findMany({
      where: { normalizedPhone: { startsWith: '+55' } },
      select: { id: true, normalizedPhone: true },
    });
    let fixed = 0;
    for (const c of companies) {
      const phone = repairedPhone(c.normalizedPhone);
      if (!phone) continue;
      await db.company.update({ where: { id: c.id }, data: { normalizedPhone: phone } });
      fixed++;
    }
    out.push(`empresas: ${fixed} corrigidas`);

    const convs = await db.conversation.findMany({
      where: {
        contactAddress: { startsWith: '+55' },
        OR: [{ contactAddressSource: null }, { contactAddressSource: { not: 'CHANNEL' } }],
      },
      select: { id: true, contactAddress: true },
    });
    fixed = 0;
    for (const c of convs) {
      const address = repairedPhone(c.contactAddress);
      if (!address) continue;
      await db.conversation.update({ where: { id: c.id }, data: { contactAddress: address } });
      fixed++;
    }
    out.push(`conversas: ${fixed} corrigidas`);

    const suppressions = await db.contactSuppression.findMany({
      where: { normalizedContact: { startsWith: '+55' }, revokedAt: null },
    });
    fixed = 0;
    for (const s of suppressions) {
      const contact = repairedPhone(s.normalizedContact);
      if (!contact) continue;
      const exists = await db.contactSuppression.findFirst({
        where: { organizationId: s.organizationId, channel: s.channel, normalizedContact: contact, revokedAt: null },
        select: { id: true },
      });
      if (exists) continue;
      await db.contactSuppression.create({
        data: {
          organizationId: s.organizationId,
          channel: s.channel,
          normalizedContact: contact,
          companyId: s.companyId,
          leadId: s.leadId,
          source: s.source,
          reason: 'reparo do DDD 55 (cópia da supressão com o número errado)',
          createdByUserId: s.createdByUserId,
        },
      });
      fixed++;
    }
    out.push(`supressões: ${fixed} copiadas para o número certo`);
    const permissions = await db.contactPermission.findMany({
      where: { normalizedContact: { startsWith: '+55' } },
      select: { normalizedContact: true },
    });
    out.push(
      `permissões com o erro (não alteradas): ${permissions.filter((p) => repairedPhone(p.normalizedContact)).length}`,
    );
    for (const l of out) process.stdout.write(`repair:phones ${l}\n`);
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err: Error) => {
    process.stderr.write(`repair:phones falhou: ${err.message}\n`);
    process.exit(1);
  });
}
