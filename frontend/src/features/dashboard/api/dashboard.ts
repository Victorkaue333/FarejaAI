import { z } from 'zod';
import { parseWire, toAnalyticsSummary, wire } from '@/lib/api/adapters';
import { apiFetch } from '@/lib/api/client';
import { mockDelay } from '@/lib/api/mock';
import type { AnalyticsSummary, RecentActivity } from '@/lib/api/provisional';
import { isMock } from '@/lib/env';
import { mockActivities, mockSummary } from '../mocks/dashboard';

/** GET /v1/analytics/summary (FR-ANALYTICS-001). */
export async function getAnalyticsSummary(): Promise<AnalyticsSummary> {
  if (isMock()) return mockDelay(mockSummary);
  const raw = await apiFetch<unknown>('/v1/analytics/summary');
  return toAnalyticsSummary(parseWire(wire.analytics, raw, 'O resumo de métricas'));
}

const activitiesWire = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(['PROPOSAL', 'CONVERSATION', 'LEADS_FOUND', 'HOT', 'GOAL', 'CRM', 'CAMPAIGN']),
      title: z.string(),
      detail: z.string(),
      created_at: z.string(),
    }),
  ),
});

/** GET /v1/analytics/activities: últimas ações da organização (core.audit_log traduzido no backend). */
export async function listRecentActivities(): Promise<RecentActivity[]> {
  if (isMock()) return mockDelay(mockActivities);
  // Uma página curta: o card mostra só as mais recentes (sem fetchAll).
  const raw = await apiFetch<unknown>('/v1/analytics/activities', { query: { limit: 8 } });
  return parseWire(activitiesWire, raw, 'A lista de atividades recentes').items;
}
