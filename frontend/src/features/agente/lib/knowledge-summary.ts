import type { KnowledgeDocument } from '@/lib/api/provisional';

/**
 * GET /v1/knowledge/documents devolve uma linha por versão (mais recente primeiro). Para contar
 * documentos, fica só a versão mais alta de cada título + tipo.
 * shortcut: a chave real é `document_key`, que a tela ainda não recebe; trocar quando o adapter expuser.
 */
export function latestVersions(docs: KnowledgeDocument[]): KnowledgeDocument[] {
  const best = new Map<string, KnowledgeDocument>();
  for (const d of docs) {
    const key = `${d.kind}\u0000${d.title}`;
    const current = best.get(key);
    if (!current || d.version > current.version) best.set(key, d);
  }
  return [...best.values()];
}

export type CollectionStatus = KnowledgeDocument['index_status'];

export interface KnowledgeCollection {
  kind: KnowledgeDocument['kind'];
  count: number;
  /** Pior situação do grupo: erro > fila > indexado. */
  status: CollectionStatus;
}

const worst: CollectionStatus[] = ['FAILED', 'PENDING', 'INDEXED'];

/** Coleções = documentos agrupados por tipo, na ordem em que aparecem. */
export function collectionsByKind(docs: KnowledgeDocument[]): KnowledgeCollection[] {
  const groups = new Map<KnowledgeDocument['kind'], KnowledgeDocument[]>();
  for (const d of docs) groups.set(d.kind, [...(groups.get(d.kind) ?? []), d]);
  return [...groups].map(([kind, items]) => ({
    kind,
    count: items.length,
    status: worst.find((s) => items.some((d) => d.index_status === s))!,
  }));
}

/** Data mais recente entre as versões (é o created_at da versão, não a hora da indexação). */
export const lastUpdated = (docs: KnowledgeDocument[]) =>
  docs.reduce<string | null>((max, d) => (!max || d.updated_at > max ? d.updated_at : max), null);
