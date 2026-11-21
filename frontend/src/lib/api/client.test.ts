import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiFetch, forgetReturnPath, RETURN_TO_KEY, takeReturnPath } from './client';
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

describe('apiFetch: retentativa da mesma ação reaproveita a Idempotency-Key', () => {
  const send = (text: string, key: string) =>
    apiFetch('/v1/conversations/c1/messages', {
      method: 'POST',
      body: { text },
      idempotencyKey: key,
    });
  const keyOf = (fetchMock: ReturnType<typeof vi.fn>, call: number) =>
    (fetchMock.mock.calls[call]![1] as { headers: Record<string, string> }).headers[
      'Idempotency-Key'
    ];

  it('rede caiu: repetir o mesmo corpo usa a chave da tentativa anterior; sucesso libera', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response('{}', { status: 202 }))
      .mockResolvedValueOnce(new Response('{}', { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(send('Olá', 'chave-a-0001')).rejects.toBeInstanceOf(TypeError);
    await send('Olá', 'chave-b-0002');
    expect(keyOf(fetchMock, 1)).toBe('chave-a-0001');
    // depois do sucesso, o mesmo texto de novo é uma mensagem nova
    await send('Olá', 'chave-c-0003');
    expect(keyOf(fetchMock, 2)).toBe('chave-c-0003');
  });

  it('5xx guarda a chave; corpo diferente é ação nova', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 502 }))
      .mockResolvedValueOnce(new Response('{}', { status: 202 }))
      .mockResolvedValueOnce(new Response('{}', { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(send('Oi', 'chave-d-0004')).rejects.toBeInstanceOf(ApiError);
    await send('Oi, tudo bem?', 'chave-e-0005');
    expect(keyOf(fetchMock, 1)).toBe('chave-e-0005');
    await send('Oi', 'chave-f-0006');
    expect(keyOf(fetchMock, 2)).toBe('chave-d-0004');
  });

  it('depois de 10 min a mesma ação é intenção nova (chave nova)', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response('{}', { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(send('Bom dia', 'chave-g-0007')).rejects.toBeInstanceOf(TypeError);
    now.mockReturnValue(1_000_000 + 11 * 60_000);
    await send('Bom dia', 'chave-h-0008');
    expect(keyOf(fetchMock, 1)).toBe('chave-h-0008');
    now.mockRestore();
  });
});

describe('apiFetch: sessão expirada', () => {
  afterEach(() => sessionStorage.clear());

  it('401 (inclusive da sessão) guarda a rota atual para voltar depois do login', async () => {
    window.history.replaceState(null, '', '/documentos?kind=contract');
    stubFetch(new Response('', { status: 401 }));
    await expect(apiFetch('/v1/auth/session')).rejects.toBeInstanceOf(ApiError);
    expect(sessionStorage.getItem(RETURN_TO_KEY)).toBe('/documentos?kind=contract');
  });

  it('401 do próprio login não mexe no retorno', async () => {
    stubFetch(new Response('', { status: 401 }));
    await expect(apiFetch('/v1/auth/login', { method: 'POST' })).rejects.toBeInstanceOf(ApiError);
    expect(sessionStorage.getItem(RETURN_TO_KEY)).toBeNull();
  });

  it('takeReturnPath devolve a rota (sair apaga) e recusa endereço de outro site', () => {
    sessionStorage.setItem(RETURN_TO_KEY, '/crm?lead=1');
    expect(takeReturnPath()).toBe('/crm?lead=1');
    expect(takeReturnPath()).toBe('/crm?lead=1');
    forgetReturnPath();
    expect(takeReturnPath()).toBe('/dashboard');
    sessionStorage.setItem(RETURN_TO_KEY, '//evil.example');
    expect(takeReturnPath()).toBe('/dashboard');
  });
});
