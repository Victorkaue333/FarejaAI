// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { mockClassifications, mockHandoffs, mockSuggestions } from './conversas';

const load = (name: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), '../docs/contracts/schemas', name), 'utf8'));

/** Troca `$ref` para arquivos irmãos pelo conteúdo do arquivo (z.fromJSONSchema não lê arquivos). */
function inline(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(inline);
  if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if (typeof obj.$ref === 'string' && obj.$ref.endsWith('.schema.json')) {
      const ref = load(obj.$ref);
      delete ref.$schema;
      delete ref.$id;
      return inline(ref);
    }
    return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, inline(v)]));
  }
  return node;
}

const schema = (name: string) =>
  z.fromJSONSchema(inline(load(name)) as Parameters<typeof z.fromJSONSchema>[0]);

describe('fixtures de conversas × JSON Schemas de contrato', () => {
  it.each([
    ['AIClassification.schema.json', mockClassifications],
    ['SuggestedReply.schema.json', mockSuggestions],
    ['HumanHandoff.schema.json', mockHandoffs],
  ] as const)('%s', (name, fixtures) => {
    const s = schema(name);
    for (const f of fixtures) expect(s.safeParse(f).error).toBeUndefined();
  });

  it('o validador é estrito (rejeita campo fora do contrato, como "sentiment")', () => {
    const s = schema('AIClassification.schema.json');
    expect(s.safeParse({ ...mockClassifications[0], sentiment: 'POSITIVE' }).success).toBe(false);
    expect(s.safeParse({ ...mockClassifications[0], run_id: 'run-1' }).success).toBe(false);
  });

  it('nenhuma sugestão afirma preço em reais', () => {
    for (const s of mockSuggestions) expect(s.text).not.toMatch(/R\$\s?\d/);
  });
});
