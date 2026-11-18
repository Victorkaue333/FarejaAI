import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { mockAiStatus, mockSimulationCases } from '@/features/agente/mocks/agente';
import {
  buildMockEstimate,
  mockCandidates,
  mockRequest,
  mockRun,
} from '@/features/prospeccao/mocks/prospecting';
import { LEAD_STATUSES } from './contracts';

/**
 * Fixtures de mock × contrato: valida contra os JSON Schemas de docs/contracts (fonte da
 * verdade), sem dependência extra (z.fromJSONSchema). Fixtures de Conversas são validadas
 * em src/features/conversas/mocks/conversas.test.ts.
 */
const DIR = join(__dirname, '../../../../docs/contracts/schemas');
type Json = Record<string, unknown>;
const load = (file: string) => JSON.parse(readFileSync(join(DIR, file), 'utf8')) as Json;

function inline(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(inline);
  if (node && typeof node === 'object') {
    const obj = node as Json;
    if (typeof obj.$ref === 'string' && obj.$ref.endsWith('.schema.json')) {
      const { $schema: _s, $id: _i, ...ref } = load(obj.$ref);
      const { $ref: _r, ...rest } = obj;
      return inline({ ...ref, ...rest });
    }
    return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, inline(v)]));
  }
  return node;
}

const schema = (file: string, def?: string) => {
  const { $schema: _s, $id: _i, ...root } = inline(load(file)) as Json;
  const target = def ? { ...((root.$defs as Json)[def] as Json), $defs: root.$defs } : root;
  return z.fromJSONSchema(target as Parameters<typeof z.fromJSONSchema>[0]);
};

function expectValid(validator: z.ZodType, value: unknown) {
  const result = validator.safeParse(value);
  expect(result.success, JSON.stringify(result.error?.issues, null, 1)).toBe(true);
}

describe('fixtures de mock seguem os contratos v1', () => {
  it('LeadCandidate', () => {
    const v = schema('LeadCandidate.schema.json');
    mockCandidates.forEach((c) => expectValid(v, c));
  });

  it('ProspectingSearch: request, estimate e run', () => {
    expectValid(schema('ProspectingSearch.schema.json', 'request'), mockRequest);
    expectValid(
      schema('ProspectingSearch.schema.json', 'estimate'),
      buildMockEstimate(mockRequest),
    );
    expectValid(schema('ProspectingSearch.schema.json', 'run'), mockRun);
  });

  it('AIClassification e SuggestedReply do laboratório do Agente', () => {
    const cls = schema('AIClassification.schema.json');
    const sug = schema('SuggestedReply.schema.json');
    mockSimulationCases.forEach((c) => {
      expectValid(cls, c.classification);
      expectValid(sug, c.suggestion);
    });
  });

  it('respostas reais do backend (__fixtures__/live) seguem os mesmos schemas', () => {
    const live = (file: string) =>
      JSON.parse(readFileSync(join(__dirname, '__fixtures__/live', file), 'utf8')) as Json;
    const candidate = schema('LeadCandidate.schema.json');
    for (const view of ['new', 'previous', 'uncertain']) {
      (live(`prospecting-candidates-${view}.json`).items as unknown[]).forEach((c) =>
        expectValid(candidate, c),
      );
    }
    const run = schema('ProspectingSearch.schema.json', 'run');
    expectValid(run, live('prospecting-search.json'));
    // A LISTA de buscas (sem schema de resposta no OpenAPI) traz `request` além dos campos de
    // `run` (additionalProperties: false); o resto de cada item segue o schema `run`.
    (live('prospecting-searches.json').items as Json[]).forEach(({ request, ...r }) => {
      expect(request).toBeTypeOf('object');
      expectValid(run, r);
    });
  });

  it('o validador recusa campo fora do contrato', () => {
    const v = schema('LeadCandidate.schema.json');
    expect(v.safeParse({ ...mockCandidates[0], sentiment: 'positivo' }).success).toBe(false);
  });

  it('LeadStatus do frontend é igual ao enum do contrato', () => {
    expect([...LEAD_STATUSES]).toEqual(load('LeadStatus.schema.json').enum);
  });

  it.each([
    ['mock', mockAiStatus as unknown as Json],
    [
      'resposta real',
      JSON.parse(readFileSync(join(__dirname, '__fixtures__/live/ai-status.json'), 'utf8')) as Json,
    ],
  ])('AiStatus (%s) usa só os valores do OpenAPI', (_, status) => {
    expect(['up', 'down']).toContain(status.engine);
    expect(['reachable', 'unreachable', 'unknown']).toContain(status.ollama);
    expect(['loaded', 'empty', 'error', 'unknown', undefined]).toContain(status.index);
    expect(Array.isArray(status.models ?? [])).toBe(true);
  });
});
