import { setTimeout as sleep } from 'node:timers/promises';

/**
 * Places API (New). Duas etapas com field masks distintas (FR-PROS-002/005, SDD §3.4):
 * a busca pede só o necessário para mapa e lista; site, telefone, nota, avaliações e fotos só vêm no
 * Place Details dos candidatos selecionados. A Text Search usa nomes com prefixo `places.`; a
 * Place Details usa os mesmos campos sem prefixo.
 */
export const SEARCH_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.location',
  'places.types',
  'places.businessStatus',
  'nextPageToken',
] as const;
export const DETAILS_FIELD_MASK = [
  'id',
  'displayName',
  'formattedAddress',
  'location',
  'types',
  'businessStatus',
  'websiteUri',
  'nationalPhoneNumber',
  'rating',
  'userRatingCount',
  'photos',
] as const;
/** Geocodificação da cidade via Text Search (mesmo produto; não exige Geocoding API). */
export const GEOCODE_FIELD_MASK = ['places.location'] as const;

/** SKUs correspondentes às masks acima. Confirmar na tabela oficial vigente (contrato ProspectingSearch). */
export const SEARCH_SKU = 'Text Search Pro';
export const DETAILS_SKU = 'Place Details Enterprise';

export interface LatLng {
  lat: number;
  lng: number;
}
export interface PlaceSummary {
  id: string;
  displayName: string | null;
  formattedAddress: string | null;
  location: LatLng | null;
  types: string[];
  businessStatus: string | null;
}
export interface PlaceDetails extends PlaceSummary {
  websiteUri: string | null;
  nationalPhoneNumber: string | null;
  rating: number | null;
  userRatingCount: number | null;
  photoCount: number | null;
}
export interface SearchTextRequest {
  textQuery: string;
  /** Segmento puro (sem " em cidade"); o cliente OpenStreetMap mapeia para tags, a Google ignora. */
  segment?: string;
  /** Círculo de locationBias (centro + raio em metros); nulo = texto puro. */
  bias?: (LatLng & { radiusM: number }) | null;
  pageToken?: string | null;
}
export interface SearchPage {
  places: PlaceSummary[];
  nextPageToken: string | null;
}

/** Proveniência gravada em lead_sources.source. */
export type PlacesSource = 'google_places' | 'simulated_places' | 'openstreetmap' | 'maps_scraper';

export interface PlacesClient {
  /** true = dados fictícios (FakePlacesClient); a UI deve rotular. */
  readonly simulated: boolean;
  readonly source: PlacesSource;
  geocode(text: string): Promise<LatLng | null>;
  searchText(req: SearchTextRequest): Promise<SearchPage>;
  details(placeId: string): Promise<PlaceDetails | null>;
}

export const PLACES_CLIENT = Symbol('PLACES_CLIENT');
export const PAGE_SIZE = 20;
const BASE_URL = 'https://places.googleapis.com/v1';
const RETRYABLE = new Set([429, 500, 502, 503, 504]);

export class PlacesApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any -- resposta JSON da Google, validada campo a campo */
export function parsePlace(raw: any): PlaceDetails | null {
  if (!raw || typeof raw.id !== 'string' || !raw.id) return null;
  const lat = raw.location?.latitude;
  const lng = raw.location?.longitude;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    id: raw.id,
    displayName: str(raw.displayName?.text),
    formattedAddress: str(raw.formattedAddress),
    location: typeof lat === 'number' && typeof lng === 'number' ? { lat, lng } : null,
    types: Array.isArray(raw.types) ? raw.types.filter((t: unknown) => typeof t === 'string') : [],
    businessStatus: str(raw.businessStatus),
    websiteUri: str(raw.websiteUri),
    nationalPhoneNumber: str(raw.nationalPhoneNumber),
    rating: num(raw.rating),
    userRatingCount: num(raw.userRatingCount),
    photoCount: Array.isArray(raw.photos) ? raw.photos.length : null,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

const summary = ({
  id,
  displayName,
  formattedAddress,
  location,
  types,
  businessStatus,
}: PlaceDetails): PlaceSummary => ({
  id,
  displayName,
  formattedAddress,
  location,
  types,
  businessStatus,
});

export interface HttpPlacesOptions {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<unknown>;
  attempts?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
}

/**
 * Cliente HTTP real. A chave vai só no cabeçalho X-Goog-Api-Key e nunca aparece em erro ou log.
 * Retentativa com backoff exponencial em 429/5xx/rede e no "page token ainda não pronto" (400 com pageToken).
 */
export class HttpPlacesClient implements PlacesClient {
  readonly simulated = false;
  readonly source = 'google_places' as const;
  private readonly fetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<unknown>;
  private readonly attempts: number;
  private readonly baseDelayMs: number;
  private readonly timeoutMs: number;

  constructor(
    private readonly apiKey: string,
    opts: HttpPlacesOptions = {},
  ) {
    this.fetch = opts.fetch ?? fetch;
    this.sleep = opts.sleep ?? sleep;
    this.attempts = opts.attempts ?? 3;
    this.baseDelayMs = opts.baseDelayMs ?? 500;
    this.timeoutMs = opts.timeoutMs ?? 10_000;
  }

  async geocode(text: string): Promise<LatLng | null> {
    const data = await this.call('POST', '/places:searchText', GEOCODE_FIELD_MASK, {
      textQuery: text,
      languageCode: 'pt-BR',
      regionCode: 'BR',
      pageSize: 1,
    });
    const loc = data.places?.[0]?.location;
    return typeof loc?.latitude === 'number' && typeof loc?.longitude === 'number'
      ? { lat: loc.latitude, lng: loc.longitude }
      : null;
  }

  async searchText(req: SearchTextRequest): Promise<SearchPage> {
    const body: Record<string, unknown> = {
      textQuery: req.textQuery,
      languageCode: 'pt-BR',
      regionCode: 'BR',
      pageSize: PAGE_SIZE,
    };
    if (req.bias) {
      body.locationBias = {
        circle: {
          center: { latitude: req.bias.lat, longitude: req.bias.lng },
          // A API aceita raio de 0 a 50000 m.
          radius: Math.min(50_000, Math.max(1, req.bias.radiusM)),
        },
      };
    }
    if (req.pageToken) body.pageToken = req.pageToken;
    const data = await this.call('POST', '/places:searchText', SEARCH_FIELD_MASK, body, Boolean(req.pageToken));
    const places = (Array.isArray(data.places) ? data.places : []).map(parsePlace).filter(Boolean) as PlaceDetails[];
    return {
      places: places.map(summary),
      nextPageToken: typeof data.nextPageToken === 'string' && data.nextPageToken ? data.nextPageToken : null,
    };
  }

  async details(placeId: string): Promise<PlaceDetails | null> {
    try {
      return parsePlace(await this.call('GET', `/places/${encodeURIComponent(placeId)}`, DETAILS_FIELD_MASK));
    } catch (err) {
      if (err instanceof PlacesApiError && err.status === 404) return null;
      throw err;
    }
  }

  private async call(
    method: string,
    path: string,
    mask: readonly string[],
    body?: object,
    paged = false,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON da Google, validado em parsePlace
  ): Promise<any> {
    let lastError: PlacesApiError | undefined;
    for (let attempt = 0; attempt < this.attempts; attempt++) {
      if (attempt > 0) await this.sleep(this.baseDelayMs * 2 ** (attempt - 1));
      let res: Response;
      try {
        res = await this.fetch(`${BASE_URL}${path}`, {
          method,
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': this.apiKey,
            'X-Goog-FieldMask': mask.join(','),
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        lastError = new PlacesApiError(0, `Places API indisponível: ${this.scrub((err as Error).name)}`);
        continue;
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any = await res.json().catch(() => ({}));
      if (res.ok) return data;
      const message = this.scrub(String(data?.error?.message ?? res.statusText ?? 'erro')).slice(0, 200);
      lastError = new PlacesApiError(res.status, `Places API ${res.status}: ${message}`);
      const pageTokenNotReady = paged && res.status === 400 && /page.?token/i.test(message);
      if (!RETRYABLE.has(res.status) && !pageTokenNotReady) throw lastError;
    }
    throw lastError ?? new PlacesApiError(0, 'Places API indisponível');
  }

  private scrub(text: string) {
    return this.apiKey ? text.split(this.apiKey).join('[redacted]') : text;
  }
}
