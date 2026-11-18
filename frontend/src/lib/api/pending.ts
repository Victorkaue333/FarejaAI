import { newId } from './client';
import { ApiError } from './errors';

/**
 * Para telas cujo dado ainda não tem rota no openapi.backend.v1.yaml: no modo `api`
 * falhamos de forma explícita em vez de inventar uma rota ou cair no mock.
 */
export function routeNotInContract(what: string): Promise<never> {
  return Promise.reject(
    new ApiError({
      type: 'about:blank',
      title: 'Ainda não disponível',
      status: 501,
      code: 'ROUTE_NOT_IN_CONTRACT',
      requestId: newId(),
      // texto visível ao usuário: sem jargão interno (a rota pendente está no código ROUTE_NOT_IN_CONTRACT)
      detail: `${what} ainda não está disponível nesta versão.`,
    }),
  );
}
