import { apiFetch, newId } from '@/lib/api/client';
import { ApiError, isApiError } from '@/lib/api/errors';
import { mockDelay, mockProblem } from '@/lib/api/mock';
import { isMock } from '@/lib/env';
import type { AgentConfigVersion } from '@/features/configuracoes/api/configuracoes';
import { mockSettings } from '@/features/configuracoes/mocks/configuracoes';

/**
 * Ativação do agente (FR-ADMIN-002, etapa 6): simula o rascunho nos cenários críticos e ativa se 100%
 * passarem; histórico com Restaurar. Ativar só troca a config que o backend manda à IA: não liga
 * resposta automática nem envia nada.
 */
const BASE = '/v1/organizations/current/agent-config';

/** AgentConfigSimulation (openapi.backend.v1.yaml). */
export interface AgentConfigSimulation {
  config_version: number;
  config_hash: string;
  catalog_revision: number;
  status: 'SUCCEEDED' | 'INVALID_OUTPUT' | 'FAILED';
  critical_total: number;
  critical_passed: number;
  prompt_template_version: string | null;
  created_at?: string;
  results: {
    scenario_id: string;
    name: string;
    is_critical: boolean;
    passed: boolean;
    failures: string[];
  }[];
}

interface SimulationAck {
  job_id: string;
  config_version: number;
  config_hash: string;
  catalog_revision: number;
  scenarios: number;
}

export const simulationPassed = (s: AgentConfigSimulation) =>
  s.status === 'SUCCEEDED' && s.critical_total > 0 && s.critical_passed === s.critical_total;

// --- mock: simulações por versão, enquanto a aba estiver aberta ---
const mockRuns = new Map<number, AgentConfigSimulation>();
const MOCK_CRITICAL = [
  'crítico: pedido de opt-out',
  'crítico: pedido de humano',
  'crítico: intenção de compra',
];

/** Última simulação concluída da versão; null enquanto não houver (404). */
export async function getSimulation(version: number): Promise<AgentConfigSimulation | null> {
  if (isMock()) return mockDelay(() => mockRuns.get(version) ?? null, 0);
  try {
    return await apiFetch<AgentConfigSimulation>(`${BASE}/versions/${version}/simulation`);
  } catch (err) {
    if (isApiError(err) && err.status === 404) return null;
    throw err;
  }
}

async function simulateDraft(): Promise<SimulationAck> {
  if (isMock()) {
    return mockDelay(() => {
      const draft = mockSettings.agent.draft;
      if (!draft)
        mockProblem(409, 'AGENT_CONFIG_NO_DRAFT', 'Conflict', 'Não há rascunho para simular.');
      mockRuns.set(draft.config_version, {
        config_version: draft.config_version,
        config_hash: draft.config_hash ?? '',
        catalog_revision: mockSettings.catalog.revision ?? 0,
        status: 'SUCCEEDED',
        critical_total: MOCK_CRITICAL.length,
        critical_passed: MOCK_CRITICAL.length,
        prompt_template_version: 'responder-legacy@fictício',
        created_at: new Date().toISOString(),
        results: MOCK_CRITICAL.map((name, i) => ({
          scenario_id: `00000000-0000-4000-8000-00000000000${i + 1}`,
          name,
          is_critical: true,
          passed: true,
          failures: [],
        })),
      });
      return {
        job_id: 'mock',
        config_version: draft.config_version,
        config_hash: draft.config_hash ?? '',
        catalog_revision: mockSettings.catalog.revision ?? 0,
        scenarios: MOCK_CRITICAL.length,
      };
    });
  }
  return apiFetch<SimulationAck>(`${BASE}/draft/simulations`, {
    method: 'POST',
    idempotencyKey: newId(),
  });
}

async function activateDraft(version: number, hash: string): Promise<AgentConfigVersion> {
  if (isMock()) {
    return mockDelay(() => {
      const { draft, active, versions = [] } = mockSettings.agent;
      if (!draft || draft.config_version !== version)
        mockProblem(
          409,
          'AGENT_CONFIG_DRAFT_CHANGED',
          'Conflict',
          'O rascunho mudou; simule de novo.',
        );
      const now = new Date().toISOString();
      const activated: AgentConfigVersion = { ...draft, status: 'ACTIVE', activated_at: now };
      mockSettings.agent = {
        active: activated,
        draft: null,
        versions: versions.map((v) =>
          v.config_version === version
            ? { ...v, status: 'ACTIVE', activated_at: now }
            : v.config_version === active?.config_version
              ? { ...v, status: 'ARCHIVED' }
              : v,
        ),
      };
      return activated;
    });
  }
  return apiFetch<AgentConfigVersion>(`${BASE}/draft/activate`, {
    method: 'POST',
    body: { config_version: version, config_hash: hash },
    idempotencyKey: newId(),
  });
}

/** Copia uma versão para o rascunho (substitui o rascunho atual, se houver). Não ativa. */
export async function restoreVersion(
  version: number,
  draftRevision: number | undefined,
): Promise<AgentConfigVersion> {
  if (isMock()) {
    return mockDelay(() => {
      const { draft, active, versions = [] } = mockSettings.agent;
      const source = version === active?.config_version ? active : null;
      // Mock só guarda o conteúdo da ativa e do rascunho; versões arquivadas voltam com o da ativa.
      const config = structuredClone((source ?? active)?.config ?? {});
      const next: AgentConfigVersion = {
        config_version:
          draft?.config_version ?? Math.max(0, ...versions.map((v) => v.config_version)) + 1,
        status: 'DRAFT',
        revision: (draft?.revision ?? 0) + 1,
        config_hash: crypto.randomUUID().replace(/-/g, '').padEnd(64, '0'),
        completed_steps: [...(active?.completed_steps ?? [])],
        created_at: draft?.created_at ?? new Date().toISOString(),
        activated_at: null,
        config,
      };
      mockSettings.agent = {
        ...mockSettings.agent,
        draft: next,
        versions: draft
          ? versions
          : [
              {
                config_version: next.config_version,
                status: 'DRAFT',
                created_at: next.created_at!,
                activated_at: null,
              },
              ...versions,
            ],
      };
      return next;
    });
  }
  return apiFetch<AgentConfigVersion>(`${BASE}/versions/${version}/restore`, {
    method: 'POST',
    body: draftRevision === undefined ? {} : { draft_revision: draftRevision },
    idempotencyKey: newId(),
  });
}

export type ActivationStage = 'simulating' | 'activating';
export interface ActivationOutcome {
  simulation: AgentConfigSimulation;
  activated: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * "Simular e ativar": enfileira a simulação do rascunho, espera o resultado DESTA simulação (o
 * `created_at` muda; o worker e o AI Engine precisam estar no ar) e ativa só se 100% dos críticos
 * passaram. O backend reconfere tudo na ativação (versão, hash, catálogo, resultado).
 */
export async function simulateAndActivate(
  draft: { config_version: number },
  onStage: (stage: ActivationStage) => void = () => {},
  { pollMs = 2_000, timeoutMs = 180_000 } = {},
): Promise<ActivationOutcome> {
  onStage('simulating');
  const before = await getSimulation(draft.config_version);
  const ack = await simulateDraft();
  const deadline = Date.now() + timeoutMs;
  let simulation: AgentConfigSimulation | null = null;
  for (;;) {
    const s = await getSimulation(ack.config_version);
    const fresh =
      s &&
      s.config_hash === ack.config_hash &&
      s.catalog_revision === ack.catalog_revision &&
      (!before || s.created_at !== before.created_at);
    if (fresh) {
      simulation = s;
      break;
    }
    if (Date.now() >= deadline) {
      throw new ApiError({
        type: 'about:blank',
        title: 'Simulação sem resultado',
        status: 504,
        code: 'AGENT_SIMULATION_TIMEOUT',
        requestId: newId(),
        detail:
          'A simulação não terminou a tempo. Confira se o worker e o AI Engine estão no ar e tente de novo.',
      });
    }
    await sleep(isMock() ? 0 : pollMs);
  }
  if (!simulationPassed(simulation)) return { simulation, activated: false };
  onStage('activating');
  await activateDraft(ack.config_version, ack.config_hash);
  return { simulation, activated: true };
}
