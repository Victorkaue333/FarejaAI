import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from './client';
import { ApiError } from './errors';

afterEach(() => vi.unstubAllGlobals());

function stubFetch(response: Response) {
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('apiFetch (openapi.backend.v1.yaml)', () => {
  it('envia cookie de sessão, X-Request-ID e Idempotency-Key em comandos', async () => {
    const fetchMock = stubFetch(
      new Response(JSON.stringify({ created: 1, duplicates: 0 }), { status: 200 }),
    );
    const body = await apiFetch('/v1/prospecting/searches/r1/import', {
      method: 'POST',
      body: { place_ids: ['p1'] },
      idempotencyKey: 'chave-idempotente-1',
    });
    expect(body).toEqual({ created: 1, duplicates: 0 });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('http://localhost:3101/v1/prospecting/searches/r1/import');
    expect(init.credentials).toBe('include');
    expect(init.headers['X-Request-ID']).toMatch(/^[0-9a-f-]{36}$/);
    expect(init.headers['Idempotency-Key']).toBe('chave-idempotente-1');
    expect(init.body).toBe('{"place_ids":["p1"]}');
  });

  it('FormData (upload de CSV) vai como está, sem Content-Type JSON', async () => {
    const fetchMock = stubFetch(new Response('{}'));
    const form = new FormData();
    form.append('text', 'Nome;Telefone');
    await apiFetch('/v1/leads/imports/preview', { method: 'POST', body: form });
    const [, init] = fetchMock.mock.calls[0]!;
    expect(init.body).toBe(form);
    expect(init.headers['Content-Type']).toBeUndefined();
  });

  it('não envia Idempotency-Key em leitura e monta a query', async () => {
    const fetchMock = stubFetch(
      new Response('{"items":[],"counts":{"new":0,"previous":0,"uncertain":0}}'),
    );
    await apiFetch('/v1/prospecting/searches/r1/candidates', {
      query: { view: 'previous', cursor: undefined },
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain('view=previous');
    expect(String(url)).not.toContain('cursor');
    expect(init.headers['Idempotency-Key']).toBeUndefined();
  });

  it('aceita 202 sem corpo', async () => {
    stubFetch(new Response(null, { status: 202 }));
    await expect(apiFetch('/v1/ai/simulations', { method: 'POST' })).resolves.toBeUndefined();
  });

  it('converte problem+json em ApiError com code e requestId', async () => {
    stubFetch(
      new Response(
        JSON.stringify({
          type: 'about:blank',
          title: 'Transição inválida',
          status: 409,
          code: 'LEAD_TRANSITION_INVALID',
          requestId: 'req-1',
        }),
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      ),
    );
    const error = await apiFetch<never>('/v1/leads/x/transitions', {
      method: 'POST',
      body: { to: 'WON' },
    }).catch((e: ApiError) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(409);
    expect(error.code).toBe('LEAD_TRANSITION_INVALID');
    expect(error.problem.requestId).toBe('req-1');
  });

  it('erro sem corpo vira ApiError genérico', async () => {
    stubFetch(new Response('', { status: 503, statusText: 'Service Unavailable' }));
    const error = await apiFetch<never>('/v1/health').catch((e: ApiError) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('HTTP_503');
  });
});
