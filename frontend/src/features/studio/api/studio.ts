import {
  fetchAll,
  pageOf,
  parseWire,
  toStudioProject,
  toStudioTemplate,
  wire,
} from '@/lib/api/adapters';
import { apiFetch, newId } from '@/lib/api/client';
import { mockDelay, mockProblem } from '@/lib/api/mock';
import type { StudioProject, StudioTemplate } from '@/lib/api/provisional';
import { isMock } from '@/lib/env';
import { listOpportunities } from '@/features/crm/api/crm';
import { mockProjects, mockTemplates } from '../mocks/studio';
import type { CreateProjectInput } from '../schemas/project';

// Estado em memória do mock: projetos criados persistem enquanto a aba estiver aberta.
const store = {
  projects: structuredClone(mockProjects),
  byIdempotencyKey: new Map<string, StudioProject>(),
};

/** GET /v1/studio/templates?niche= (FR-STUDIO-002). */
export async function listStudioTemplates(niche?: string): Promise<StudioTemplate[]> {
  if (isMock()) return mockDelay(mockTemplates.filter((t) => !niche || t.niche === niche));
  // Rota sem paginação (TemplatesQuery só aceita niche).
  const raw = await apiFetch<unknown>('/v1/studio/templates', { query: { niche } });
  return parseWire(pageOf(wire.template), raw, 'O catálogo de templates').items.map(
    toStudioTemplate,
  );
}

/** GET /v1/studio/projects. */
export async function listStudioProjects(): Promise<StudioProject[]> {
  if (isMock()) return mockDelay(store.projects);
  return (await fetchAll('/v1/studio/projects', wire.project, 'Os projetos do Studio')).map(
    toStudioProject,
  );
}

/**
 * POST /v1/studio/projects com Idempotency-Key (FR-STUDIO-002). A oportunidade precisa estar
 * WON e ter no máximo um projeto; a mesma chave devolve o mesmo projeto.
 */
export async function createStudioProject(
  input: CreateProjectInput,
  idempotencyKey = newId(),
): Promise<StudioProject> {
  if (!isMock()) {
    const raw = await apiFetch<unknown>('/v1/studio/projects', {
      method: 'POST',
      body: input,
      idempotencyKey,
    });
    return toStudioProject(parseWire(wire.project, raw, 'O projeto criado'));
  }
  const replay = store.byIdempotencyKey.get(idempotencyKey);
  if (replay) return mockDelay(replay);

  // Lê o estado vivo do mock do CRM, para refletir transições feitas na sessão.
  const opportunity = (await listOpportunities()).find((o) => o.id === input.opportunity_id);
  if (!opportunity) {
    return mockProblem(
      404,
      'OPPORTUNITY_NOT_FOUND',
      'Oportunidade não encontrada',
      'A oportunidade escolhida não existe mais no CRM.',
    );
  }
  if (opportunity.lead.status !== 'WON') {
    return mockProblem(
      409,
      'OPPORTUNITY_NOT_WON',
      'Oportunidade ainda não ganha',
      `${opportunity.lead.company_name} ainda não está como Ganho no CRM. Só oportunidades ganhas viram projeto no Studio.`,
    );
  }
  if (!mockTemplates.some((t) => t.id === input.template_id)) {
    return mockProblem(
      422,
      'TEMPLATE_NOT_FOUND',
      'Template não encontrado',
      'Escolha um template da biblioteca.',
    );
  }
  if (store.projects.some((p) => p.opportunity_id === input.opportunity_id)) {
    return mockProblem(
      409,
      'PROJECT_ALREADY_EXISTS',
      'Projeto já existe',
      `${opportunity.lead.company_name} já tem um projeto no Studio. Abra o projeto existente em vez de criar outro.`,
    );
  }
  const project: StudioProject = {
    id: newId(),
    opportunity_id: input.opportunity_id,
    template_id: input.template_id,
    company_name: input.company_name.trim(),
    status: 'DRAFT',
    created_at: new Date().toISOString(),
  };
  store.projects = [project, ...store.projects];
  store.byIdempotencyKey.set(idempotencyKey, project);
  return mockDelay(project, 500);
}
