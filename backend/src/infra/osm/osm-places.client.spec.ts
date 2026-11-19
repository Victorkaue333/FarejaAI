import { describe, expect, it } from 'vitest';

import { isSocialOnly } from '../../modules/prospecting/prospecting.rules';
import { placesClientFor } from '../../modules/prospecting/prospecting.module';
import { PlacesApiError } from '../google-places/places.client';
import {
  buildOverpassQuery,
  isOsmPlace,
  OSM_USER_AGENT,
  OsmPlacesClient,
  osmToPlace,
  overpassLiteral,
  segmentRule,
} from './osm-places.client';

/** Nenhuma chamada real: fetch é sempre substituído. */
function mockFetch(responses: ({ status: number; body: unknown } | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = ((url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = responses.shift() ?? { status: 200, body: { elements: [] } };
    if (r instanceof Error) return Promise.reject(r);
    return Promise.resolve(new Response(JSON.stringify(r.body), { status: r.status }));
  }) as unknown as typeof fetch;
  return { fn, calls };
}
const header = (init: RequestInit, name: string) => (init.headers as Record<string, string>)[name];
const BH = { lat: -19.92, lng: -43.94 };

describe('segmento → tags OSM', () => {
  it.each([
    ['Restaurantes', 'restaurante'],
    ['padaria', 'padaria'],
    ['Clínica Odontológica', 'dentista'],
    ['DENTISTAS', 'dentista'],
    ['Harmonização facial', 'estética'],
    ['clínica de estética', 'estética'],
    ['Estética automotiva', 'estética automotiva'],
    ['clínica veterinária', 'veterinário'],
    ['Clínicas médicas', 'clínica médica'],
    ['fisioterapia', 'fisioterapia'],
    ['Psicólogo', 'psicologia'],
    ['advogados', 'advocacia'],
    ['escritório de contabilidade', 'contabilidade'],
    ['Imobiliárias', 'imobiliária'],
    ['arquitetos', 'arquitetura'],
    ['design de interiores', 'design de interiores'],
    ['energia solar', 'energia solar'],
    ['construtora', 'construtora'],
    ['material de construção', 'materiais de construção'],
    ['marcenaria', 'reformas e marcenaria'],
    ['Oficina mecânica', 'oficina mecânica'],
    ['auto center', 'oficina mecânica'],
    ['funilaria', 'funilaria'],
    ['Studio de pilates', 'academia e pilates'],
    ['escola de idiomas', 'escola e curso'],
    ['salão de festas', 'buffet e eventos'],
    ['Salões de beleza', 'salão de beleza'],
    ['Barbearias', 'barbearia'],
    ['pousadas', 'hotel e pousada'],
    ['Pet shops', 'pet shop'],
    ['bares', 'bar'],
  ])('%s → %s', (segment, label) => {
    expect(segmentRule(segment)?.label).toBe(label);
  });

  // Cópia dos nichos sugeridos no frontend (frontend/src/features/prospeccao/lib/niches.ts): todos caem numa regra.
  it.each([
    ['Clínica odontológica', 'dentista'],
    ['Estética e harmonização facial', 'estética'],
    ['Clínica médica', 'clínica médica'],
    ['Fisioterapia', 'fisioterapia'],
    ['Psicologia', 'psicologia'],
    ['Advocacia', 'advocacia'],
    ['Contabilidade', 'contabilidade'],
    ['Imobiliária', 'imobiliária'],
    ['Arquitetura', 'arquitetura'],
    ['Design de interiores', 'design de interiores'],
    ['Energia solar', 'energia solar'],
    ['Construtora', 'construtora'],
    ['Reformas e marcenaria', 'reformas e marcenaria'],
    ['Oficina mecânica', 'oficina mecânica'],
    ['Funilaria e pintura', 'funilaria'],
    ['Estética automotiva', 'estética automotiva'],
    ['Pilates e academia', 'academia e pilates'],
    ['Escola e curso', 'escola e curso'],
    ['Buffet e eventos', 'buffet e eventos'],
    ['Pousada e hotel', 'hotel e pousada'],
    ['Clínica veterinária', 'veterinário'],
    ['Pet shop', 'pet shop'],
    ['Restaurante', 'restaurante'],
    ['Pizzaria', 'pizzaria'],
    ['Lanchonete', 'lanchonete'],
    ['Cafeteria', 'cafeteria'],
    ['Bar', 'bar'],
    ['Padaria', 'padaria'],
    ['Confeitaria', 'confeitaria'],
    ['Barbearia', 'barbearia'],
    ['Salão de beleza', 'salão de beleza'],
    ['Farmácia', 'farmácia'],
    ['Ótica', 'ótica'],
    ['Loja de roupas', 'loja de roupas'],
    ['Mercado', 'mercado'],
    ['Floricultura', 'floricultura'],
    ['Açougue', 'açougue'],
    ['Sorveteria', 'sorveteria'],
    ['Autopeças', 'autopeças'],
    ['Lava-jato', 'lava-jato'],
    ['Materiais de construção', 'materiais de construção'],
  ])('nicho sugerido "%s" → %s', (segment, label) => {
    expect(segmentRule(segment)?.label).toBe(label);
  });

  it('consulta Overpass: nwr(around) com nome obrigatório e out center tags', () => {
    const q = buildOverpassQuery('Restaurantes', BH, 1500);
    expect(q).toContain('[out:json][timeout:60];');
    expect(q).toContain('nwr["amenity"="restaurant"]["name"](around:1500,-19.920000,-43.940000);');
    expect(q).toMatch(/out center tags \d+;$/);
  });

  it('segmento desconhecido → busca por nome restrita a tags de empresa, com limite, texto escapado', () => {
    const q = buildOverpassQuery('Tatuagem "x".*', BH, 1000);
    expect(segmentRule('Tatuagem')).toBeNull();
    expect(q).toContain(String.raw`nwr["name"~"Tatuagem \"x\"\\.\\*",i]["shop"](around:1000`);
    expect(q).toContain('["office"]');
    expect(q).toMatch(/out center tags 200;$/);
    // Aspas do usuário nunca fecham a string Overpass.
    expect(overpassLiteral('a"b\\c')).toBe('a\\"b\\\\\\\\c');
  });
});

describe('tags OSM → candidato', () => {
  it('node: nome, endereço montado, telefone (1º de vários), site com esquema, sem nota/avaliações/fotos', () => {
    const p = osmToPlace({
      type: 'node',
      id: 123,
      lat: -19.93,
      lon: -43.93,
      tags: {
        name: 'Restaurante Sabor',
        amenity: 'restaurant',
        'addr:street': 'Rua da Bahia',
        'addr:housenumber': '100',
        'addr:suburb': 'Centro',
        'addr:city': 'Belo Horizonte',
        'addr:state': 'MG',
        phone: '+55 31 3333-0000;+55 31 99999-0000',
        website: 'www.sabor.com.br',
      },
    });
    expect(p).toEqual({
      id: 'osm:node/123',
      displayName: 'Restaurante Sabor',
      formattedAddress: 'Rua da Bahia, 100 - Centro, Belo Horizonte - MG',
      location: { lat: -19.93, lng: -43.93 },
      types: ['restaurant'],
      businessStatus: null,
      websiteUri: 'https://www.sabor.com.br',
      nationalPhoneNumber: '+55 31 3333-0000',
      rating: null,
      userRatingCount: null,
      photoCount: null,
    });
    expect(isOsmPlace(p!.id)).toBe(true);
  });

  it('way usa o center; contact:whatsapp vira telefone; Instagram em handle vira URL "só rede social"', () => {
    const p = osmToPlace({
      type: 'way',
      id: 456,
      center: { lat: -19.9, lon: -43.9 },
      tags: {
        name: 'Barbearia X',
        shop: 'hairdresser',
        'contact:whatsapp': '+55 31 98888-7777',
        'contact:instagram': '@barbeariax',
      },
    });
    expect(p).toMatchObject({
      id: 'osm:way/456',
      location: { lat: -19.9, lng: -43.9 },
      nationalPhoneNumber: '+55 31 98888-7777',
      websiteUri: 'https://instagram.com/barbeariax',
    });
    expect(isSocialOnly(p!.websiteUri)).toBe(true);
    expect(osmToPlace({ type: 'node', id: 1, lat: 0, lon: 0, tags: { amenity: 'cafe' } })).toBeNull();
  });
});

describe('OsmPlacesClient (fetch mockado)', () => {
  const opts = (f: typeof fetch, extra = {}) => ({ fetch: f, sleep: () => Promise.resolve(), ...extra });

  it('busca: POST na Overpass com User-Agent genérico, segmento puro, ordena por distância, sem próxima página', async () => {
    const m = mockFetch([
      {
        status: 200,
        body: {
          elements: [
            { type: 'node', id: 2, lat: -19.95, lon: -43.94, tags: { name: 'Longe', amenity: 'restaurant' } },
            { type: 'node', id: 1, lat: -19.921, lon: -43.94, tags: { name: 'Perto', amenity: 'restaurant' } },
            { type: 'node', id: 1, lat: -19.921, lon: -43.94, tags: { name: 'Perto', amenity: 'restaurant' } },
          ],
        },
      },
    ]);
    const c = new OsmPlacesClient(opts(m.fn, { overpassUrl: 'https://overpass.example/api/interpreter' }));
    const page = await c.searchText({
      textQuery: 'Restaurantes em Belo Horizonte',
      segment: 'Restaurantes',
      bias: { ...BH, radiusM: 1500 },
    });
    expect(page.nextPageToken).toBeNull();
    expect(page.places.map((p) => p.displayName)).toEqual(['Perto', 'Longe']);
    const { url, init } = m.calls[0]!;
    expect(url).toBe('https://overpass.example/api/interpreter');
    expect(init.method).toBe('POST');
    expect(header(init, 'User-Agent')).toBe(OSM_USER_AGENT);
    expect(OSM_USER_AGENT).not.toMatch(/@/);
    expect(decodeURIComponent(String(init.body))).toContain('"amenity"="restaurant"');
  });

  it('sem centro (cidade não achada) não busca o país inteiro: erro claro, nenhuma chamada', async () => {
    const m = mockFetch([]);
    const c = new OsmPlacesClient(opts(m.fn));
    await expect(c.searchText({ textQuery: 'padaria em Xyz', bias: null })).rejects.toThrow(/cidade não localizada/);
    expect(m.calls).toHaveLength(0);
  });

  it.each([
    [429, /429: limite da API pública/],
    [504, /504: servidor sobrecarregado/],
    [502, /502: servidor sobrecarregado/],
  ])('Overpass %i → erro claro e uma única tentativa', async (status, msg) => {
    const m = mockFetch([{ status, body: {} }]);
    const c = new OsmPlacesClient(opts(m.fn));
    const err = await c
      .searchText({ textQuery: 'x', segment: 'padaria', bias: { ...BH, radiusM: 1000 } })
      .catch((e) => e);
    expect(err).toBeInstanceOf(PlacesApiError);
    expect(err.status).toBe(status);
    expect(err.message).toMatch(msg);
    expect(m.calls).toHaveLength(1);
  });

  it('Overpass 200 com remark de timeout → erro, não lista vazia silenciosa', async () => {
    const m = mockFetch([{ status: 200, body: { elements: [], remark: 'runtime error: Query timed out in "query"' } }]);
    const c = new OsmPlacesClient(opts(m.fn));
    await expect(c.searchText({ textQuery: 'x', segment: 'bar', bias: { ...BH, radiusM: 1000 } })).rejects.toThrow(
      /excedeu o tempo/,
    );
  });

  it('geocode: Nominatim jsonv2/countrycodes=br, cache por cidade (sem acento/caixa) e no máx. 1 req/s', async () => {
    const m = mockFetch([
      { status: 200, body: [{ lat: '-19.9227', lon: '-43.9451' }] },
      { status: 200, body: [{ lat: '-8.05', lon: '-34.9' }] },
    ]);
    let now = 10_000;
    const waits: number[] = [];
    const c = new OsmPlacesClient(
      opts(m.fn, {
        now: () => now,
        sleep: (ms: number) => {
          waits.push(ms);
          now += ms;
          return Promise.resolve();
        },
      }),
    );
    expect(await c.geocode('Belo Horizonte - MG')).toEqual({ lat: -19.9227, lng: -43.9451 });
    expect(await c.geocode('belo horizonte mg')).toEqual({ lat: -19.9227, lng: -43.9451 });
    expect(m.calls).toHaveLength(1);
    const url = new URL(m.calls[0]!.url);
    expect(url.origin + url.pathname).toBe('https://nominatim.openstreetmap.org/search');
    expect(url.searchParams.get('format')).toBe('jsonv2');
    expect(url.searchParams.get('countrycodes')).toBe('br');
    expect(header(m.calls[0]!.init, 'User-Agent')).toBe(OSM_USER_AGENT);
    expect(waits).toEqual([]);
    now += 200; // 2ª cidade 200 ms depois: espera o resto do segundo
    expect(await c.geocode('Recife')).toEqual({ lat: -8.05, lng: -34.9 });
    expect(waits).toEqual([800]);
  });

  it('geocode sem resultado → null (cacheado)', async () => {
    const m = mockFetch([{ status: 200, body: [] }]);
    const c = new OsmPlacesClient(opts(m.fn));
    expect(await c.geocode('Cidade Inexistente')).toBeNull();
    expect(await c.geocode('cidade inexistente')).toBeNull();
    expect(m.calls).toHaveLength(1);
  });

  it('details: consulta Overpass por id; id que não é OSM → null sem chamada', async () => {
    const m = mockFetch([
      {
        status: 200,
        body: {
          elements: [{ type: 'way', id: 9, center: { lat: 1, lon: 2 }, tags: { name: 'Pet Feliz', shop: 'pet' } }],
        },
      },
    ]);
    const c = new OsmPlacesClient(opts(m.fn));
    expect(await c.details('osm:way/9')).toMatchObject({ id: 'osm:way/9', displayName: 'Pet Feliz', rating: null });
    expect(decodeURIComponent(String(m.calls[0]!.init.body))).toContain('way(9);');
    expect(await c.details('ChIJ123')).toBeNull();
    expect(m.calls).toHaveLength(1);
  });
});

describe('escolha do provedor (PLACES_PROVIDER)', () => {
  const k = 'AIza-chave-falsa';
  it('osm ignora a chave do Google; ausente mantém a regra antiga; google continua exigindo a trava', () => {
    const osm = placesClientFor({
      PLACES_PROVIDER: 'osm',
      GOOGLE_PLACES_API_KEY: k,
      PLACES_REAL_CALLS_ENABLED: 'true',
    });
    expect(osm).toBeInstanceOf(OsmPlacesClient);
    expect(osm.source).toBe('openstreetmap');
    expect(placesClientFor({ GOOGLE_PLACES_API_KEY: undefined, PLACES_REAL_CALLS_ENABLED: 'false' }).source).toBe(
      'simulated_places',
    );
    expect(
      placesClientFor({ PLACES_PROVIDER: 'google', GOOGLE_PLACES_API_KEY: k, PLACES_REAL_CALLS_ENABLED: 'false' })
        .source,
    ).toBe('simulated_places');
    expect(
      placesClientFor({ PLACES_PROVIDER: 'google', GOOGLE_PLACES_API_KEY: k, PLACES_REAL_CALLS_ENABLED: 'true' })
        .source,
    ).toBe('google_places');
    expect(
      placesClientFor({ PLACES_PROVIDER: 'simulated', GOOGLE_PLACES_API_KEY: k, PLACES_REAL_CALLS_ENABLED: 'true' })
        .source,
    ).toBe('simulated_places');
  });
});
