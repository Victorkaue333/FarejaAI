import { parseWire, toAnalyticsSummary, wire } from '@/lib/api/adapters';
import { apiFetch } from '@/lib/api/client';
import { mockDelay } from '@/lib/api/mock';
import { routeNotInContract } from '@/lib/api/pending';
import type { AnalyticsSummary, RecentActivity } from '@/lib/api/provisional';
import { isMock } from '@/lib/env';
import { mockActivities, mockSummary } from '../mocks/dashboard';

/** GET /v1/analytics/summary (FR-ANALYTICS-001). */
export async function getAnalyticsSummary(): Promise<AnalyticsSummary> {
  if (isMock()) return mockDelay(mockSummary);
  const raw = await apiFetch<unknown>('/v1/analytics/summary');
  return toAnalyticsSummary(parseWire(wire.analytics, raw, 'O resumo de métricas'));
}

/** Atividades recentes — sem rota no contrato v1 (derivaria de core.audit_log). */
export function listRecentActivities(): Promise<RecentActivity[]> {
  return isMock()
    ? mockDelay(mockActivities)
    : routeNotInContract('A lista de atividades recentes');
}
