import type { ProblemDetails } from './contracts';
import { ApiError } from './errors';
import { newId } from './client';

/**
 * Latência simulada dos mocks, para que os estados de carregamento apareçam.
 * Passe uma função para ler o estado do mock no fim da espera: o TanStack Query reaproveita
 * uma busca em andamento quando a lista é invalidada, e um retrato tirado no início
 * esconderia o que uma mutação acabou de criar.
 */
export function mockDelay<T>(value: T | (() => T), ms = 350): Promise<T> {
  const wait = process.env.NODE_ENV === 'test' ? 0 : ms;
  const read = () => structuredClone(typeof value === 'function' ? (value as () => T)() : value);
  return new Promise((resolve) => setTimeout(() => resolve(read()), wait));
}

/** Mesmo erro que o cliente real lança, para o mock exercitar os caminhos de erro. */
export function mockProblem(status: number, code: string, title: string, detail?: string): never {
  const problem: ProblemDetails = {
    type: 'about:blank',
    title,
    status,
    code,
    requestId: newId(),
    detail,
  };
  throw new ApiError(problem);
}
