import { describe, expect, it } from 'vitest';

import { runGridSearch } from '../../modules/prospecting/grid-search';
import { placesClientFor } from '../../modules/prospecting/prospecting.module';
import { FAKE_BUSINESSES, FakePlacesClient } from './fake-places.client';
import {
  DETAILS_FIELD_MASK,
  GEOCODE_FIELD_MASK,
  HttpPlacesClient,
  PlacesApiError,
  SEARCH_FIELD_MASK,
} from './places.client';

/** Nenhuma chamada real: fetch é sempre substituído (SDD §3.4, T-PROS-001). */
const KEY = 'chave-falsa-de-teste-123';
function mockFetch(responses: ({ status: number; body: unknown } | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = ((url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = responses.shift() ?? { status: 200, body: {} };
    if (r instanceof Error) return Promise.reject(r);
    return Promise.resolve(new Response(JSON.stringify(r.body), { status: r.status }));
  }) as unknown as typeof fetch;
  return { fn, calls };
}
const client = (f: typeof fetch) =>
  new HttpPlacesClient(KEY, { fetch: f, sleep: () => Promise.resolve(), attempts: 3 });
const header = (init: RequestInit, name: string) => (init.headers as Record<string, string>)[name];

describe('HttpPlacesClient (fetch mockado)', () => {
  it('busca: field mask só de mapa/lista, sem site/telefone/nota; locationBias limitado a 50 km; 20 por página', async () => {
    const m = mockFetch([
      {
        status: 200,
        body: {
          places: [{ id: 'abc', displayName: { text: 'Padaria' }, location: { latitude: -8, longitude: -34 } }],
          nextPageToken: 'tok2',
        },
      },
    ]);
    const page = await client(m.fn).searchText({
      textQuery: 'padaria em Recife',
      bias: { lat: -8, lng: -34, radiusM: 999_999 },
    });
    expect(page).toEqual({
      places: [
        {
          id: 'abc',
          displayName: 'Padaria',
          formattedAddress: null,
          location: { lat: -8, lng: -34 },
          types: [],
          businessStatus: null,
        },
      ],
      nextPageToken: 'tok2',
    });
    const { url, init } = m.calls[0]!;
    expect(url).toBe('https://places.googleapis.com/v1/places:searchText');
    const mask = header(init, 'X-Goog-FieldMask');
    expect(mask).toBe(SEARCH_FIELD_MASK.join(','));
    for (const f of ['websiteUri', 'nationalPhoneNumber', 'rating', 'userRatingCount', 'photos'])
      expect(mask).not.toContain(f);
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ textQuery: 'padaria em Recife', pageSize: 20, languageCode: 'pt-BR' });
    expect(body.locationBias.circle.radius).toBe(50_000);
    expect(header(init, 'X-Goog-Api-Key')).toBe(KEY);
  });
  it('details: mask sem prefixo "places." e com site, telefone, nota, avaliações e fotos', async () => {
    const m = mockFetch([
      {
        status: 200,
        body: {
          id: 'p 1',
          websiteUri: 'https://x.example',
          nationalPhoneNumber: '(81) 3333-4444',
          rating: 4.5,
          userRatingCount: 12,
          photos: [{}, {}, {}],
        },
      },
    ]);
    const d = await client(m.fn).details('p 1');
    expect(m.calls[0]!.url).toBe('https://places.googleapis.com/v1/places/p%201');
    expect(m.calls[0]!.init.method).toBe('GET');
    expect(header(m.calls[0]!.init, 'X-Goog-FieldMask')).toBe(DETAILS_FIELD_MASK.join(','));
    expect(DETAILS_FIELD_MASK.some((f) => f.startsWith('places.'))).toBe(false);
    expect(d).toMatchObject({ websiteUri: 'https://x.example', rating: 4.5, userRatingCount: 12, photoCount: 3 });
  });
  it('geocode: 1 resultado, só location', async () => {
    const m = mockFetch([{ status: 200, body: { places: [{ location: { latitude: -8.05, longitude: -34.9 } }] } }]);
    expect(await client(m.fn).geocode('Recife')).toEqual({ lat: -8.05, lng: -34.9 });
    expect(header(m.calls[0]!.init, 'X-Goog-FieldMask')).toBe(GEOCODE_FIELD_MASK.join(','));
    expect(JSON.parse(String(m.calls[0]!.init.body)).pageSize).toBe(1);
  });
  it('retenta 429/5xx/rede com backoff e desiste após 3 tentativas', async () => {
    const ok = mockFetch([
      { status: 503, body: {} },
      new TypeError('fetch failed'),
      { status: 200, body: { places: [] } },
    ]);
    expect((await client(ok.fn).searchText({ textQuery: 'x' })).places).toEqual([]);
    expect(ok.calls).toHaveLength(3);
    const fail = mockFetch([
      { status: 429, body: {} },
      { status: 429, body: {} },
      { status: 429, body: {} },
    ]);
    await expect(client(fail.fn).searchText({ textQuery: 'x' })).rejects.toBeInstanceOf(PlacesApiError);
    expect(fail.calls).toHaveLength(3);
  });
  it('page token ainda não pronto (400 com pageToken) é retentado; 400/403 comum não', async () => {
    const m = mockFetch([
      { status: 400, body: { error: { message: 'Invalid page token' } } },
      { status: 200, body: { places: [] } },
    ]);
    await client(m.fn).searchText({ textQuery: 'x', pageToken: 'tok' });
    expect(m.calls).toHaveLength(2);
    const f = mockFetch([{ status: 403, body: { error: { message: 'API key not valid' } } }]);
    await expect(client(f.fn).searchText({ textQuery: 'x' })).rejects.toThrow('Places API 403: API key not valid');
    expect(f.calls).toHaveLength(1);
  });
  it('a chave nunca aparece na mensagem de erro', async () => {
    const m = mockFetch([{ status: 400, body: { error: { message: `bad key ${KEY}` } } }]);
    const err = await client(m.fn)
      .searchText({ textQuery: 'x' })
      .catch((e: Error) => e);
    expect(String((err as Error).message)).not.toContain(KEY);
    expect((err as Error).message).toContain('[redacted]');
  });
  it('paginação na grade: pageToken repassado com a mesma mask/consulta; 1 reserva = 1 requisição HTTP; 403 no meio mantém parciais', async () => {
    const place = (id: string) => ({ id, displayName: { text: id } });
    // geocode, depois 7 pontos (1ª página) e só o 1º ponto tem 2ª página; a 2ª página falha com 403 (cota/chave).
    const m = mockFetch([
      { status: 200, body: { places: [{ location: { latitude: -8.05, longitude: -34.9 } }] } },
      { status: 200, body: { places: [place('a')], nextPageToken: 'tok-a' } },
      ...Array.from({ length: 6 }, (_, i) => ({ status: 200, body: { places: [place(`p${i}`)] } })),
      { status: 403, body: { error: { message: 'Quota exceeded for quota metric' } } },
    ]);
    let reserved = 0;
    const r = await runGridSearch(client(m.fn), { segment: 'padaria', city: 'Recife', radiusM: 3000 }, () => {
      reserved++;
      return Promise.resolve('ok');
    });
    expect(r.places.map((p) => p.id).sort()).toEqual(['a', 'p0', 'p1', 'p2', 'p3', 'p4', 'p5']);
    expect(r.error).toBe('Places API 403: Quota exceeded for quota metric');
    // Custo: cada requisição cobrável passou antes pela reserva (403 não é retentado).
    expect(m.calls).toHaveLength(9);
    expect(reserved).toBe(9);
    const second = m.calls[1]!;
    const paged = m.calls[8]!;
    expect(header(paged.init, 'X-Goog-FieldMask')).toBe(SEARCH_FIELD_MASK.join(','));
    const { pageToken, ...rest } = JSON.parse(String(paged.init.body));
    expect(pageToken).toBe('tok-a');
    expect(rest).toEqual(JSON.parse(String(second.init.body)));
  });
  it('429 persistente vira PlacesApiError(429) depois das tentativas (a execução fica FAILED com parciais)', async () => {
    const m = mockFetch([
      { status: 429, body: { error: { message: 'RESOURCE_EXHAUSTED' } } },
      { status: 429, body: { error: { message: 'RESOURCE_EXHAUSTED' } } },
      { status: 429, body: { error: { message: 'RESOURCE_EXHAUSTED' } } },
    ]);
    const err = await client(m.fn)
      .details('x')
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PlacesApiError);
    expect((err as PlacesApiError).status).toBe(429);
  });
  it('details 404 → null', async () => {
    const m = mockFetch([{ status: 404, body: { error: { message: 'not found' } } }]);
    expect(await client(m.fn).details('x')).toBeNull();
  });
});

describe('escolha do cliente (trava PLACES_REAL_CALLS_ENABLED)', () => {
  it('chave sozinha não liga a Places real; só chave + true', () => {
    const k = 'AIza-chave-falsa';
    expect(placesClientFor({ GOOGLE_PLACES_API_KEY: k, PLACES_REAL_CALLS_ENABLED: 'false' }).simulated).toBe(true);
    expect(placesClientFor({ GOOGLE_PLACES_API_KEY: '  ', PLACES_REAL_CALLS_ENABLED: 'true' }).simulated).toBe(true);
    expect(placesClientFor({ GOOGLE_PLACES_API_KEY: undefined, PLACES_REAL_CALLS_ENABLED: 'true' }).simulated).toBe(
      true,
    );
    expect(placesClientFor({ GOOGLE_PLACES_API_KEY: k, PLACES_REAL_CALLS_ENABLED: 'true' })).toBeInstanceOf(
      HttpPlacesClient,
    );
  });
});

describe('FakePlacesClient', () => {
  const fake = new FakePlacesClient();
  it('determinística e marcada como simulada (place_id sim_, nome "(fictícia)")', async () => {
    const a = await fake.searchText({ textQuery: 'padaria em Recife' });
    const b = await fake.searchText({ textQuery: 'Padaria em recife', bias: { lat: 0, lng: 0, radiusM: 1000 } });
    expect(a).toEqual(b);
    expect(fake.simulated).toBe(true);
    expect(a.places.length).toBeGreaterThan(0);
    for (const p of a.places) {
      expect(p.id).toMatch(/^sim_/);
      expect(p.displayName).toMatch(/\(fictícia\)$/);
    }
  });
  it('a mesma empresa aparece em dois nichos e em duas cidades', async () => {
    const ids = async (q: string) => (await fake.searchText({ textQuery: q })).places.map((p) => p.id);
    for (const q of ['padaria em Recife', 'confeitaria em Recife', 'padaria em Olinda'])
      expect(await ids(q)).toContain('sim_padaria_boa_massa');
  });
  it('segmento sem fixture gera 25 empresas em 2 páginas', async () => {
    const p1 = await fake.searchText({ textQuery: 'floricultura em Recife' });
    expect(p1.places).toHaveLength(20);
    const p2 = await fake.searchText({ textQuery: 'floricultura em Recife', pageToken: p1.nextPageToken });
    expect(p2).toMatchObject({ nextPageToken: null });
    expect(p2.places).toHaveLength(5);
    expect(await fake.details(p2.places[0]!.id)).toMatchObject({ id: p2.places[0]!.id });
  });
  it('fixtures têm nome+endereço repetido com place_id diferente e domínio+telefone repetidos', () => {
    const key = (b: (typeof FAKE_BUSINESSES)[number]) => `${b.name}|${b.address}`;
    expect(new Set(FAKE_BUSINESSES.map(key)).size).toBeLessThan(FAKE_BUSINESSES.length);
    expect(FAKE_BUSINESSES.filter((b) => b.website?.includes('petfeliz.example'))).toHaveLength(2);
  });
});
