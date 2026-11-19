import type { PlacesClient, PlaceSummary } from '../../infra/google-places/places.client';

/**
 * Busca em grade (portada de leads-google-automation/ai_engine/src/places.py): centro + hexágono de 6
 * pontos a meio raio, cada ponto vira um locationBias; até 3 páginas de 20 por ponto; teto global de
 * resultados. Diferenças: deduplica por place_id (não por nome+endereço), percorre as páginas em largura
 * (1ª página de todos os pontos antes da 2ª) para cobrir a área mesmo com teto baixo de chamadas, e
 * toda chamada (inclusive a geocodificação) passa antes pela reserva de orçamento.
 */
export const GRID_POINTS = 7;
export const MAX_PAGES_PER_TILE = 3;
/** Teto global padrão de empresas por execução (global_target do places.py); ajustável por PROSPECTING_MAX_RESULTS_PER_SEARCH. */
export const MAX_RESULTS = 80;
/** 1 geocodificação + 7 pontos × 3 páginas. */
export const MAX_CALLS_POSSIBLE = 1 + GRID_POINTS * MAX_PAGES_PER_TILE;

export type GridPoint = [lat: number, lng: number, radiusM: number];

export function buildGrid(centerLat: number, centerLng: number, radiusM: number): GridPoint[] {
  const points: GridPoint[] = [[centerLat, centerLng, radiusM]];
  const ring = radiusM / 2;
  const subRadius = Math.max(1000, Math.trunc(radiusM / 2));
  const degLat = ring / 111320;
  const degLng = ring / (111320 * Math.cos(centerLat * (Math.PI / 180)) || 1e-9);
  for (let i = 0; i < 6; i++) {
    const ang = 60 * i * (Math.PI / 180);
    points.push([centerLat + degLat * Math.sin(ang), centerLng + degLng * Math.cos(ang), subRadius]);
  }
  return points;
}

/** Chamadas planejadas = pedido limitado pelos tetos (ambiente, organização) e pelo máximo possível. */
export function planCalls(requested: number, caps: (number | null | undefined)[]): number {
  const limits = caps.filter((c): c is number => typeof c === 'number' && c > 0);
  return Math.max(1, Math.min(requested, MAX_CALLS_POSSIBLE, ...limits));
}

/** Custo estimado pela tabela de preços da organização (por 1000 chamadas); sem tabela → null. */
export function estimateCost(
  calls: number,
  sku: string,
  table: { currency: string; version: string; per1000: Record<string, number> } | null,
) {
  const price = table?.per1000[sku];
  if (!table || typeof price !== 'number') return null;
  return {
    amount: Math.round(((calls * price) / 1000) * 10_000) / 10_000,
    currency: table.currency,
    price_table_version: table.version,
  };
}

/** `ok` libera uma chamada; os demais encerram a busca (teto da busca ou teto diário). */
export type Reservation = 'ok' | 'search_cap' | 'daily_cap';

export interface GridSearchResult {
  places: PlaceSummary[];
  calls: number;
  stopped: Exclude<Reservation, 'ok'> | null;
  error: string | null;
}

class Stop extends Error {
  constructor(readonly reason: Exclude<Reservation, 'ok'>) {
    super(reason);
  }
}

export async function runGridSearch(
  client: PlacesClient,
  req: { segment: string; city: string; radiusM: number; maxResults?: number },
  reserve: () => Promise<Reservation>,
): Promise<GridSearchResult> {
  const max = req.maxResults ?? MAX_RESULTS;
  const found = new Map<string, PlaceSummary>();
  let calls = 0;
  const call = async <T>(fn: () => Promise<T>): Promise<T> => {
    const r = await reserve();
    if (r !== 'ok') throw new Stop(r);
    calls++;
    return fn();
  };
  const textQuery = `${req.segment} em ${req.city}`;
  try {
    let center = null;
    try {
      center = await call(() => client.geocode(req.city));
    } catch (err) {
      if (err instanceof Stop) throw err;
      // Geocodificação falhou: 1 busca por texto puro (como o places.py).
    }
    // OpenStreetMap: uma consulta Overpass no raio inteiro já cobre a área (os 6 pontos seriam repetidos).
    const grid = center
      ? client.source === 'openstreetmap'
        ? [[center.lat, center.lng, req.radiusM] as GridPoint]
        : buildGrid(center.lat, center.lng, req.radiusM)
      : [null];
    const tiles = grid.map((p) => ({
      bias: p ? { lat: p[0], lng: p[1], radiusM: p[2] } : null,
      token: null as string | null,
      done: false,
    }));
    for (let page = 0; page < MAX_PAGES_PER_TILE; page++) {
      for (const t of tiles) {
        if (t.done || found.size >= max) continue;
        const res = await call(() =>
          client.searchText({ textQuery, segment: req.segment, bias: t.bias, pageToken: t.token }),
        );
        for (const p of res.places) if (!found.has(p.id) && found.size < max) found.set(p.id, p);
        t.token = res.nextPageToken;
        t.done = !t.token;
      }
    }
    return { places: [...found.values()], calls, stopped: null, error: null };
  } catch (err) {
    if (err instanceof Stop) return { places: [...found.values()], calls, stopped: err.reason, error: null };
    // Resultados parciais são mantidos (as chamadas já foram gastas).
    return { places: [...found.values()], calls, stopped: null, error: (err as Error).message };
  }
}
