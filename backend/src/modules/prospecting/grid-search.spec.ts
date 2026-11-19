import { describe, expect, it } from 'vitest';

import type { PlacesClient, SearchTextRequest } from '../../infra/google-places/places.client';
import {
  buildGrid,
  estimateCost,
  MAX_CALLS_POSSIBLE,
  MAX_RESULTS,
  planCalls,
  type Reservation,
  runGridSearch,
} from './grid-search';

/** Golden congelado do legado (leads-google-automation/ai_engine/tests/fixtures/golden_legado.json → grid). */
const GRID_GOLDEN: Record<string, number[][]> = {
  '-23.55,-46.63,10000': [
    [-23.55, -46.63, 10000],
    [-23.55, -46.581003618423125, 5000],
    [-23.511101985097717, -46.60550180921157, 5000],
    [-23.511101985097717, -46.65449819078844, 5000],
    [-23.55, -46.67899638157688, 5000],
    [-23.588898014902284, -46.65449819078844, 5000],
    [-23.588898014902284, -46.60550180921157, 5000],
  ],
  '0.0,0.0,500': [
    [0.0, 0.0, 500],
    [0.0, 0.0022457779374775422, 1000],
    [0.0019449007451141722, 0.0011228889687387713, 1000],
    [0.0019449007451141725, -0.0011228889687387707, 1000],
    [2.7502847627276166e-19, -0.0022457779374775422, 1000],
    [-0.001944900745114172, -0.0011228889687387722, 1000],
    [-0.0019449007451141722, 0.0011228889687387713, 1000],
  ],
  '60.0,10.0,50000': [
    [60.0, 10.0, 50000],
    [60.0, 10.449155587495508, 25000],
    [60.194490074511414, 10.224577793747754, 25000],
    [60.194490074511414, 9.775422206252246, 25000],
    [60.0, 9.550844412504492, 25000],
    [59.805509925488586, 9.775422206252246, 25000],
    [59.805509925488586, 10.224577793747754, 25000],
  ],
  '-8.28,-35.97,3000': [
    [-8.28, -35.97, 3000],
    [-8.28, -35.95638339449431, 1500],
    [-8.268330595529314, -35.963191697247154, 1500],
    [-8.268330595529314, -35.97680830275284, 1500],
    [-8.28, -35.98361660550569, 1500],
    [-8.291669404470685, -35.97680830275284, 1500],
    [-8.291669404470685, -35.963191697247154, 1500],
  ],
};

describe('grade hexagonal (places.py _build_grid)', () => {
  it.each(Object.entries(GRID_GOLDEN))('bate com o golden do legado: %s', (key, expected) => {
    const [lat, lng, r] = key.split(',').map(Number) as [number, number, number];
    const grid = buildGrid(lat, lng, r);
    expect(grid).toHaveLength(7);
    grid.forEach((p, i) => p.forEach((v, j) => expect(v).toBeCloseTo(expected[i]![j]!, 12)));
  });
  it('anel a meio raio, sub-raio com piso de 1000 m', () => {
    const grid = buildGrid(-23.55, -46.63, 10000);
    for (const [plat, plng] of grid.slice(1)) {
      const dy = (plat - -23.55) * 111320;
      const dx = (plng - -46.63) * 111320 * Math.cos((-23.55 * Math.PI) / 180);
      expect(Math.hypot(dx, dy)).toBeCloseTo(5000, 0);
    }
    expect(buildGrid(0, 0, 1000)[1]![2]).toBe(1000);
  });
});

describe('estimativa', () => {
  it('chamadas planejadas = pedido limitado pelos tetos e pelo máximo (1 geocode + 7×3)', () => {
    expect(MAX_CALLS_POSSIBLE).toBe(22);
    expect(planCalls(21, [7])).toBe(7);
    expect(planCalls(5, [7, null])).toBe(5);
    expect(planCalls(21, [21, 10])).toBe(10);
    expect(planCalls(21, [undefined])).toBe(21);
    expect(planCalls(1, [0])).toBe(1);
  });
  it('custo pela tabela da organização (por 1000); sem tabela ou SKU → null', () => {
    const table = { currency: 'USD', version: '2026-11', per1000: { 'Text Search Pro': 32 } };
    expect(estimateCost(7, 'Text Search Pro', table)).toEqual({
      amount: 0.224,
      currency: 'USD',
      price_table_version: '2026-11',
    });
    expect(estimateCost(7, 'Outro SKU', table)).toBeNull();
    expect(estimateCost(7, 'Text Search Pro', null)).toBeNull();
  });
});

/** Cliente falso que registra chamadas; `pages(req)` devolve a página. */
function stubClient(
  pages: (req: SearchTextRequest, n: number) => { ids: string[]; next: string | null },
  center = true,
  source: PlacesClient['source'] = 'simulated_places',
) {
  const calls: SearchTextRequest[] = [];
  let geocodes = 0;
  const client: PlacesClient = {
    simulated: source === 'simulated_places',
    source,
    geocode: () => {
      geocodes++;
      return Promise.resolve(center ? { lat: -8.05, lng: -34.9 } : null);
    },
    searchText: (req) => {
      calls.push(req);
      const p = pages(req, calls.length);
      return Promise.resolve({
        places: p.ids.map((id) => ({
          id,
          displayName: id,
          formattedAddress: 'x',
          location: null,
          types: [],
          businessStatus: null,
        })),
        nextPageToken: p.next,
      });
    },
    details: () => Promise.resolve(null),
  };
  return { client, calls, geocodes: () => geocodes };
}
const unlimited = () => Promise.resolve<Reservation>('ok');
const req = { segment: 'padaria', city: 'Recife', radiusM: 10000 };

describe('execução da grade com tetos', () => {
  it('no máximo 3 páginas por ponto (7 pontos × 3 = 21 buscas + 1 geocode)', async () => {
    const s = stubClient((_, n) => ({ ids: [`p${n}`], next: 'tok' }));
    const r = await runGridSearch(s.client, req, unlimited);
    expect(s.calls).toHaveLength(21);
    expect(r.calls).toBe(22);
    expect(s.geocodes()).toBe(1);
    // Em largura: as 7 primeiras chamadas são a 1ª página de cada ponto (sem pageToken).
    expect(s.calls.slice(0, 7).every((c) => !c.pageToken && c.bias)).toBe(true);
    expect(s.calls.slice(7).every((c) => c.pageToken === 'tok')).toBe(true);
  });
  it('ponto sem próxima página não pede mais páginas', async () => {
    const s = stubClient((_, n) => ({ ids: [`p${n}`], next: null }));
    const r = await runGridSearch(s.client, req, unlimited);
    expect(s.calls).toHaveLength(7);
    expect(r.places).toHaveLength(7);
  });
  it('teto global de resultados (80) interrompe a busca', async () => {
    const s = stubClient((_, n) => ({ ids: Array.from({ length: 20 }, (__, i) => `p${n}-${i}`), next: 'tok' }));
    const r = await runGridSearch(s.client, req, unlimited);
    expect(r.places).toHaveLength(MAX_RESULTS);
    expect(s.calls).toHaveLength(4);
  });
  it('teto de resultados configurável (PROSPECTING_MAX_RESULTS_PER_SEARCH) para antes de gastar mais chamadas', async () => {
    const s = stubClient((_, n) => ({ ids: Array.from({ length: 20 }, (__, i) => `p${n}-${i}`), next: 'tok' }));
    const r = await runGridSearch(s.client, { ...req, maxResults: 25 }, unlimited);
    expect(r.places).toHaveLength(25);
    // 2 buscas (40 vistos ≥ 25): a 3ª chamada nunca acontece.
    expect(s.calls).toHaveLength(2);
  });
  it('deduplica por place_id entre pontos; mesmo nome com place_id diferente fica (vai à resolução de identidade)', async () => {
    const s = stubClient(() => ({ ids: ['mesmo', 'outro'], next: null }));
    const r = await runGridSearch(s.client, req, unlimited);
    expect(r.places.map((p) => p.id)).toEqual(['mesmo', 'outro']);
  });
  it('teto da busca: para sem erro (status COMPLETED) com resultados parciais', async () => {
    let budget = 3;
    const s = stubClient((_, n) => ({ ids: [`p${n}`], next: 'tok' }));
    const r = await runGridSearch(s.client, req, () => Promise.resolve(budget-- > 0 ? 'ok' : 'search_cap'));
    expect(r).toMatchObject({ calls: 3, stopped: 'search_cap', error: null });
    expect(r.places).toHaveLength(2);
  });
  it('teto diário antes da geocodificação: nenhuma chamada', async () => {
    const s = stubClient(() => ({ ids: ['x'], next: null }));
    const r = await runGridSearch(s.client, req, () => Promise.resolve('daily_cap'));
    expect(r).toMatchObject({ calls: 0, stopped: 'daily_cap', places: [] });
    expect(s.geocodes()).toBe(0);
  });
  it('geocodificação sem resultado → 1 busca por texto sem locationBias (até 3 páginas)', async () => {
    const s = stubClient((_, n) => ({ ids: [`p${n}`], next: 'tok' }), false);
    await runGridSearch(s.client, req, unlimited);
    expect(s.calls).toHaveLength(3);
    expect(s.calls.every((c) => c.bias === null)).toBe(true);
    expect(s.calls[0]!.textQuery).toBe('padaria em Recife');
  });
  it('erro da Places mantém resultados parciais e devolve a mensagem', async () => {
    const s = stubClient((_, n) => {
      if (n === 2) throw new Error('Places API 403: chave inválida');
      return { ids: [`p${n}`], next: null };
    });
    const r = await runGridSearch(s.client, req, unlimited);
    expect(r).toMatchObject({ error: 'Places API 403: chave inválida', stopped: null });
    expect(r.places.map((p) => p.id)).toEqual(['p1']);
  });
  it('OpenStreetMap: 1 geocode + 1 consulta no raio inteiro (sem os 6 pontos repetidos) e o segmento puro', async () => {
    const s = stubClient(() => ({ ids: ['osm:node/1', 'osm:way/2'], next: null }), true, 'openstreetmap');
    const r = await runGridSearch(s.client, req, unlimited);
    expect(r.calls).toBe(2);
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0]).toMatchObject({ segment: 'padaria', bias: { lat: -8.05, lng: -34.9, radiusM: 10000 } });
  });
});
