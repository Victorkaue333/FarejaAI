import { setTimeout as sleep } from 'node:timers/promises';

import {
  PlacesApiError,
  type LatLng,
  type PlaceDetails,
  type PlacesClient,
  type SearchPage,
} from '../google-places/places.client';

/**
 * Coleta no Google Maps pelo serviço local backend/gateways/maps-scraper (motor do google-maps-scraper-kit, MIT).
 * NÃO oficial: pode violar os termos do Google (decisão do dono, 2026-11-19; ADR em docs/DECISIONS.md). O conteúdo
 * vem do Google Maps, então segue a mesma retenção do conteúdo Google (place_id sem prefixo; o job de retenção
 * apaga como qualquer place_id que não seja `osm:`). Só fala com o serviço por HTTP + X-API-Key; nunca com o Google.
 */
export const MAPS_SCRAPER_SKU = 'Google Maps (coleta automatizada, não oficial)';
/** Colunas do motor lidas (auditoria em search_runs.field_mask / lead_sources.fields_requested). */
export const MAPS_SCRAPER_FIELDS = [
  'place_id',
  'title',
  'category',
  'address',
  'complete_address',
  'phone',
  'website',
  'review_count',
  'review_rating',
  'latitude',
  'longitude',
  'link',
  'open_hours',
  'status',
  'emails',
  'instagram',
  'facebook',
  'linkedin',
  'tiktok',
  'youtube',
  'x',
] as const;
export const SOCIAL_KEYS = ['instagram', 'facebook', 'linkedin', 'tiktok', 'youtube', 'x'] as const;
export type SocialKey = (typeof SOCIAL_KEYS)[number];

/** Mesmo formato de place_id da Places; data_id (0x..:0x..) não serve de chave e a linha é descartada. */
const PLACE_ID = /^[A-Za-z0-9_-]{1,256}$/;
/** Texto do motor ao achar a página de "tráfego incomum" (jobs.py) e variações de captcha. */
const BLOCK_TEXT = /unusual.?traffic|rate.?limited|captcha|recaptcha|sorry\/index/i;

export interface ScrapedExtras {
  category: string | null;
  maps_url: string | null;
  open_hours: string | null;
  emails: string[];
  socials: Partial<Record<SocialKey, string>>;
}
export interface ScrapedPlace extends PlaceDetails {
  extras: ScrapedExtras;
}

/** Etapas do contrato (ScraperProgress.stage). */
export type ScraperStage = 'queued' | 'map' | 'reviews' | 'websites' | 'done' | 'failed' | 'blocked';
const STAGE: Record<string, ScraperStage> = {
  queued: 'queued',
  search: 'map',
  reviews: 'reviews',
  websites: 'websites',
  done: 'done',
};

export interface ScrapeRequest {
  name: string;
  keywords: string[];
  maxResults: number;
  enrichContacts: boolean;
  readReviews: boolean;
  maxTimeS: number;
}
export interface ScrapeTick {
  status: 'pending' | 'working' | 'ok' | 'failed';
  stage: ScraperStage;
  percent: number;
  /** Todas as linhas válidas até agora (o motor devolve as parciais enquanto trabalha), no máx. maxResults. */
  places: ScrapedPlace[];
  /** Linhas sem place_id utilizável (descartadas). */
  skipped: number;
  blocked: boolean;
  error: string | null;
}

/** O Google mostrou captcha/"tráfego incomum": a busca para e novas buscas ficam bloqueadas por um tempo. */
export class ScraperBlockedError extends Error {}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(',', '.')) : NaN;
  return Number.isFinite(n) ? n : null;
};
const httpUrl = (v: unknown) => {
  const s = str(v);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
};

/** "Fechado permanentemente" / "Permanently closed" → status da Places; texto qualquer = aberta. */
export function businessStatusOf(text: unknown): string | null {
  const s = str(text);
  if (!s) return null;
  if (/permanen|definitiv/i.test(s)) return 'CLOSED_PERMANENTLY';
  if (/tempor/i.test(s)) return 'CLOSED_TEMPORARILY';
  return 'OPERATIONAL';
}

/** JSON {"segunda-feira": ["08:00–18:00"], ...} do motor → "segunda-feira: 08:00–18:00 · ..." (até 500 caracteres). */
export function openHoursText(raw: unknown): string | null {
  const s = str(raw);
  if (!s) return null;
  try {
    const week = JSON.parse(s) as Record<string, unknown>;
    const text = Object.entries(week)
      .map(([day, spans]) => `${day}: ${Array.isArray(spans) && spans.length ? spans.join(', ') : 'fechado'}`)
      .join(' · ');
    return text.slice(0, 500) || null;
  } catch {
    return s.slice(0, 500);
  }
}

function addressOf(row: Record<string, unknown>): string | null {
  const plain = str(row.address);
  if (plain) return plain;
  const raw = str(row.complete_address);
  if (!raw) return null;
  try {
    const parts = JSON.parse(raw) as Record<string, unknown>;
    const text = ['street', 'borough', 'city', 'state', 'postal_code']
      .map((k) => str(parts[k]))
      .filter(Boolean)
      .join(', ');
    return text || null;
  } catch {
    return null;
  }
}

/** Uma linha do motor (todos os valores são texto) → candidato. null = sem place_id utilizável. */
export function parseScrapedRow(row: Record<string, unknown>): ScrapedPlace | null {
  const id = str(row.place_id);
  if (!id || !PLACE_ID.test(id)) return null;
  const lat = num(row.latitude);
  const lng = num(row.longitude);
  const rating = num(row.review_rating);
  const count = num(row.review_count);
  const category = str(row.category);
  const socials: Partial<Record<SocialKey, string>> = {};
  for (const k of SOCIAL_KEYS) {
    const u = httpUrl(row[k]);
    if (u) socials[k] = u;
  }
  const emails = (str(row.emails) ?? '')
    .split(/[,;\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => /^[^@\s]{1,64}@[^@\s]{1,255}\.[a-z]{2,24}$/.test(e))
    .slice(0, 10);
  const maps = httpUrl(row.link);
  return {
    id,
    displayName: str(row.title),
    formattedAddress: addressOf(row),
    location: lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null,
    types: category ? [category] : [],
    businessStatus: businessStatusOf(row.status),
    websiteUri: httpUrl(row.website),
    nationalPhoneNumber: str(row.phone),
    rating: rating !== null && rating >= 0 && rating <= 5 ? Math.round(rating * 10) / 10 : null,
    userRatingCount: count !== null && count >= 0 ? Math.trunc(count) : null,
    photoCount: null,
    extras: {
      category,
      maps_url: maps && /^https:\/\/(www\.)?google\.[a-z.]+\/maps/i.test(maps) ? maps : null,
      open_hours: openHoursText(row.open_hours),
      emails: [...new Set(emails)],
      socials,
    },
  };
}

export interface MapsScraperOptions {
  url: string;
  token: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<unknown>;
  pollMs?: number;
  timeoutMs?: number;
  /** Bairros no raio (modo "bairro a bairro"); sem ele o modo cai para "cidade inteira". */
  neighborhoods?: (city: string, radiusM: number, limit: number) => Promise<string[]>;
}

/* eslint-disable @typescript-eslint/no-explicit-any -- JSON do serviço local, validado campo a campo */
export class MapsScraperClient implements PlacesClient {
  readonly simulated = false;
  readonly source = 'maps_scraper' as const;
  private readonly base: string;
  private readonly fetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<unknown>;
  private readonly pollMs: number;
  private readonly timeoutMs: number;

  constructor(private readonly opts: MapsScraperOptions) {
    this.base = opts.url.replace(/\/+$/, '');
    this.fetch = opts.fetch ?? fetch;
    this.sleep = opts.sleep ?? sleep;
    this.pollMs = opts.pollMs ?? 3_000;
    this.timeoutMs = opts.timeoutMs ?? 15_000;
  }

  // A interface PlacesClient é de busca paginada; a coleta roda como job inteiro em run().
  geocode(): Promise<LatLng | null> {
    return Promise.resolve(null);
  }
  searchText(): Promise<SearchPage> {
    return Promise.reject(new PlacesApiError(500, 'maps_scraper: use run()'));
  }
  /** Os dados chegam com a busca; não há consulta avulsa (conteúdo vencido = refazer a busca). */
  details(): Promise<PlaceDetails | null> {
    return Promise.resolve(null);
  }

  /** Bairros para o modo "bairro a bairro" ([] sem provedor ou se a consulta falhar). */
  async neighborhoods(city: string, radiusM: number, limit: number): Promise<string[]> {
    if (!this.opts.neighborhoods) return [];
    try {
      return await this.opts.neighborhoods(city, radiusM, limit);
    } catch {
      return [];
    }
  }

  async createJob(req: ScrapeRequest): Promise<string> {
    const body = {
      name: req.name.slice(0, 200),
      keywords: req.keywords,
      lang: 'pt',
      country: 'br',
      // ~20 lugares por lote do Google.
      depth: Math.max(1, Math.ceil(req.maxResults / 20)),
      max_time: req.maxTimeS,
      email: req.enrichContacts,
      socials: req.enrichContacts,
      reviews_max: req.readReviews ? 5 : 0,
    };
    const data = await this.call('POST', '/api/v1/jobs', body);
    if (typeof data?.id !== 'string' || !/^[0-9a-f-]{36}$/.test(data.id))
      throw new PlacesApiError(502, 'maps_scraper: resposta inválida ao criar o job');
    return data.id;
  }

  async tick(jobId: string, maxResults: number): Promise<ScrapeTick> {
    const job = await this.call('GET', `/api/v1/jobs/${jobId}`);
    const p = job?.Progress ?? {};
    const status: ScrapeTick['status'] = ['pending', 'working', 'ok', 'failed'].includes(job?.Status)
      ? job.Status
      : 'working';
    const error = str(job?.Error);
    const blocked = p.blocked === true || (error !== null && BLOCK_TEXT.test(error));
    let rows: unknown[] = [];
    if (status !== 'pending' || Number(p.places) > 0) {
      try {
        const data = await this.call('GET', `/api/v1/jobs/${jobId}/download?format=json`);
        rows = Array.isArray(data) ? data : [];
      } catch (err) {
        // 404 = ainda sem linhas.
        if (!(err instanceof PlacesApiError && err.status === 404)) throw err;
      }
    }
    const seen = new Set<string>();
    const places: ScrapedPlace[] = [];
    let skipped = 0;
    for (const r of rows) {
      const place = r && typeof r === 'object' ? parseScrapedRow(r as Record<string, unknown>) : null;
      if (!place) skipped++;
      else if (!seen.has(place.id) && places.length < maxResults) {
        seen.add(place.id);
        places.push(place);
      }
    }
    const stage: ScraperStage = blocked
      ? 'blocked'
      : status === 'failed'
        ? 'failed'
        : status === 'ok'
          ? 'done'
          : (STAGE[String(p.stage)] ?? (status === 'pending' ? 'queued' : 'map'));
    const percent = Math.max(0, Math.min(100, Math.round(Number(p.percent) || 0)));
    return { status, stage, percent: status === 'ok' ? 100 : percent, places, skipped, blocked, error };
  }

  async deleteJob(jobId: string) {
    try {
      await this.call('DELETE', `/api/v1/jobs/${jobId}`);
    } catch {
      // Melhor esforço: o job some no próximo ciclo ou à mão; o conteúdo já foi copiado com prazo.
    }
  }

  /**
   * Cria o job, acompanha até terminar (onTick a cada poll, com as linhas parciais) e apaga o job no serviço
   * no fim, para o conteúdo do Google não ficar no disco do motor além da retenção. Bloqueio do Google →
   * ScraperBlockedError (depois do último onTick, com as linhas já coletadas).
   */
  async run(req: ScrapeRequest, onTick: (t: ScrapeTick) => Promise<void>, shouldStop?: () => Promise<boolean>) {
    const jobId = await this.createJob(req);
    try {
      const deadline = Date.now() + (req.maxTimeS + 180) * 1000;
      for (;;) {
        const t = await this.tick(jobId, req.maxResults);
        await onTick(t);
        if (t.blocked) throw new ScraperBlockedError(t.error ?? 'Google bloqueou a coleta (tráfego incomum)');
        if (t.status === 'ok') return t;
        if (t.status === 'failed')
          throw new PlacesApiError(502, `maps_scraper: ${t.error ?? 'job falhou'}`.slice(0, 300));
        if (Date.now() > deadline) throw new PlacesApiError(504, 'maps_scraper: job excedeu o tempo máximo');
        if (shouldStop && (await shouldStop())) throw new PlacesApiError(499, 'maps_scraper: execução encerrada');
        await this.sleep(this.pollMs);
      }
    } finally {
      await this.deleteJob(jobId);
    }
  }

  private async call(method: string, path: string, body?: object): Promise<any> {
    let res: Response;
    try {
      res = await this.fetch(`${this.base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-API-Key': this.opts.token },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw new PlacesApiError(0, `maps_scraper indisponível: ${(err as Error).name}`);
    }
    const data: any = await res.json().catch(() => null);
    if (res.ok) return data;
    const msg = String(data?.message ?? res.statusText ?? 'erro')
      .split(this.opts.token)
      .join('[redacted]')
      .slice(0, 200);
    throw new PlacesApiError(res.status, `maps_scraper ${res.status}: ${msg}`);
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */
