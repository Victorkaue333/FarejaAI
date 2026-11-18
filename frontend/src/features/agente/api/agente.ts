import { fetchAll, parseWire, toKnowledgeDocument, wire } from '@/lib/api/adapters';
import { apiFetch } from '@/lib/api/client';
import type { AiStatus, SuggestionResult } from '@/lib/api/contracts';
import { mockDelay } from '@/lib/api/mock';
import { routeNotInContract } from '@/lib/api/pending';
import type { KnowledgeDocument, SimulationScenario } from '@/lib/api/provisional';
import { isMock } from '@/lib/env';
import { decideAction } from '../lib/decide-action';
import {
  mockAiStatus,
  mockEvaluationTrend,
  mockKnowledgeDocuments,
  mockPlaybook,
  mockScenarios,
  mockSimulationCases,
  type EvaluationPoint,
  type Playbook,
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

export type SimulationOutcome = { kind: 'result'; result: SuggestionResult } | { kind: 'queued' };

const normalize = (text: string) => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** POST /v1/ai/simulations (operationId runSimulations): 202, execução enfileirada.
 * O contrato ainda não define requestBody nem resultado. */
export async function runSimulations(): Promise<void> {
  await apiFetch<unknown>('/v1/ai/simulations', { method: 'POST' });
}

/**
 * Laboratório de conversa (FR-AI-005). Mock: classificação + sugestão fictícias e a decisão
 * que o backend tomaria. API: runSimulations() — a mensagem ainda não vai no corpo.
 */
export async function runSimulation(message: string): Promise<SimulationOutcome> {
  if (!isMock()) {
    await runSimulations();
    return { kind: 'queued' };
  }
  const text = normalize(message);
  const found =
    mockSimulationCases.find((c) => c.keywords.some((k) => text.includes(k))) ??
    mockSimulationCases[mockSimulationCases.length - 1]!;
  const { classification, suggestion } = found;
  return mockDelay(
    {
      kind: 'result',
      result: {
        classification,
        suggestion,
        decision: decideAction(classification, suggestion),
        ai_available: true,
      },
    },
    800,
  );
}

/** Cenários de regressão — sem rota no contrato. */
export async function listSimulationScenarios(): Promise<SimulationScenario[]> {
  if (isMock()) return mockDelay(mockScenarios);
  return routeNotInContract('A lista de cenários de regressão');
}

/** Histórico de avaliações — sem rota no contrato. */
export async function getEvaluationTrend(): Promise<EvaluationPoint[]> {
  if (isMock()) return mockDelay(mockEvaluationTrend);
  return routeNotInContract('O histórico de avaliações');
}

/** Conteúdo estruturado do playbook — sem rota no contrato (o documento vive na base). */
export async function getPlaybook(): Promise<Playbook> {
  if (isMock()) return mockDelay(mockPlaybook);
  return routeNotInContract('O conteúdo estruturado do playbook');
}
