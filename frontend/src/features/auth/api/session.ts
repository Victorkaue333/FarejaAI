import { parseWire, toSession, wire } from '@/lib/api/adapters';
import { apiFetch } from '@/lib/api/client';
import { mockDelay } from '@/lib/api/mock';
import type { Session } from '@/lib/api/provisional';
import { isMock } from '@/lib/env';
import { mockSession } from '../mocks/session';
import type { LoginInput } from '../schemas/login';

export async function getSession(): Promise<Session> {
  if (isMock()) return mockDelay(mockSession, 150);
  return toSession(
    parseWire(wire.session, await apiFetch<unknown>('/v1/auth/session'), 'A sessão'),
  );
}

export function login(input: LoginInput): Promise<void> {
  return isMock()
    ? mockDelay(undefined, 400)
    : apiFetch<void>('/v1/auth/login', { method: 'POST', body: input });
}

/** Login sem senha de desenvolvimento (rota só existe com o backend em NODE_ENV=development). */
export function devLogin(): Promise<void> {
  return isMock()
    ? mockDelay(undefined, 150)
    : apiFetch<void>('/v1/auth/dev-login', { method: 'POST' });
}

export function logout(): Promise<void> {
  return isMock()
    ? mockDelay(undefined, 150)
    : apiFetch<void>('/v1/auth/logout', { method: 'POST' });
}
