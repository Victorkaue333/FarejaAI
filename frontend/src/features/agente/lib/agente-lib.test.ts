import { describe, expect, it } from 'vitest';
import type { KnowledgeDocument } from '@/lib/api/provisional';
import { collectionsByKind, lastUpdated, latestVersions } from './knowledge-summary';
import { atLeast, permissionHint } from './permissions';

const doc = (over: Partial<KnowledgeDocument>): KnowledgeDocument => ({
  id: crypto.randomUUID(),
  title: 'FAQ',
  kind: 'FAQ',
  version: 1,
  index_status: 'INDEXED',
  updated_at: '2026-11-10T10:00:00.000Z',
  ...over,
});

describe('knowledge-summary', () => {
  it('conta só a última versão de cada documento', () => {
    const docs = [
      doc({ version: 2, index_status: 'PENDING', updated_at: '2026-11-12T10:00:00.000Z' }),
      doc({ version: 1 }),
      doc({ title: 'Política', kind: 'POLICY', index_status: 'FAILED' }),
    ];
    const latest = latestVersions(docs);
    expect(latest).toHaveLength(2);
    expect(latest.find((d) => d.kind === 'FAQ')?.version).toBe(2);
    expect(lastUpdated(docs)).toBe('2026-11-12T10:00:00.000Z');
    expect(lastUpdated([])).toBeNull();
  });

  it('agrupa por tipo com a pior situação do grupo', () => {
    const groups = collectionsByKind([
      doc({ title: 'A' }),
      doc({ title: 'B', index_status: 'PENDING' }),
      doc({ title: 'C', kind: 'SERVICE' }),
    ]);
    expect(groups).toEqual([
      { kind: 'FAQ', count: 2, status: 'PENDING' },
      { kind: 'SERVICE', count: 1, status: 'INDEXED' },
    ]);
  });
});

describe('permissions', () => {
  it('segue a ordem de papéis do backend', () => {
    expect(atLeast('owner', 'admin')).toBe(true);
    expect(atLeast('sales', 'admin')).toBe(false);
    expect(atLeast('sales', 'sales')).toBe(true);
    expect(atLeast('viewer', 'sales')).toBe(false);
  });

  it('explica o bloqueio sem liberar enquanto o papel é desconhecido', () => {
    expect(permissionHint('admin', 'admin')).toBeNull();
    expect(permissionHint('viewer', 'sales')).toBe(
      'Disponível só para vendas e administradores. Seu papel: Leitura.',
    );
    expect(permissionHint(undefined, 'admin')).toBe('Verificando seu papel…');
    expect(permissionHint(undefined, 'admin', true)).toMatch(/Não foi possível confirmar/);
  });
});
