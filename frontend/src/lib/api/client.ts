import { API_URL } from '@/lib/env';
import type { ProblemDetails } from './contracts';
import { ApiError } from './errors';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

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
 * Chave do último envio sem resposta definitiva (rede caiu, 5xx, ainda em andamento), por
 * método + rota + corpo. Se o usuário tentar a MESMA ação de novo, a chave é reaproveitada:
 * se o primeiro envio chegou a valer, o backend devolve a mesma resposta em vez de repetir o
 * efeito (mensagem duplicada, contrato emitido duas vezes). Corpo diferente = ação nova.
 * Vale por 10 min: depois disso, repetir é intenção nova (o backend guarda o sucesso por 24 h e
 * devolveria a resposta antiga sem fazer nada).
 * shortcut: só em memória (some ao recarregar a página); guardar em sessionStorage se precisar.
 */
const pendingKeys = new Map<string, { key: string; at: number }>();
const PENDING_KEY_TTL_MS = 10 * 60_000;

/** Para onde voltar depois do login quando a sessão expira no meio do uso (FR-AUTH-001). */
export const RETURN_TO_KEY = 'fareja:return-to';

function rememberReturnPath() {
  try {
    const { pathname, search } = window.location;
    if (pathname !== '/login') sessionStorage.setItem(RETURN_TO_KEY, pathname + search);
  } catch {
    // sessionStorage bloqueado: o login volta para o painel.
  }
}

/** Rota guardada no 401; só caminho relativo do próprio app, nunca outro site. */
export function takeReturnPath(fallback = '/dashboard'): string {
  try {
    // Só lê: no StrictMode o login automático roda duas vezes; o 401 seguinte sobrescreve, sair apaga.
    const path = sessionStorage.getItem(RETURN_TO_KEY);
    if (path && /^\/(?![/\\])/.test(path) && !path.startsWith('/login')) return path;
  } catch {
    // sem sessionStorage: painel
  }
  return fallback;
}

export function forgetReturnPath() {
  try {
    sessionStorage.removeItem(RETURN_TO_KEY);
  } catch {
    // idem
  }
}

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
  const action =
    options.idempotencyKey && !form
      ? `${options.method ?? 'GET'} ${url.pathname}${url.search} ${JSON.stringify(options.body ?? null)}`
      : null;
  const pending = action ? pendingKeys.get(action) : undefined;
  const reuse = pending && Date.now() - pending.at < PENDING_KEY_TTL_MS;
  const idempotencyKey = (reuse && pending.key) || options.idempotencyKey;
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

  let response: Response;
  try {
    response = await fetch(url, {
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
  } catch (error) {
    if (action && idempotencyKey) pendingKeys.set(action, { key: idempotencyKey, at: Date.now() });
    throw error;
  }

  if (action && idempotencyKey) {
    // Só o sucesso encerra a ação. Erro não fica guardado no backend (common/idempotency.ts), então
    // reaproveitar a chave depois de um 4xx é inofensivo; depois de 5xx/409 em andamento, evita duplicar.
    if (response.ok) pendingKeys.delete(action);
    else pendingKeys.set(action, { key: idempotencyKey, at: Date.now() });
  }
  if (response.status === 401 && !/^\/v1\/auth\/(login|dev-login|logout)$/.test(url.pathname))
    rememberReturnPath();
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
