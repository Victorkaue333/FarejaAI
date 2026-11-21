import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api/errors';
import { simulateAndActivate, type AgentConfigSimulation } from './activation';

vi.mock('@/lib/env', async (orig) => ({
  ...(await orig<typeof import('@/lib/env')>()),
  DATA_SOURCE: 'api',
  isMock: () => false,
}));

const api = vi.hoisted(() => ({
  runs: [] as (AgentConfigSimulation | null)[],
  calls: [] as { path: string; method?: string; key?: string }[],
}));

vi.mock('@/lib/api/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/api/client')>()),
  apiFetch: vi.fn(async (path: string, opts?: { method?: string; idempotencyKey?: string }) => {
    api.calls.push({ path, method: opts?.method, key: opts?.idempotencyKey });
    if (path.endsWith('/simulation')) {
      const next = api.runs.length > 1 ? api.runs.shift()! : api.runs[0]!;
      if (!next)
        throw new ApiError({
          type: 'about:blank',
          title: 'Not Found',
          status: 404,
          code: 'NOT_FOUND',
          requestId: 'r',
        });
      return next;
    }
    if (path.endsWith('/draft/simulations'))
      return {
        job_id: '1',
        config_version: 2,
        config_hash: 'h2',
        catalog_revision: 1,
        scenarios: 3,
      };
    if (path.endsWith('/draft/activate')) return { config_version: 2, status: 'ACTIVE' };
    throw new Error(`rota inesperada: ${path}`);
  }),
}));

const run = (over: Partial<AgentConfigSimulation>): AgentConfigSimulation => ({
  config_version: 2,
  config_hash: 'h2',
  catalog_revision: 1,
  status: 'SUCCEEDED',
  critical_total: 3,
  critical_passed: 3,
  prompt_template_version: null,
  created_at: '2026-11-21T10:00:00.000Z',
  results: [],
  ...over,
});

beforeEach(() => {
  api.runs = [];
  api.calls = [];
});

describe('simulateAndActivate (modo API)', () => {
  it('ignora o resultado anterior da mesma versão e ativa quando a nova simulação passa', async () => {
    const old = run({ created_at: '2026-11-20T10:00:00.000Z' });
    api.runs = [old, old, run({})]; // antes, 1º poll (ainda o antigo), 2º poll (novo)
    const stages: string[] = [];
    const out = await simulateAndActivate({ config_version: 2 }, (s) => stages.push(s), {
      pollMs: 0,
    });
    expect(out.activated).toBe(true);
    expect(stages).toEqual(['simulating', 'activating']);
    const activate = api.calls.find((c) => c.path.endsWith('/draft/activate'))!;
    const simulate = api.calls.find((c) => c.path.endsWith('/draft/simulations'))!;
    expect(activate.key).toBeTruthy();
    expect(simulate.key).toBeTruthy();
    expect(activate.key).not.toBe(simulate.key);
  });

  it('não ativa quando um cenário crítico falha', async () => {
    api.runs = [null, run({ critical_passed: 2 })];
    const out = await simulateAndActivate({ config_version: 2 }, undefined, { pollMs: 0 });
    expect(out.activated).toBe(false);
    expect(api.calls.some((c) => c.path.endsWith('/draft/activate'))).toBe(false);
  });

  it('sem resultado no prazo: erro explicando worker/AI Engine', async () => {
    api.runs = [null];
    await expect(
      simulateAndActivate({ config_version: 2 }, undefined, { pollMs: 0, timeoutMs: 0 }),
    ).rejects.toThrow(/worker e o AI Engine/);
  });
});
