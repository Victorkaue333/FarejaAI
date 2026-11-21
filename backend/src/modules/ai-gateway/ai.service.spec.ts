import { describe, expect, it, vi } from 'vitest';

import type { Actor } from '../auth/auth.decorators';
import { AiEngineError } from './ai-engine.client';
import { AiService } from './ai.module';

const ORG = '00000000-0000-4000-8000-000000000001';
const actor = { organizationId: ORG, userId: 'u1', role: 'sales' } as unknown as Actor;

const classification = (signals: Record<string, boolean> = {}) => ({
  schema_version: '1',
  intent: 'QUESTION_SERVICE',
  intent_confidence: 0.92,
  objections: [],
  signals: { requests_human: false, opt_out: false, purchase_intent: false, ...signals },
  recommended_action: 'RESPOND',
  language: 'pt-BR',
});
const suggestion = () => ({
  schema_version: '1',
  text: 'Olá! Conte um pouco sobre o seu negócio.',
  recommended_action: 'RESPOND',
  confidence: 0.9,
  citations: [],
  guardrail_flags: [],
  requires_human_review: false,
});

function setup(engine: { classify?: () => Promise<unknown>; suggestReply?: () => Promise<unknown> } = {}) {
  const db = {
    appSettings: { findUnique: vi.fn(async () => null) },
    agentConfig: { findFirst: vi.fn(async () => null) },
    aiRun: { create: vi.fn(), findMany: vi.fn(async () => []), aggregate: vi.fn() },
    trainingScenario: { findMany: vi.fn(async () => []), createMany: vi.fn() },
  };
  const client = {
    classify: vi.fn(engine.classify ?? (async () => classification())),
    suggestReply: vi.fn(engine.suggestReply ?? (async () => suggestion())),
  };
  const svc = new AiService(
    db as never,
    client as never,
    {} as never,
    {} as never,
    { AI_CONFIDENCE_THRESHOLD_DEFAULT: 0.7 } as never,
  );
  return { svc, db, client };
}

describe('AiService.simulateMessage (laboratório)', () => {
  it('classifica, sugere e decide WAIT com rascunho (resposta automática sempre desligada); nada é gravado', async () => {
    const { svc, db, client } = setup();
    const r = await svc.simulateMessage(actor, 'Vocês fazem site para barbearia?');
    expect(r).toMatchObject({ decision: 'WAIT', decision_rule: 7, ai_available: true, config_version: null });
    expect(r.suggestion?.text).toContain('negócio');
    expect(client.classify).toHaveBeenCalledOnce();
    expect(client.suggestReply).toHaveBeenCalledOnce();
    expect(db.aiRun.create).not.toHaveBeenCalled();
  });

  it('pedido de opt-out: o detector decide STOP antes da IA', async () => {
    const { svc, client } = setup();
    const r = await svc.simulateMessage(actor, 'Não quero mais receber mensagens de vocês');
    expect(r).toMatchObject({ decision: 'STOP', decision_rule: 1 });
    expect(client.classify).not.toHaveBeenCalled();
  });

  it('pedido de humano: HANDOFF sem pedir rascunho', async () => {
    const { svc, client } = setup({ classify: async () => classification({ requests_human: true }) });
    const r = await svc.simulateMessage(actor, 'Quero falar com uma pessoa');
    expect(r).toMatchObject({ decision: 'HANDOFF', decision_rule: 3, ai_available: true });
    expect(client.suggestReply).not.toHaveBeenCalled();
  });

  it('engine fora: 200 com ai_available false e HANDOFF (regra 4), nunca erro', async () => {
    const { svc } = setup({
      classify: async () => {
        throw new AiEngineError('unavailable', 'timeout');
      },
    });
    const r = await svc.simulateMessage(actor, 'Quanto custa?');
    expect(r).toMatchObject({ decision: 'HANDOFF', decision_rule: 4, ai_available: false });
    expect(r.classification).toBeUndefined();
  });
});

describe('AiService.listScenarios', () => {
  it('último resultado = execução mais recente que incluiu o cenário', async () => {
    const { svc, db } = setup();
    db.trainingScenario.findMany.mockResolvedValue([
      { id: 's1', name: 'crítico: opt-out', isCritical: true, expectedAction: 'STOP' },
      { id: 's2', name: 'preço', isCritical: false, expectedAction: 'WAIT' },
      { id: 's3', name: 'nunca rodou', isCritical: false, expectedAction: 'RESPOND' },
    ] as never);
    db.aiRun.findMany.mockResolvedValue([
      { output: { results: [{ scenario_id: 's1', passed: false }] }, createdAt: new Date('2026-11-21T10:00:00Z') },
      {
        output: {
          results: [
            { scenario_id: 's1', passed: true },
            { scenario_id: 's2', passed: true },
          ],
        },
        createdAt: new Date('2026-11-20T10:00:00Z'),
      },
    ] as never);
    const { items } = await svc.listScenarios(actor);
    expect(items.map((s) => [s.id, s.last_result, s.last_run_at])).toEqual([
      ['s1', 'FAIL', '2026-11-21T10:00:00.000Z'],
      ['s2', 'PASS', '2026-11-20T10:00:00.000Z'],
      ['s3', null, null],
    ]);
  });
});

describe('AiService.ensureCriticalScenarios', () => {
  it('sem cenário crítico, semeia o conjunto padrão', async () => {
    const { svc, db } = setup();
    db.trainingScenario.findMany
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }, { id: 'c' }] as never);
    expect(await svc.ensureCriticalScenarios(ORG)).toEqual(['a', 'b', 'c']);
    expect(db.trainingScenario.createMany).toHaveBeenCalledOnce();
  });
});
