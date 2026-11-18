import type { Tx } from '../../infra/infra.module';

/** Templates próprios da marca (licença própria, revenda/modificação permitidas — FR-STUDIO-002, ADR-11 pendente). */
export const DEFAULT_TEMPLATES = [
  { slug: 'institucional-basico', name: 'Institucional básico (próprio)' },
  { slug: 'cardapio-digital', name: 'Cardápio digital (próprio)' },
  { slug: 'servicos-locais', name: 'Serviços locais (próprio)' },
] as const;

/** Idempotente: único (organization_id, slug). template_catalog é por organização. */
export function ensureDefaultTemplates(tx: Tx, organizationId: string) {
  return tx.templateCatalog.createMany({
    data: DEFAULT_TEMPLATES.map((t) => ({ organizationId, ...t, license: 'proprietary-fareja' })),
    skipDuplicates: true,
  });
}
