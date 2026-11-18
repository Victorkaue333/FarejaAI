import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { CommercialCatalogV2Z } from '../conversations/commercial-guardrails';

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
