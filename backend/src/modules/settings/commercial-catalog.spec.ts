import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { CommercialCatalogV2Z } from '../conversations/commercial-guardrails';
import { CommercialCatalogService } from './commercial-catalog.module';

const file = JSON.parse(
  readFileSync(join(__dirname, '../../../../docs/contracts/schemas/CommercialCatalog.schema.json'), 'utf8'),
) as Record<string, unknown>;

/** Só a parte que valida: anotações (título, descrição, exemplos, readOnly) não mudam o que é aceito. */
const ANNOTATIONS = new Set(['$schema', '$id', 'title', 'description', 'examples', 'readOnly', '$comment']);
const strip = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(strip)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v)
            .filter(([k]) => !ANNOTATIONS.has(k))
            .map(([k, x]) => [k, strip(x)]),
        )
      : v;

describe('CommercialCatalog.schema.json × zod (fonte única do formato v2)', () => {
  it('o JSON Schema do contrato é exatamente o gerado do zod do backend', () => {
    expect(strip(file)).toEqual(strip(z.toJSONSchema(CommercialCatalogV2Z)));
  });

  it('os exemplos do contrato passam no zod', () => {
    for (const ex of file.examples as unknown[]) expect(CommercialCatalogV2Z.safeParse(ex).success).toBe(true);
  });
});

describe('PUT do catálogo: revisão enviada', () => {
  const actor = { organizationId: '00000000-0000-4000-8000-000000000001', userId: 'u1' } as never;
  const setup = () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      appSettings: {
        findUnique: vi.fn().mockResolvedValue({ id: 's1', serviceCatalog: { version: 2, revision: 3, services: [] } }),
        update: vi.fn().mockResolvedValue({}),
      },
    };
    const db = { $transaction: vi.fn((fn: (t: unknown) => unknown) => fn(tx)) };
    const audit = { record: vi.fn().mockResolvedValue(undefined) };
    return { tx, svc: new CommercialCatalogService(db as never, audit as never) };
  };

  it('diferente da atual → 409 CATALOG_REVISION_CONFLICT e nada é gravado', async () => {
    const { tx, svc } = setup();
    await expect(svc.put(actor, { version: 2, revision: 2, services: [] })).rejects.toMatchObject({
      status: 409,
      code: 'CATALOG_REVISION_CONFLICT',
    });
    expect(tx.appSettings.update).not.toHaveBeenCalled();
  });

  it('igual à atual ou ausente → grava a próxima', async () => {
    const { svc } = setup();
    expect((await svc.put(actor, { version: 2, revision: 3, services: [] })).revision).toBe(4);
    expect((await svc.put(actor, { version: 2, services: [] })).revision).toBe(4);
  });
});
