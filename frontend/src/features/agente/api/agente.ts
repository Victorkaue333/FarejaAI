import { fetchAll, parseWire, toKnowledgeDocument, wire } from '@/lib/api/adapters';
import { apiFetch } from '@/lib/api/client';
import type { AiStatus, SuggestionResult } from '@/lib/api/contracts';
import { mockDelay } from '@/lib/api/mock';
import type { KnowledgeDocument, SimulationScenario } from '@/lib/api/provisional';
import { isMock } from '@/lib/env';
import { decideAction } from '../lib/decide-action';
import {
  mockAiStatus,
  mockKnowledgeDocuments,
  mockScenarios,
  mockSimulationCases,
} from '../mocks/agente';
import type { KnowledgeDocumentInput } from '../schemas/knowledge-document';

// Estado em memória do mock: uploads persistem enquanto a aba estiver aberta.
const store = { documents: structuredClone(mockKnowledgeDocuments) };

/** GET /v1/ai/status (FR-AI-001). */
export async function getAiStatus(): Promise<AiStatus> {
  if (isMock()) return mockDelay(mockAiStatus);
  return apiFetch<AiStatus>('/v1/ai/status');
}

/** POST /v1/ai/providers/test — testa o Ollama configurado no servidor; nunca envia URL. */
export async function testAiProvider(): Promise<{ message: string }> {
  if (isMock()) {
    await mockDelay(null, 600);
    return { message: 'Conexão com o Ollama respondeu (resultado fictício — modo demonstração).' };
  }
  await apiFetch<unknown>('/v1/ai/providers/test', { method: 'POST' });
  return { message: 'Teste concluído pelo servidor. Os cartões de status foram atualizados.' };
}

/** GET /v1/knowledge/documents (FR-AI-004). */
export async function listKnowledgeDocuments(): Promise<KnowledgeDocument[]> {
  if (isMock()) return mockDelay(store.documents);
  return (
    await fetchAll('/v1/knowledge/documents', wire.knowledgeDocument, 'A base de conhecimento')
  ).map(toKnowledgeDocument);
}

/** POST /v1/knowledge/documents — cria e envia para indexação (FR-AI-004). */
export async function uploadKnowledgeDocument(
  input: KnowledgeDocumentInput,
): Promise<KnowledgeDocument> {
  if (!isMock()) {
    // CreateBody do backend: o texto vai em `body` (o formulário chama de `content`).
    const raw = await apiFetch<unknown>('/v1/knowledge/documents', {
      method: 'POST',
      body: { title: input.title, kind: input.kind, body: input.content },
    });
    return toKnowledgeDocument(parseWire(wire.knowledgeDocument, raw, 'O documento enviado'));
  }
  const doc: KnowledgeDocument = {
    id: crypto.randomUUID(),
    title: input.title,
    kind: input.kind,
    version: 1,
    index_status: 'PENDING',
    updated_at: new Date().toISOString(),
  };
  store.documents = [doc, ...store.documents];
  return mockDelay(doc, 500);
}

const normalize = (text: string) => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * POST /v1/ai/simulations (runSimulations): enfileira os cenários de regressão da organização (sem
 * nenhum, o backend semeia os críticos padrão). O resultado aparece em GET /v1/ai/scenarios.
 */
export async function runRegression(): Promise<{ scenarios: number }> {
  if (isMock()) return mockDelay({ scenarios: mockScenarios.length });
  return apiFetch<{ scenarios: number }>('/v1/ai/simulations', { method: 'POST', body: {} });
}

/**
 * Laboratório de conversa (FR-AI-005): POST /v1/ai/simulations/message classifica e sugere a mensagem
 * digitada com o contexto ATIVO da organização. Não cria conversa nem envia nada. Mock: casos fictícios.
 */
export async function runSimulation(message: string): Promise<SuggestionResult> {
  if (!isMock()) {
    return apiFetch<SuggestionResult>('/v1/ai/simulations/message', {
      method: 'POST',
      body: { message },
    });
  }
  const text = normalize(message);
  const found =
    mockSimulationCases.find((c) => c.keywords.some((k) => text.includes(k))) ??
    mockSimulationCases[mockSimulationCases.length - 1]!;
  const { classification, suggestion } = found;
  return mockDelay(
    {
      classification,
      suggestion,
      decision: decideAction(classification, suggestion),
      ai_available: true,
    },
    800,
  );
}

interface ScenarioWire {
  id: string;
  name: string;
  is_critical: boolean;
  expected_action: SimulationScenario['expected_action'];
  last_result: SimulationScenario['last_result'];
}

/** GET /v1/ai/scenarios: cenários da organização com o último resultado. */
export async function listSimulationScenarios(): Promise<SimulationScenario[]> {
  if (isMock()) return mockDelay(mockScenarios);
  const { items } = await apiFetch<{ items: ScenarioWire[] }>('/v1/ai/scenarios');
  return items.map((s) => ({
    id: s.id,
    title: s.name,
    critical: s.is_critical,
    expected_action: s.expected_action,
    last_result: s.last_result,
  }));
}
