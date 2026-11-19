import { API_URL } from '@/lib/env';
import type { ProblemDetails } from './contracts';
import { ApiError } from './errors';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';

export interface RequestOptions {
  method?: Method;
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  /** Comandos com efeito externo (OpenAPI: parâmetro IdempotencyKey obrigatório). */
  idempotencyKey?: string;
  signal?: AbortSignal;
}

export const newId = () => crypto.randomUUID();

/**
 * Cliente HTTP do backend (openapi.backend.v1.yaml): sessão por cookie `fareja_session`
 * (credentials: 'include'), `X-Request-ID` em toda chamada, `Idempotency-Key` quando
 * informado e erros sempre convertidos em ApiError (ProblemDetails).
 */
export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const url = new URL(path, API_URL);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }

  const requestId = newId();
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Request-ID': requestId };
  // FormData (upload multipart): o navegador define Content-Type com o boundary.
  const form = options.body instanceof FormData;
  if (options.body !== undefined && !form) headers['Content-Type'] = 'application/json';
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;

  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers,
    credentials: 'include',
    body: form
      ? (options.body as FormData)
      : options.body === undefined
        ? undefined
        : JSON.stringify(options.body),
    signal: options.signal,
  });

  if (!response.ok) throw new ApiError(await readProblem(response, requestId));
  // 202/201/200 sem corpo são válidos em várias rotas do contrato (ex.: envio enfileirado).
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

async function readProblem(response: Response, requestId: string): Promise<ProblemDetails> {
  const fallback: ProblemDetails = {
    type: 'about:blank',
    title: response.statusText || 'Erro na requisição',
    status: response.status,
    code: 'HTTP_' + response.status,
    requestId,
  };
  try {
    const body = (await response.json()) as Partial<ProblemDetails>;
    return { ...fallback, ...body };
  } catch {
    return fallback;
  }
}
