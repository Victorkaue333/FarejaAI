import { describe, expect, it } from 'vitest';
import { opportunityId } from '@/features/crm/mocks/leads';
import { isApiError } from '@/lib/api/errors';
import { createStudioProject } from './studio';

const input = (n: number) => ({
  opportunity_id: opportunityId(n),
  template_id: 'tpl-navalha',
  company_name: 'Empresa',
});

async function problemOf(promise: Promise<unknown>) {
  const error = await promise.catch((e: unknown) => e);
  if (!isApiError(error)) throw new Error('esperava ApiError');
  return error;
}

describe('createStudioProject (mock)', () => {
  it('recusa oportunidade que não está WON com 409', async () => {
    // Oportunidade 9 (PetAmigo) está em PROPOSAL.
    const error = await problemOf(createStudioProject(input(9)));
    expect(error.status).toBe(409);
    expect(error.code).toBe('OPPORTUNITY_NOT_WON');
  });

  it('recusa segundo projeto para a mesma oportunidade com 409', async () => {
    // Oportunidade 11 (TechMove) já tem o projeto sp-1.
    const error = await problemOf(createStudioProject(input(11)));
    expect(error.status).toBe(409);
    expect(error.code).toBe('PROJECT_ALREADY_EXISTS');
  });

  it('cria para oportunidade WON e a mesma chave devolve o mesmo projeto', async () => {
    const first = await createStudioProject(input(12), 'chave-idempotente-1');
    expect(first.status).toBe('DRAFT');
    const replay = await createStudioProject(input(12), 'chave-idempotente-1');
    expect(replay.id).toBe(first.id);
    const error = await problemOf(createStudioProject(input(12), 'chave-idempotente-2'));
    expect(error.code).toBe('PROJECT_ALREADY_EXISTS');
  });
});
