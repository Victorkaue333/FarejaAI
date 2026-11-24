import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import type { Company, ExclusionReason, Lead, MatchConfidence, MatchMethod, Prisma, SearchRun } from '@fareja/database';
import { z } from 'zod';

import { AppError, conflict, forbidden, notFound, unprocessable } from '../../common/errors';
import { logger } from '../../common/logger';
import { APP_CONFIG, type AppConfig } from '../../config/env';
import { simulatedWebsiteReachable } from '../../infra/google-places/fake-places.client';
import {
  DETAILS_FIELD_MASK,
  DETAILS_SKU,
  PLACES_CLIENT,
  PlacesApiError,
  type PlacesClient,
  type PlacesSource,
  type PlaceSummary,
  SEARCH_FIELD_MASK,
  SEARCH_SKU,
} from '../../infra/google-places/places.client';
import { PRISMA, type Db, type Tx } from '../../infra/infra.module';
import {
  MAPS_SCRAPER_FIELDS,
  MAPS_SCRAPER_SKU,
  MapsScraperClient,
  ScraperBlockedError,
  type ScrapedPlace,
  type ScraperStage,
} from '../../infra/maps-scraper/maps-scraper.client';
import { isOsmPlace, OSM_FIELDS, OSM_REVALIDATE_MS, OSM_SKU } from '../../infra/osm/osm-places.client';
import { JobRegistry, JobsService } from '../../infra/queue/queue.module';
import { AuditService } from '../audit/audit.module';
import { type Actor, ROLE_RANK } from '../auth/auth.decorators';
import { LeadsService } from '../leads/leads.service';
import { estimateCost, planCalls, type Reservation, runGridSearch } from './grid-search';
import {
  bucketOf,
  exclusionFor,
  isSocialOnly,
  nameAddressKey,
  normalizeDomain,
  normalizePhone,
  resolveIdentity,
  type ScoreRule,
  scoreSiteV1,
  scoreV1,
  SITE_RULES_VERSION,
  STATUS_FOR_EXCLUSION,
  temperatureOf,
  topExclusion,
} from './prospecting.rules';
import { checkWebsite } from './website-check';

export const PROSPECTING_RUN_JOB = 'prospecting.run';
interface RunJob {
  organizationId: string;
  runId: string;
}

const ESTIMATE_TTL_MS = 15 * 60_000;
const DAY_START = `(date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo')`;
const RUN_INTERRUPTED = 'execução interrompida (worker reiniciado ou job perdido); resultados parciais mantidos';
/** Estados BullMQ em que o job ainda vai rodar ou está rodando. */
const JOB_ALIVE = new Set(['waiting', 'active', 'delayed', 'prioritized', 'waiting-children']);

/**
 * app_settings.places_price_table + places_price_table_version:
 * `{ "currency": "USD", "per_1000": { "Text Search Pro": 32, "Place Details Enterprise": 20 }, "daily_budget": 5 }`.
 * `daily_budget` (opcional, na moeda da tabela) = teto de gasto diário da organização; exige preço dos dois SKUs.
 */
const PriceTable = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  per_1000: z.record(z.string(), z.number().nonnegative()),
  daily_budget: z.number().nonnegative().optional(),
});
export type PriceTableData = z.infer<typeof PriceTable>;
type Usage = { search: number; details: number };
interface Limits {
  daily: number;
  table: PriceTableData | null;
  settings: { maxCallsPerSearch: number | null; placesPriceTableVersion: string | null } | null;
}

/**
 * Teto monetário diário: true = a próxima chamada do SKU estoura `daily_budget`. Sem preço de algum SKU o
 * gasto não é calculável → bloqueia (fail closed). Sem `daily_budget` → nunca bloqueia por dinheiro.
 */
export function overBudget(table: PriceTableData | null, used: Usage, next: string): boolean {
  if (table?.daily_budget === undefined) return false;
  const pSearch = table.per_1000[SEARCH_SKU];
  const pDetails = table.per_1000[DETAILS_SKU];
  const pNext = table.per_1000[next];
  if (pSearch === undefined || pDetails === undefined || pNext === undefined) return true;
  const spent = (used.search * pSearch + used.details * pDetails) / 1000;
  return spent + pNext / 1000 > table.daily_budget + 1e-9;
}

export interface SearchRequest {
  segment: string;
  city: string;
  radius_m: number;
  max_calls: number;
  /** Só maps_scraper (FR-PROS-008). */
  mode?: 'city' | 'neighborhoods';
  enrich_contacts?: boolean;
  read_reviews?: boolean;
  /** Só maps_scraper: admin+ pula o intervalo mínimo (gravado em options.skip_interval e auditado). */
  skip_interval?: boolean;
}

/** maps_scraper: opções gravadas em search_runs.options. */
export interface ScraperOptions {
  mode: 'city' | 'neighborhoods';
  enrich_contacts: boolean;
  read_reviews: boolean;
}
const scraperOptionsOf = (v: unknown): ScraperOptions => {
  const o = (v ?? {}) as Partial<ScraperOptions>;
  return {
    mode: o.mode === 'neighborhoods' ? 'neighborhoods' : 'city',
    enrich_contacts: o.enrich_contacts === true,
    read_reviews: o.read_reviews === true,
  };
};
export interface ScraperLogEntry {
  at: string;
  stage: ScraperStage;
  message: string;
}
export interface ScraperProgressData {
  stage: ScraperStage;
  percent: number;
  places: number;
  log: ScraperLogEntry[];
}
/** Prefixo do erro de bloqueio: a cota lê o último bloqueio por ele (estado só no banco, vale para o servidor). */
export const SCRAPER_BLOCK_ERROR =
  'Bloqueio do Google detectado (captcha/tráfego incomum): busca interrompida; novas buscas pausadas por algumas horas.';
const STAGE_MESSAGE: Record<ScraperStage, string> = {
  queued: 'Na fila do coletor',
  map: 'Mapa: lendo os resultados do Google Maps',
  reviews: 'Avaliações: lendo as avaliações das empresas',
  websites: 'Sites & redes: visitando os sites atrás de e-mails e redes',
  done: 'Pronto',
  failed: 'A coleta falhou',
  blocked: 'O Google bloqueou a coleta (captcha/tráfego incomum)',
};
const LOG_MAX = 50;
const SCRAPER_PRICE_VERSION = 'maps-scraper-sem-custo';
type ScraperQuota = Awaited<ReturnType<ProspectingService['scraperQuota']>>;

/** Pedido da busca (contrato ProspectingSearch.request); opções da coleta só quando gravadas. */
const requestOf = (r: SearchRun) => ({
  segment: r.segment,
  city: r.city,
  radius_m: r.radiusM,
  max_calls: r.maxCalls,
  ...(r.options ? scraperOptionsOf(r.options) : {}),
});
export type CandidateView = 'new' | 'previous' | 'uncertain';

type CompanyWithLead = Company & { lead: Pick<Lead, 'id' | 'status' | 'lostReason'> | null };
interface Match {
  method: MatchMethod;
  confidence: MatchConfidence;
  matchedCompanyId: string | null;
}

const LEAD_SELECT = { select: { id: true, status: true, lostReason: true } } as const;
const VIEW_WHERE: Record<CandidateView, Prisma.SearchRunResultWhereInput> = {
  new: { exclusionReason: null, matchConfidence: { in: ['HIGH', 'NONE'] } },
  previous: { exclusionReason: { not: null } },
  uncertain: { exclusionReason: null, matchConfidence: { in: ['LOW', 'MEDIUM'] } },
};

/** Bloqueio transacional por chave (organização + identidade): serializa buscas concorrentes. */
const lock = (tx: Tx, key: string) =>
  tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;

/** Conteúdo ainda exibível: OSM (ODbL) não vence; o da Google só dentro do prazo. */
const contentFresh = (c: Company, expiresAt: Date | null, now: Date) =>
  isOsmPlace(c.placeId) || !expiresAt || expiresAt > now;

function scoreOf(c: Company, now = new Date()) {
  // score-site-v1 (maps_scraper) depende do segmento da busca: vale o gravado na coleta.
  if (c.rulesVersion === SITE_RULES_VERSION)
    return {
      score: c.score ?? 0,
      breakdown: (Array.isArray(c.scoreBreakdown) ? c.scoreBreakdown : []) as unknown as ScoreRule[],
      rulesVersion: SITE_RULES_VERSION,
    };
  const fresh = Boolean(c.detailsFetchedAt && contentFresh(c, c.detailsExpiresAt, now));
  return scoreV1({
    details: fresh
      ? {
          rating: c.rating === null ? null : Number(c.rating),
          userRatingCount: c.userRatingCount,
          photoCount: c.photoCount,
          phone: c.nationalPhoneNumber,
        }
      : null,
    signals: {
      hasWebsite: c.hasWebsite,
      websiteIsSocialOnly: c.websiteIsSocialOnly,
      websiteReachable: c.websiteReachable,
    },
  });
}

/** LeadCandidate (docs/contracts/schemas/LeadCandidate.schema.json); conteúdo do Google só dentro do prazo. */
export function candidateView(
  c: CompanyWithLead,
  m: Match & {
    exclusion: ExclusionReason | null;
    duplicateOfLeadId?: string | null;
    simulated: boolean;
    source?: RunOrigin['source'];
  },
  now = new Date(),
) {
  const osm = isOsmPlace(c.placeId);
  const scraped = !osm && m.source === 'maps_scraper';
  const fresh = contentFresh(c, c.expiresAt, now);
  const detailsFresh = Boolean(c.detailsFetchedAt && contentFresh(c, c.detailsExpiresAt, now));
  const s = scoreOf(c, now);
  return {
    source: osm ? ('openstreetmap' as const) : scraped ? ('maps_scraper' as const) : ('google_places' as const),
    place_id: c.placeId ?? '',
    display_name: fresh ? (c.displayName ?? '') : '',
    formatted_address: fresh ? c.formattedAddress : null,
    location: fresh && c.latitude !== null && c.longitude !== null ? { lat: c.latitude, lng: c.longitude } : null,
    types: fresh ? c.types : [],
    business_status: fresh ? c.businessStatus : null,
    fetched_at: (c.fetchedAt ?? c.createdAt).toISOString(),
    expires_at: (c.expiresAt ?? c.createdAt).toISOString(),
    fields_requested: osm
      ? [...OSM_FIELDS]
      : scraped
        ? [...MAPS_SCRAPER_FIELDS]
        : detailsFresh
          ? [...SEARCH_FIELD_MASK, ...DETAILS_FIELD_MASK]
          : [...SEARCH_FIELD_MASK],
    details: detailsFresh
      ? {
          website_uri: c.websiteUri,
          national_phone_number: c.nationalPhoneNumber,
          rating: c.rating === null ? null : Number(c.rating),
          user_rating_count: c.userRatingCount,
          photo_count: c.photoCount,
        }
      : null,
    signals: {
      has_website: c.hasWebsite,
      website_is_social_only: c.websiteIsSocialOnly,
      has_phone: c.hasPhone,
      website_reachable: c.websiteReachable,
    },
    score: s.score,
    score_breakdown: s.breakdown,
    rules_version: s.rulesVersion,
    ...(scraped
      ? {
          temperature: s.rulesVersion === SITE_RULES_VERSION ? temperatureOf(s.score) : null,
          // Conteúdo do Google Maps: só dentro do prazo (a retenção apaga scraped_extras junto com os details).
          extras: detailsFresh && c.scrapedExtras ? (c.scrapedExtras as Record<string, unknown>) : null,
        }
      : {}),
    // Sem Place Details no prazo, o score só usa sinais da busca (FR-PROS-005): a UI rotula como provisório.
    score_is_provisional: !detailsFresh,
    simulated: m.simulated,
    duplicate_of_lead_id: c.lead?.id ?? m.duplicateOfLeadId ?? null,
    company_id: c.id,
    prospecting_status: m.exclusion ? STATUS_FOR_EXCLUSION[m.exclusion] : c.prospectingStatus,
    exclusion_reason: m.exclusion,
    match: { method: m.method, confidence: m.confidence, matched_company_id: m.matchedCompanyId },
  };
}

/** Origem pública da busca: família da fonte + flag de simulada (contrato ProspectingSearch). */
export interface RunOrigin {
  simulated: boolean;
  source: 'google_places' | 'openstreetmap' | 'maps_scraper';
}
export const originOf = (source: PlacesSource): RunOrigin => ({
  simulated: source === 'simulated_places',
  source: source === 'openstreetmap' || source === 'maps_scraper' ? source : 'google_places',
});

/** `simulated`: a execução usou (ou usará) a Places simulada — sem chamada real e sem custo. */
export function runView(r: SearchRun, origin: RunOrigin) {
  return {
    id: r.id,
    estimate_id: r.id,
    status: r.status ?? 'QUEUED',
    simulated: origin.simulated,
    source: origin.source,
    calls_made: r.callsMade,
    candidates_count: r.candidatesCount,
    new_count: r.newCount,
    filtered_count: r.filteredCount,
    uncertain_count: r.uncertainCount,
    filtered_by_reason: r.filteredByReason as Record<string, number>,
    error: r.error,
    created_at: r.createdAt.toISOString(),
    finished_at: r.finishedAt?.toISOString() ?? null,
    ...(origin.source === 'maps_scraper' ? { progress: (r.progress as ScraperProgressData | null) ?? null } : {}),
  };
}

/**
 * Prospecção (FR-PROS-001..006, FR-LEAD-001/005). Estimativa sem chamar o Google → execução confirmada em
 * job (`prospecting.run`) → normalização → resolução de identidade + deduplicação global → score-v1 →
 * histórico em search_run_results. Nunca altera leads, contatos ou negociações existentes.
 */
@Injectable()
export class ProspectingService implements OnModuleInit {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(PLACES_CLIENT) private readonly places: PlacesClient,
    private readonly jobs: JobsService,
    private readonly registry: JobRegistry,
    private readonly audit: AuditService,
    private readonly leads: LeadsService,
  ) {}

  onModuleInit() {
    this.registry.register<RunJob>(PROSPECTING_RUN_JOB, (data) => this.execute(data));
  }

  /** Verificação HTTP do site; com a Places simulada também é simulada (nada sai para a rede). */
  websiteReachable(url: string): Promise<boolean> {
    return this.places.simulated ? simulatedWebsiteReachable(url) : checkWebsite(url);
  }

  // --- orçamento ---

  private async limits(organizationId: string): Promise<Limits> {
    const s = await this.db.appSettings.findUnique({ where: { organizationId } });
    const daily = Math.min(this.config.PROSPECTING_DAILY_CALL_LIMIT, s?.dailyCallLimit ?? Infinity);
    const table = PriceTable.safeParse(s?.placesPriceTable);
    return { settings: s, daily, table: table.success ? table.data : null };
  }

  /**
   * Chamadas do dia (fuso de São Paulo): Text Search das execuções confirmadas hoje + Place Details pela
   * auditoria (`prospecting.details_fetched`), que conta cada chamada mesmo quando a mesma empresa é
   * consultada de novo no dia (details_fetched_at guarda só a última).
   */
  private async usedToday(tx: Tx, organizationId: string): Promise<Usage> {
    const [row] = await tx.$queryRawUnsafe<Usage[]>(
      `SELECT (SELECT COALESCE(SUM(calls_made), 0) FROM prospecting.search_runs
                 WHERE organization_id = $1::uuid AND confirmed_at >= ${DAY_START}
                   AND sku <> '${MAPS_SCRAPER_SKU}')::int AS search,
              (SELECT COUNT(*) FROM core.audit_log
                 WHERE organization_id = $1::uuid AND action = 'prospecting.details_fetched'
                   AND COALESCE(payload->>'place_id', '') NOT LIKE 'osm:%'
                   AND created_at >= ${DAY_START})::int AS details`,
      organizationId,
    );
    return row ?? { search: 0, details: 0 };
  }

  /** Fonte gratuita (OpenStreetMap): sem teto de dinheiro; o teto diário de chamadas continua valendo. */
  private get free() {
    return this.places.source === 'openstreetmap';
  }

  /** maps_scraper: contenção própria (buscas/dia, intervalo, 1 por vez, bloqueio) no lugar do teto de chamadas. */
  private get scraper() {
    return this.places instanceof MapsScraperClient ? this.places : null;
  }

  /**
   * Cota da coleta maps_scraper, derivada de search_runs (sku da coleta): buscas hoje por organização; intervalo
   * mínimo, 1 por vez e bloqueio após captcha valem para o servidor inteiro (o Google bloqueia o IP).
   */
  async scraperQuota(tx: Tx | Db, organizationId: string) {
    const c = this.config;
    const [row] = await tx.$queryRawUnsafe<
      { today: number; last_confirmed: Date | null; busy: boolean; last_block: Date | null }[]
    >(
      `SELECT (SELECT COUNT(*) FROM prospecting.search_runs WHERE organization_id = $1::uuid AND sku = $2
                 AND confirmed_at >= ${DAY_START})::int AS today,
              (SELECT MAX(confirmed_at) FROM prospecting.search_runs WHERE sku = $2) AS last_confirmed,
              EXISTS (SELECT 1 FROM prospecting.search_runs WHERE sku = $2 AND status IN ('QUEUED', 'RUNNING')) AS busy,
              (SELECT MAX(finished_at) FROM prospecting.search_runs WHERE sku = $2
                 AND error LIKE 'Bloqueio do Google%') AS last_block`,
      organizationId,
      MAPS_SCRAPER_SKU,
    );
    const now = Date.now();
    const next = row?.last_confirmed ? row.last_confirmed.getTime() + c.MAPS_SCRAPER_MIN_INTERVAL_MINUTES * 60_000 : 0;
    const blockedUntil = row?.last_block
      ? row.last_block.getTime() + c.MAPS_SCRAPER_BLOCK_COOLDOWN_HOURS * 3_600_000
      : 0;
    return {
      searches_per_day: c.MAPS_SCRAPER_DAILY_SEARCHES,
      searches_left_today: Math.max(0, c.MAPS_SCRAPER_DAILY_SEARCHES - (row?.today ?? 0)),
      max_results_per_search: c.MAPS_SCRAPER_MAX_RESULTS,
      min_interval_minutes: c.MAPS_SCRAPER_MIN_INTERVAL_MINUTES,
      next_allowed_at: next > now ? new Date(next).toISOString() : null,
      blocked_until: blockedUntil > now ? new Date(blockedUntil).toISOString() : null,
      busy: Boolean(row?.busy),
      neighborhood_mode_enabled: c.MAPS_SCRAPER_NEIGHBORHOOD_MODE === 'true',
    };
  }

  /**
   * Recusa a busca pela cota (ordem: bloqueio, 1 por vez, teto diário, intervalo). `skipInterval` (admin+, pedido
   * explícito) pula só o intervalo; bloqueio do Google, 1 por vez e teto diário valem sempre.
   */
  private assertScraperAllowed(q: ScraperQuota, skipInterval = false) {
    if (q.blocked_until)
      throw new AppError(
        503,
        'SCRAPER_BLOCKED',
        `O Google bloqueou a coleta (captcha/tráfego incomum). Novas buscas liberadas a partir de ${q.blocked_until}.`,
      );
    if (q.busy) throw conflict('SCRAPER_BUSY', 'Já existe uma coleta do Google Maps na fila ou rodando (1 por vez).');
    if (q.searches_left_today <= 0)
      throw new AppError(
        429,
        'SCRAPER_DAILY_LIMIT',
        `Limite de ${q.searches_per_day} buscas por dia no Google Maps atingido.`,
      );
    if (q.next_allowed_at && !skipInterval)
      throw new AppError(
        429,
        'SCRAPER_INTERVAL',
        `Intervalo mínimo de ${q.min_interval_minutes} min entre buscas; próxima a partir de ${q.next_allowed_at}.`,
      );
  }

  /** GET /v1/prospecting/source: fonte do servidor antes da estimativa (e a cota da coleta). */
  async sourceInfo(actor: Actor) {
    return {
      ...originOf(this.places.source),
      scraper_quota: this.scraper ? await this.scraperQuota(this.db, actor.organizationId) : null,
    };
  }

  /** Teto diário de chamadas ou de dinheiro atingido para a próxima chamada do SKU. */
  private exhausted(l: Limits, used: Usage, sku: string) {
    return used.search + used.details >= l.daily || (!this.free && overBudget(l.table, used, sku));
  }

  /** Chamadas de busca restantes hoje: menor entre o teto de chamadas e o que cabe no `daily_budget`. */
  private remainingCalls(l: Limits, used: Usage) {
    const byCalls = Math.max(0, l.daily - used.search - used.details);
    if (this.free || l.table?.daily_budget === undefined) return byCalls;
    let n = 0;
    while (n < byCalls && !overBudget(l.table, { ...used, search: used.search + n }, SEARCH_SKU)) n++;
    return n;
  }

  /** Reserva atômica de uma chamada (lock por organização): teto da busca, depois tetos diários. */
  private reserve(runId: string, organizationId: string, planned: number, l: Limits): Promise<Reservation> {
    return this.db.$transaction(async (tx) => {
      await lock(tx, `budget:${organizationId}`);
      const run = await tx.searchRun.findUniqueOrThrow({
        where: { id: runId },
        select: { callsMade: true, status: true },
      });
      // Encerrada pela varredura/reentrega (ex.: falso stall do BullMQ): a execução antiga para de gastar.
      if (run.status !== 'RUNNING' || run.callsMade >= planned) return 'search_cap';
      if (this.exhausted(l, await this.usedToday(tx, organizationId), SEARCH_SKU)) return 'daily_cap';
      await tx.searchRun.update({ where: { id: runId }, data: { callsMade: { increment: 1 } } });
      return 'ok';
    });
  }

  /** Prazo do conteúdo: Google = PLACES_CONTENT_TTL_HOURS (apagado ao vencer); OSM = revalidação (nunca apagado). */
  private ttlFor(placeId: string) {
    return isOsmPlace(placeId) ? OSM_REVALIDATE_MS : this.config.PLACES_CONTENT_TTL_HOURS * 3_600_000;
  }

  // --- estimativa e execução ---

  async estimate(actor: Actor, req: SearchRequest) {
    if (this.scraper) return this.estimateScrape(actor, req);
    const l = await this.limits(actor.organizationId);
    const { settings, table } = l;
    const planned = planCalls(req.max_calls, [
      this.config.PROSPECTING_MAX_CALLS_PER_SEARCH,
      settings?.maxCallsPerSearch,
    ]);
    const cost = this.free
      ? { amount: 0, currency: table?.currency ?? 'BRL', price_table_version: 'openstreetmap-sem-custo' }
      : table && settings?.placesPriceTableVersion
        ? estimateCost(planned, SEARCH_SKU, {
            currency: table.currency,
            version: settings.placesPriceTableVersion,
            per1000: table.per_1000,
          })
        : null;
    const used = await this.usedToday(this.db, actor.organizationId);
    const run = await this.db.searchRun.create({
      data: {
        organizationId: actor.organizationId,
        createdByUserId: actor.userId,
        segment: req.segment,
        city: req.city,
        radiusM: req.radius_m,
        maxCalls: req.max_calls,
        callsPlanned: planned,
        sku: this.free ? OSM_SKU : SEARCH_SKU,
        fieldMask: this.free ? [...OSM_FIELDS] : [...SEARCH_FIELD_MASK],
        estimatedCostAmount: cost?.amount ?? null,
        estimatedCostCurrency: cost?.currency ?? null,
        priceTableVersion: cost?.price_table_version ?? null,
        estimateExpiresAt: new Date(Date.now() + ESTIMATE_TTL_MS),
      },
    });
    return {
      estimate_id: run.id,
      request: { segment: run.segment, city: run.city, radius_m: run.radiusM, max_calls: run.maxCalls },
      calls_planned: run.callsPlanned,
      sku: run.sku,
      field_mask: run.fieldMask,
      estimated_cost: cost,
      daily_budget_remaining_calls: this.remainingCalls(l, used),
      ...originOf(this.places.source),
      expires_at: run.estimateExpiresAt.toISOString(),
    };
  }

  /** maps_scraper: 1 job por busca, sem custo de API; a cota é conferida aqui (cedo) e de novo na confirmação. */
  private async estimateScrape(actor: Actor, req: SearchRequest) {
    const quota = await this.scraperQuota(this.db, actor.organizationId);
    if (req.mode === 'neighborhoods' && !quota.neighborhood_mode_enabled)
      throw unprocessable(
        'NEIGHBORHOOD_MODE_DISABLED',
        'Modo bairro a bairro desligado no servidor (MAPS_SCRAPER_NEIGHBORHOOD_MODE).',
      );
    const skipInterval = req.skip_interval === true;
    if (skipInterval && ROLE_RANK[actor.role] < ROLE_RANK.admin)
      throw forbidden('Só administradores podem buscar antes do intervalo mínimo.');
    this.assertScraperAllowed(quota, skipInterval);
    const options: ScraperOptions = scraperOptionsOf(req);
    const run = await this.db.searchRun.create({
      data: {
        organizationId: actor.organizationId,
        createdByUserId: actor.userId,
        segment: req.segment,
        city: req.city,
        radiusM: req.radius_m,
        maxCalls: req.max_calls,
        callsPlanned: 1,
        sku: MAPS_SCRAPER_SKU,
        fieldMask: [...MAPS_SCRAPER_FIELDS],
        estimatedCostAmount: 0,
        estimatedCostCurrency: 'BRL',
        priceTableVersion: SCRAPER_PRICE_VERSION,
        // skip_interval fica fora de ScraperOptions: não aparece na execução devolvida pela API.
        options: { ...options, ...(skipInterval ? { skip_interval: true } : {}) } as unknown as Prisma.InputJsonValue,
        estimateExpiresAt: new Date(Date.now() + ESTIMATE_TTL_MS),
      },
    });
    return {
      estimate_id: run.id,
      request: requestOf(run),
      calls_planned: 1,
      sku: run.sku,
      field_mask: run.fieldMask,
      estimated_cost: { amount: 0, currency: 'BRL', price_table_version: SCRAPER_PRICE_VERSION },
      daily_budget_remaining_calls: quota.searches_left_today,
      ...originOf(this.places.source),
      scraper_quota: quota,
      expires_at: run.estimateExpiresAt.toISOString(),
    };
  }

  async confirm(actor: Actor, estimateId: string, idempotencyKey: string) {
    const run = await this.db.searchRun.findFirst({ where: { id: estimateId, organizationId: actor.organizationId } });
    if (!run) throw notFound('Estimativa');
    if (run.status) throw conflict('ESTIMATE_ALREADY_USED', 'Estimativa já confirmada; gere uma nova.');
    if (run.estimateExpiresAt <= new Date()) throw conflict('ESTIMATE_EXPIRED', 'Estimativa expirada; gere uma nova.');
    // Estimativa de outra fonte (servidor trocou de PLACES_PROVIDER no meio): gere uma nova.
    if ((run.sku === MAPS_SCRAPER_SKU) !== Boolean(this.scraper))
      throw conflict('ESTIMATE_SOURCE_CHANGED', 'A fonte de prospecção mudou; gere uma nova estimativa.');
    if (!this.scraper) {
      const l = await this.limits(actor.organizationId);
      if (this.exhausted(l, await this.usedToday(this.db, actor.organizationId), SEARCH_SKU))
        throw new AppError(429, 'BUDGET_EXCEEDED', 'Teto diário (chamadas ou orçamento) da Places atingido.');
    }
    const intervalSkipped = (run.options as { skip_interval?: unknown } | null)?.skip_interval === true;
    const confirmed = await this.db.$transaction(async (tx) => {
      if (this.scraper) {
        // Lock global: duas confirmações simultâneas nunca passam juntas pela cota (1 por vez, intervalo).
        await lock(tx, 'maps_scraper:quota');
        this.assertScraperAllowed(await this.scraperQuota(tx, actor.organizationId), intervalSkipped);
      }
      const { count } = await tx.searchRun.updateMany({
        where: { id: run.id, status: null },
        data: { status: 'QUEUED', confirmedAt: new Date(), idempotencyKey },
      });
      if (count === 0) throw conflict('ESTIMATE_ALREADY_USED', 'Estimativa já confirmada; gere uma nova.');
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'prospecting.search_confirmed',
        targetType: 'search_run',
        targetId: run.id,
        payload: {
          calls_planned: run.callsPlanned,
          sku: run.sku,
          simulated: this.places.simulated,
          source: this.places.source,
          ...(intervalSkipped ? { interval_skipped: true } : {}),
        },
      });
      return tx.searchRun.findUniqueOrThrow({ where: { id: run.id } });
    });
    try {
      // jobId = execução e 1 tentativa: reenfileirar ou retentar nunca gasta chamadas em dobro.
      await this.jobs.enqueue<RunJob>(
        PROSPECTING_RUN_JOB,
        { organizationId: actor.organizationId, runId: run.id },
        { jobId: run.id, attempts: 1 },
      );
    } catch {
      await this.db.searchRun.update({
        where: { id: run.id },
        data: { status: 'FAILED', error: 'fila indisponível', finishedAt: new Date() },
      });
      throw new AppError(503, 'QUEUE_UNAVAILABLE', 'Fila de jobs indisponível; tente de novo.');
    }
    return runView(confirmed, originOf(this.places.source));
  }

  /** Worker: grade de buscas com tetos → persistência com deduplicação → contagens. */
  async execute({ organizationId, runId }: RunJob) {
    const run = await this.db.searchRun.findFirst({ where: { id: runId, organizationId } });
    if (!run || (run.status !== 'QUEUED' && run.status !== 'RUNNING')) return { skipped: true };
    // RUNNING na entrada = reentrega depois que o worker caiu no meio: não repete chamadas já pagas.
    if (run.status === 'RUNNING') {
      await this.finishInterrupted(run.id, { status: 'RUNNING' });
      return runView(
        await this.db.searchRun.findUniqueOrThrow({ where: { id: run.id } }),
        originOf(this.places.source),
      );
    }
    // Condicional: a varredura de execuções presas pode ter encerrado esta execução antes.
    const { count: started } = await this.db.searchRun.updateMany({
      where: { id: run.id, status: 'QUEUED' },
      data: { status: 'RUNNING', startedAt: new Date() },
    });
    if (started === 0) return { skipped: true };
    if (this.scraper) return this.executeScrape(this.scraper, run, organizationId);
    let error: string | null;
    let stopped: string | null = null;
    try {
      const l = await this.limits(organizationId);
      const result = await runGridSearch(
        this.places,
        {
          segment: run.segment,
          city: run.city,
          radiusM: run.radiusM,
          maxResults: this.config.PROSPECTING_MAX_RESULTS_PER_SEARCH,
        },
        () => this.reserve(run.id, organizationId, run.callsPlanned, l),
      );
      ({ error, stopped } = result);
      for (const place of result.places) await this.persistCandidate(organizationId, run.id, place);
    } catch (err) {
      error = err instanceof PlacesApiError ? err.message : 'erro ao processar resultados';
      logger.event('error', 'prospecting_run_failed', { runId, error: err as Error });
    }
    const counts = await this.counts(run.id);
    const status = error ? 'FAILED' : stopped === 'daily_cap' ? 'BUDGET_EXCEEDED' : 'COMPLETED';
    await this.db.searchRun.updateMany({
      where: { id: run.id, status: 'RUNNING' },
      data: { ...counts, status, error, finishedAt: new Date() },
    });
    return runView(await this.db.searchRun.findUniqueOrThrow({ where: { id: run.id } }), originOf(this.places.source));
  }

  /**
   * maps_scraper: cria o job no serviço, acompanha por polling e grava as empresas a cada poll (os pinos vão
   * aparecendo no mapa), com details já preenchidos e score-site-v1. Progresso + registro "Ao vivo" em
   * search_runs.progress. Captcha/bloqueio → FAILED com SCRAPER_BLOCK_ERROR (a cota pausa novas buscas).
   */
  private async executeScrape(client: MapsScraperClient, run: SearchRun, organizationId: string) {
    try {
      return await this.scrape(client, run, organizationId);
    } finally {
      // Erro fora do try da coleta (bairros, primeiro save, contagens): nunca deixa RUNNING, que bloquearia novas
      // coletas. No caminho normal a execução já saiu de RUNNING e isto não muda nada.
      await this.db.searchRun
        .updateMany({
          where: { id: run.id, status: 'RUNNING' },
          data: { status: 'FAILED', error: 'erro ao processar resultados', finishedAt: new Date() },
        })
        .catch(() => undefined);
    }
  }

  private async scrape(client: MapsScraperClient, run: SearchRun, organizationId: string) {
    const opts = scraperOptionsOf(run.options);
    const log: ScraperLogEntry[] = [];
    const push = (stage: ScraperStage, message: string) => {
      log.push({ at: new Date().toISOString(), stage, message });
      if (log.length > LOG_MAX) log.shift();
    };
    let keywords = [`${run.segment} em ${run.city}`];
    if (opts.mode === 'neighborhoods') {
      const names = await client.neighborhoods(run.city, run.radiusM, this.config.MAPS_SCRAPER_MAX_NEIGHBORHOODS);
      if (names.length) {
        keywords = names.map((n) => `${run.segment} em ${n}, ${run.city}`);
        push('queued', `Bairro a bairro: ${names.length} bairros`);
      } else push('queued', 'Bairros não encontrados: buscando a cidade inteira');
    }
    push('queued', STAGE_MESSAGE.queued);
    let progress: ScraperProgressData = { stage: 'queued', percent: 0, places: 0, log };
    let alive = true;
    const save = async (extra: Prisma.SearchRunUpdateManyMutationInput = {}) => {
      const { count } = await this.db.searchRun.updateMany({
        where: { id: run.id, status: 'RUNNING' },
        data: {
          progress: { ...progress, log: [...log] } as unknown as Prisma.InputJsonValue,
          ...(await this.counts(run.id)),
          ...extra,
        },
      });
      alive = count > 0;
    };
    await save({ callsMade: 1 });
    const seen = new Map<string, string>();
    let error: string | null = null;
    let finalStage: ScraperStage = 'done';
    try {
      await client.run(
        {
          name: `${run.segment} em ${run.city}`,
          keywords,
          maxResults: this.config.MAPS_SCRAPER_MAX_RESULTS,
          enrichContacts: opts.enrich_contacts,
          readReviews: opts.read_reviews,
          maxTimeS: this.config.MAPS_SCRAPER_JOB_TIMEOUT_S,
        },
        async (t) => {
          const stage = t.stage === 'blocked' || t.stage === 'failed' ? progress.stage : t.stage;
          if (stage !== progress.stage) push(stage, STAGE_MESSAGE[stage]);
          let added = 0;
          for (const p of t.places) {
            const sig = JSON.stringify(p);
            if (seen.get(p.id) === sig) continue;
            if (!seen.has(p.id)) added++;
            seen.set(p.id, sig);
            await this.persistScraped(organizationId, run, p);
          }
          if (added) push(stage, `+${added} empresas (${t.places.length} no total)`);
          progress = { stage, percent: t.percent, places: t.places.length, log };
          await save();
        },
        () => Promise.resolve(!alive),
      );
    } catch (err) {
      if (err instanceof ScraperBlockedError) {
        error = SCRAPER_BLOCK_ERROR;
        finalStage = 'blocked';
        logger.event('warn', 'maps_scraper_blocked', { runId: run.id, places: seen.size });
        await this.db.$transaction((tx) =>
          this.audit.record(tx, {
            organizationId,
            actorUserId: null,
            action: 'prospecting.scraper_blocked',
            targetType: 'search_run',
            targetId: run.id,
            payload: { places: seen.size, cooldown_hours: this.config.MAPS_SCRAPER_BLOCK_COOLDOWN_HOURS },
          }),
        );
      } else {
        error = err instanceof PlacesApiError ? err.message : 'erro ao processar resultados';
        finalStage = 'failed';
        logger.event('error', 'prospecting_run_failed', { runId: run.id, error: err as Error });
      }
    }
    push(
      finalStage,
      finalStage === 'done' ? `${STAGE_MESSAGE.done}: ${seen.size} empresas` : (error ?? STAGE_MESSAGE[finalStage]),
    );
    progress = { ...progress, stage: finalStage, percent: finalStage === 'done' ? 100 : progress.percent, log };
    const counts = await this.counts(run.id);
    await this.db.searchRun.updateMany({
      where: { id: run.id, status: 'RUNNING' },
      data: {
        ...counts,
        progress: { ...progress, log: [...log] } as unknown as Prisma.InputJsonValue,
        status: error ? 'FAILED' : 'COMPLETED',
        error,
        finishedAt: new Date(),
      },
    });
    return runView(await this.db.searchRun.findUniqueOrThrow({ where: { id: run.id } }), originOf(this.places.source));
  }

  /** Um lugar coletado: candidato (identidade, histórico, proveniência) + details já vindos da coleta + score-site-v1. */
  private async persistScraped(organizationId: string, run: SearchRun, p: ScrapedPlace) {
    await this.persistCandidate(organizationId, run.id, p);
    const website = p.websiteUri;
    const social = isSocialOnly(website);
    const s = scoreSiteV1({
      segment: run.segment,
      websiteUri: website,
      websiteIsSocialOnly: social,
      websiteReachable: null,
      rating: p.rating,
      userRatingCount: p.userRatingCount,
      phone: p.nationalPhoneNumber,
      businessStatus: p.businessStatus,
    });
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.ttlFor(p.id));
    const domain = normalizeDomain(website);
    const phone = normalizePhone(p.nationalPhoneNumber);
    await this.db.$transaction(async (tx) => {
      await lock(tx, `place:${organizationId}:${p.id}`);
      // Telefone digitado no CRM (phone_owned_at) vence o da coleta: nova busca não o sobrescreve.
      const owned = await tx.company.findUnique({
        where: { organizationId_placeId: { organizationId, placeId: p.id } },
        select: { phoneOwnedAt: true },
      });
      const keepPhone = owned?.phoneOwnedAt != null;
      const company = await tx.company.update({
        where: { organizationId_placeId: { organizationId, placeId: p.id } },
        data: {
          websiteUri: website,
          nationalPhoneNumber: p.nationalPhoneNumber,
          rating: p.rating,
          userRatingCount: p.userRatingCount,
          photoCount: null,
          scrapedExtras: p.extras as unknown as Prisma.InputJsonValue,
          detailsFetchedAt: now,
          detailsExpiresAt: expiresAt,
          normalizedDomain: domain,
          ...(keepPhone ? {} : { normalizedPhone: phone, hasPhone: Boolean(p.nationalPhoneNumber) }),
          hasWebsite: Boolean(website),
          websiteIsSocialOnly: social,
          websiteReachable: null,
          websiteCheckedAt: null,
          score: s.score,
          scoreBreakdown: s.breakdown as unknown as Prisma.InputJsonValue,
          rulesVersion: s.rulesVersion,
        },
      });
      await tx.searchRunResult.updateMany({
        where: { searchRunId: run.id, companyId: company.id },
        data: { score: s.score },
      });
      if (domain && phone) await this.reviewDomainPhone(tx, organizationId, company.id, run.id, domain, phone, p);
    });
  }

  /** Domínio + telefone iguais a outra empresa (confiança média): revisão humana, nunca unifica sozinha. */
  private async reviewDomainPhone(
    tx: Tx,
    org: string,
    companyId: string,
    runId: string | null,
    domain: string,
    phone: string,
    p: { id: string; displayName: string | null; formattedAddress: string | null },
  ) {
    const same = await tx.company.findFirst({
      where: { organizationId: org, normalizedDomain: domain, normalizedPhone: phone, id: { not: companyId } },
      orderBy: { createdAt: 'asc' },
    });
    if (same) await this.ensureReview(tx, org, runId, companyId, same.id, resolveIdentity({ byDomainPhone: same }), p);
  }

  /**
   * Retenção da Places (docs/reports/fase-1.3/places.md §5). Apaga o conteúdo vencido do Google — nome,
   * endereço, coordenadas, tipos, situação (expires_at) e site, telefone, nota, avaliações, fotos
   * (details_expires_at) — e as cópias dele: valores do Google nos motivos do score, nome/endereço nas
   * revisões de duplicata, chave nome+endereço em claro (vira hash). Mantém place_id, sinais próprios
   * (has_website...), score/rules_version, status comercial, *_fetched_at e todo dado do CRM. Telefone e
   * domínio normalizados ficam só em empresa com lead (opt-out, conversa, deduplicação de empresa
   * trabalhada; ponto em aberto no relatório). Idempotente; o worker roda periodicamente.
   * Conteúdo do OpenStreetMap (place_id `osm:`) é ODbL: nunca é apagado aqui; expires_at só marca revalidação.
   */
  async purgeExpiredPlacesContent() {
    const search = await this.db.$executeRaw`
      UPDATE prospecting.companies SET display_name = NULL, formatted_address = NULL, latitude = NULL,
        longitude = NULL, types = '{}', business_status = NULL, updated_at = now()
      WHERE expires_at <= now() AND place_id NOT LIKE 'osm:%' AND (display_name IS NOT NULL OR formatted_address IS NOT NULL
        OR latitude IS NOT NULL OR longitude IS NOT NULL OR business_status IS NOT NULL OR cardinality(types) > 0)`;
    const details = await this.db.$executeRaw`
      UPDATE prospecting.companies c SET website_uri = NULL, national_phone_number = NULL, rating = NULL,
        user_rating_count = NULL, photo_count = NULL, scraped_extras = NULL,
        normalized_phone = CASE WHEN l.id IS NULL THEN NULL ELSE c.normalized_phone END,
        normalized_domain = CASE WHEN l.id IS NULL THEN NULL ELSE c.normalized_domain END,
        score_breakdown = CASE WHEN jsonb_typeof(c.score_breakdown) = 'array' THEN (
          SELECT COALESCE(jsonb_agg(CASE WHEN e->>'reason' ~ '[0-9]'
            THEN jsonb_set(e, '{reason}', to_jsonb('valor do Google expirado (retenção)'::text)) ELSE e END
            ORDER BY i), '[]'::jsonb)
          FROM jsonb_array_elements(c.score_breakdown) WITH ORDINALITY AS t(e, i)) ELSE c.score_breakdown END,
        updated_at = now()
      FROM prospecting.companies c2
        LEFT JOIN prospecting.leads l ON l.organization_id = c2.organization_id AND l.company_id = c2.id
      WHERE c2.id = c.id AND c.details_expires_at <= now() AND c.place_id NOT LIKE 'osm:%'
        AND (c.website_uri IS NOT NULL
        OR c.national_phone_number IS NOT NULL OR c.rating IS NOT NULL OR c.user_rating_count IS NOT NULL
        OR c.photo_count IS NOT NULL OR c.scraped_extras IS NOT NULL
        OR (l.id IS NULL AND (c.normalized_phone IS NOT NULL OR c.normalized_domain IS NOT NULL))
        OR (jsonb_typeof(c.score_breakdown) = 'array'
            AND jsonb_path_exists(c.score_breakdown, '$[*].reason ? (@ like_regex "[0-9]")')))`;
    const reviews = await this.db.$executeRaw`
      UPDATE prospecting.company_match_reviews r
        SET candidate_data = r.candidate_data - 'display_name' - 'formatted_address', updated_at = now()
      FROM prospecting.companies c
      WHERE c.id = r.candidate_company_id AND c.expires_at <= now() AND c.place_id NOT LIKE 'osm:%'
        AND jsonb_exists_any(r.candidate_data, array['display_name', 'formatted_address'])`;
    // Chaves gravadas em claro antes do hash (mesma fórmula de nameAddressKey).
    const keys = await this.db.$executeRaw`
      UPDATE prospecting.companies
        SET normalized_name_address_key = encode(sha256(convert_to(normalized_name_address_key, 'UTF8')), 'hex')
      WHERE normalized_name_address_key LIKE '%|%'`;
    // ADR-04 (complemento 2): número copiado da Google para a conversa expira com ela enquanto o cliente
    // não responder. Conversa e histórico ficam; updated_at intacto (ordem do inbox).
    const contacts = await this.db.$executeRaw`
      UPDATE messaging.conversations cv SET contact_address = NULL, contact_address_source = NULL
      FROM prospecting.leads l
        JOIN prospecting.companies c ON c.organization_id = l.organization_id AND c.id = l.company_id
      WHERE l.organization_id = cv.organization_id AND l.id = cv.lead_id
        AND cv.contact_address_source = 'GOOGLE_PLACES' AND cv.contact_address IS NOT NULL
        AND COALESCE(c.details_expires_at, c.expires_at) <= now()
        AND NOT EXISTS (SELECT 1 FROM messaging.messages m
          WHERE m.conversation_id = cv.id AND m.direction = 'INBOUND')`;
    if (search + details + reviews + keys + contacts > 0)
      logger.event('info', 'places_retention_purged', { search, details, reviews, keys, contacts });
    return { search, details, reviews, keys, contacts };
  }

  /** Encerra como FAILED com as contagens do que já foi gravado; `where` evita corrida com execução viva. */
  private async finishInterrupted(runId: string, where: Prisma.SearchRunWhereInput) {
    const counts = await this.counts(runId);
    const { count } = await this.db.searchRun.updateMany({
      where: { id: runId, ...where },
      data: { ...counts, status: 'FAILED', error: RUN_INTERRUPTED, finishedAt: new Date() },
    });
    return count > 0;
  }

  /**
   * Varredura do worker: QUEUED/RUNNING sem progresso (updated_at; reserve() atualiza a cada chamada) há mais
   * de PROSPECTING_STALE_RUN_MINUTES e sem job vivo na fila → FAILED. Nunca reexecuta (não gasta de novo).
   */
  async recoverStuckRuns(staleMs = this.config.PROSPECTING_STALE_RUN_MINUTES * 60_000) {
    const cutoff = new Date(Date.now() - staleMs);
    const stale = await this.db.searchRun.findMany({
      where: { status: { in: ['QUEUED', 'RUNNING'] }, updatedAt: { lt: cutoff } },
      select: { id: true, status: true },
      orderBy: { updatedAt: 'asc' },
      take: 100,
    });
    let recovered = 0;
    for (const r of stale) {
      const state = await this.jobs.state(r.id);
      if (state && JOB_ALIVE.has(state)) continue;
      if (await this.finishInterrupted(r.id, { status: r.status, updatedAt: { lt: cutoff } })) {
        recovered++;
        logger.event('warn', 'prospecting_run_recovered', {
          runId: r.id,
          from: r.status,
          jobState: state ?? 'missing',
        });
      }
    }
    return recovered;
  }

  /**
   * Um candidato, numa transação curta com locks (place_id, depois nome+endereço): upsert da empresa por
   * (organização, place_id) com ON CONFLICT, identidade, motivo de exclusão e histórico idempotente.
   */
  private persistCandidate(organizationId: string, runId: string, p: PlaceSummary) {
    const nak = nameAddressKey(p.displayName, p.formattedAddress);
    return this.db.$transaction(async (tx) => {
      await lock(tx, `place:${organizationId}:${p.id}`);
      if (nak) await lock(tx, `nak:${organizationId}:${nak}`);
      const existing = await tx.company.findUnique({
        where: { organizationId_placeId: { organizationId, placeId: p.id } },
        select: { id: true },
      });
      const suspects =
        existing || !nak
          ? []
          : await tx.company.findMany({
              where: { organizationId, normalizedNameAddressKey: nak },
              include: { lead: { select: { id: true } } },
              orderBy: { createdAt: 'asc' },
              take: 20,
            });
      // Suspeita preferida: a que já tem trabalho comercial.
      const suspect = suspects.find((s) => s.lead || s.prospectingStatus !== 'NEW') ?? suspects[0] ?? null;
      const identity = resolveIdentity({ byPlaceId: existing, byNameAddress: suspect });

      const now = new Date();
      const expiresAt = new Date(now.getTime() + this.ttlFor(p.id));
      const provisional = scoreV1({
        details: null,
        signals: { hasWebsite: null, websiteIsSocialOnly: null, websiteReachable: null },
      });
      // Re-visto: renova só campos da busca e fetched_at/expires_at; status comercial, score e details intactos.
      const [upserted] = await tx.$queryRaw<[{ id: string }]>`
        INSERT INTO prospecting.companies (organization_id, place_id, normalized_name_address_key, display_name,
          formatted_address, latitude, longitude, types, business_status, fetched_at, expires_at,
          score, score_breakdown, rules_version)
        VALUES (${organizationId}::uuid, ${p.id}, ${nak}, ${p.displayName}, ${p.formattedAddress},
          ${p.location?.lat ?? null}::float8, ${p.location?.lng ?? null}::float8, ${p.types}::text[],
          ${p.businessStatus}, ${now}::timestamptz, ${expiresAt}::timestamptz,
          ${provisional.score}, ${JSON.stringify(provisional.breakdown)}::jsonb, ${provisional.rulesVersion})
        ON CONFLICT (organization_id, place_id) DO UPDATE SET
          normalized_name_address_key = EXCLUDED.normalized_name_address_key,
          display_name = EXCLUDED.display_name,
          formatted_address = EXCLUDED.formatted_address,
          latitude = EXCLUDED.latitude,
          longitude = EXCLUDED.longitude,
          types = EXCLUDED.types,
          business_status = EXCLUDED.business_status,
          fetched_at = EXCLUDED.fetched_at,
          expires_at = EXCLUDED.expires_at,
          updated_at = now()
        RETURNING id`;
      const companyId = upserted.id;

      if (!identity.sameCompany && identity.matched) {
        await this.ensureReview(tx, organizationId, runId, companyId, identity.matched.id, identity, p);
      }
      const company = await tx.company.findUniqueOrThrow({ where: { id: companyId }, include: { lead: LEAD_SELECT } });
      const state = await this.classify(tx, organizationId, company);
      const match: Match = state.pending ?? {
        method: identity.method,
        confidence: identity.confidence,
        matchedCompanyId: identity.matched?.id ?? null,
      };
      await tx.searchRunResult.createMany({
        data: [
          {
            organizationId,
            searchRunId: runId,
            companyId,
            isNew: state.exclusion === null,
            exclusionReason: state.exclusion,
            matchMethod: match.method,
            matchConfidence: match.confidence,
            score: scoreOf(company, now).score,
          },
        ],
        skipDuplicates: true,
      });
      const source = await tx.leadSource.findFirst({ where: { organizationId, companyId, searchRunId: runId } });
      if (!source) {
        await tx.leadSource.create({
          data: {
            organizationId,
            companyId,
            searchRunId: runId,
            source: this.places.source,
            placeId: p.id,
            fieldsRequested: this.free
              ? [...OSM_FIELDS]
              : this.scraper
                ? [...MAPS_SCRAPER_FIELDS]
                : [...SEARCH_FIELD_MASK],
            fetchedAt: now,
            expiresAt,
          },
        });
      }
    });
  }

  /** Revisão PENDING única por par (candidato, suspeita); nunca unifica sozinha. */
  private async ensureReview(
    tx: Tx,
    organizationId: string,
    runId: string | null,
    candidateCompanyId: string,
    suspectedCompanyId: string,
    m: { method: MatchMethod; confidence: MatchConfidence },
    p: { id: string; displayName: string | null; formattedAddress: string | null },
  ) {
    const exists = await tx.companyMatchReview.findFirst({
      where: { organizationId, candidateCompanyId, suspectedCompanyId },
      select: { id: true },
    });
    if (exists) return;
    await tx.companyMatchReview.create({
      data: {
        organizationId,
        searchRunId: runId,
        candidateCompanyId,
        suspectedCompanyId,
        method: m.method,
        confidence: m.confidence,
        candidateData: { place_id: p.id, display_name: p.displayName, formatted_address: p.formattedAddress },
      },
    });
  }

  private async suppressed(tx: Tx, organizationId: string, c: CompanyWithLead) {
    const or: Prisma.ContactSuppressionWhereInput[] = [{ companyId: c.id }];
    if (c.lead) or.push({ leadId: c.lead.id });
    if (c.normalizedPhone) or.push({ normalizedContact: c.normalizedPhone });
    const hit = await tx.contactSuppression.findFirst({
      where: { organizationId, revokedAt: null, OR: or },
      select: { id: true },
    });
    return Boolean(hit);
  }

  private async exclusionOf(tx: Tx, organizationId: string, c: CompanyWithLead) {
    return exclusionFor({
      prospectingStatus: c.prospectingStatus,
      lead: c.lead,
      suppressed: await this.suppressed(tx, organizationId, c),
    });
  }

  /**
   * Motivo de exclusão atual (FR-LEAD-005): o da própria empresa e o herdado de suspeitas de confiança média
   * ou confirmadas como a mesma empresa; LOW pendente não filtra, mantém o candidato em "incertos".
   */
  private async classify(tx: Tx, organizationId: string, c: CompanyWithLead) {
    const reviews = await tx.companyMatchReview.findMany({
      where: { organizationId, candidateCompanyId: c.id, status: { not: 'CONFIRMED_DIFFERENT' } },
      include: { suspectedCompany: { include: { lead: LEAD_SELECT } } },
      orderBy: { createdAt: 'asc' },
    });
    const reasons = [await this.exclusionOf(tx, organizationId, c)];
    let duplicateOfLeadId: string | null = null;
    for (const r of reviews) {
      if (r.status !== 'CONFIRMED_SAME' && r.confidence !== 'MEDIUM') continue;
      const inherited = await this.exclusionOf(tx, organizationId, r.suspectedCompany);
      reasons.push(inherited);
      if (inherited) duplicateOfLeadId ??= r.suspectedCompany.lead?.id ?? null;
    }
    const p = reviews.find((r) => r.status === 'PENDING');
    return {
      exclusion: topExclusion(reasons),
      duplicateOfLeadId,
      pending: p ? { method: p.method, confidence: p.confidence, matchedCompanyId: p.suspectedCompanyId } : null,
    };
  }

  private async counts(runId: string) {
    const groups = await this.db.searchRunResult.groupBy({
      by: ['exclusionReason', 'matchConfidence'],
      where: { searchRunId: runId },
      _count: { _all: true },
    });
    const c = { candidatesCount: 0, newCount: 0, filteredCount: 0, uncertainCount: 0 };
    const byReason: Record<string, number> = {};
    for (const g of groups) {
      const n = g._count._all;
      c.candidatesCount += n;
      const bucket = bucketOf(g.exclusionReason, g.matchConfidence);
      if (bucket === 'new') c.newCount += n;
      else if (bucket === 'uncertain') c.uncertainCount += n;
      else {
        c.filteredCount += n;
        byReason[g.exclusionReason!] = (byReason[g.exclusionReason!] ?? 0) + n;
      }
    }
    return { ...c, filteredByReason: byReason };
  }

  // --- leitura ---

  private async confirmedRun(organizationId: string, runId: string) {
    const run = await this.db.searchRun.findFirst({ where: { id: runId, organizationId, status: { not: null } } });
    if (!run) throw notFound('Execução');
    return run;
  }

  /**
   * Origem da execução (simulada? Google ou OpenStreetMap?): vem da auditoria da confirmação (append-only),
   * não da config atual. Execuções antigas sem `source` no payload eram Google/simulada.
   */
  private async runOrigins(ids: string[]) {
    const rows = await this.db.auditLog.findMany({
      where: { action: 'prospecting.search_confirmed', targetType: 'search_run', targetId: { in: ids } },
      select: { targetId: true, payload: true },
    });
    const byRun = new Map(
      rows.map((r) => {
        const p = r.payload as { simulated?: unknown; source?: unknown };
        const origin: RunOrigin = {
          simulated: p.simulated === true,
          source: p.source === 'openstreetmap' || p.source === 'maps_scraper' ? p.source : 'google_places',
        };
        return [r.targetId, origin];
      }),
    );
    return (id: string) => byRun.get(id) ?? originOf(this.places.source);
  }

  async getRun(actor: Actor, runId: string) {
    const run = await this.confirmedRun(actor.organizationId, runId);
    return { ...runView(run, (await this.runOrigins([run.id]))(run.id)), request: requestOf(run) };
  }

  async listRuns(actor: Actor, q: { cursor?: string; limit: number }) {
    const rows = await this.db.searchRun.findMany({
      where: { organizationId: actor.organizationId, status: { not: null } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      take: q.limit + 1,
    });
    const items = rows.slice(0, q.limit);
    const origin = await this.runOrigins(items.map((r) => r.id));
    return {
      items: items.map((r) => ({
        ...runView(r, origin(r.id)),
        request: requestOf(r),
      })),
      next_cursor: rows.length > q.limit ? (items.at(-1)?.id ?? null) : null,
    };
  }

  async candidates(actor: Actor, runId: string, q: { view: CandidateView; cursor?: string; limit: number }) {
    const run = await this.confirmedRun(actor.organizationId, runId);
    const rows = await this.db.searchRunResult.findMany({
      where: { organizationId: actor.organizationId, searchRunId: run.id, ...VIEW_WHERE[q.view] },
      include: { company: { include: { lead: LEAD_SELECT } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      take: q.limit + 1,
    });
    const page = rows.slice(0, q.limit);
    const reviews = await this.db.companyMatchReview.findMany({
      where: {
        organizationId: actor.organizationId,
        candidateCompanyId: { in: page.map((r) => r.companyId) },
        status: { not: 'CONFIRMED_DIFFERENT' },
      },
      include: { suspectedCompany: { select: { lead: { select: { id: true } } } } },
    });
    const now = new Date();
    const { simulated, source } = (await this.runOrigins([run.id]))(run.id);
    return {
      items: page.map((r) => {
        const review = reviews.find((v) => v.candidateCompanyId === r.companyId);
        const matchedCompanyId =
          r.matchMethod === 'PLACE_ID'
            ? r.companyId
            : r.matchMethod === 'NONE'
              ? null
              : (review?.suspectedCompanyId ?? null);
        return candidateView(
          r.company,
          {
            method: r.matchMethod,
            confidence: r.matchConfidence,
            matchedCompanyId,
            exclusion: r.exclusionReason,
            duplicateOfLeadId: r.exclusionReason ? (review?.suspectedCompany.lead?.id ?? null) : null,
            simulated,
            source,
          },
          now,
        );
      }),
      counts: {
        new: run.newCount,
        previous: run.filteredCount,
        uncertain: run.uncertainCount,
        previous_by_reason: run.filteredByReason as Record<string, number>,
      },
      next_cursor: rows.length > q.limit ? (page.at(-1)?.id ?? null) : null,
    };
  }

  // --- Place Details sob demanda (FR-PROS-005) ---

  async details(actor: Actor, placeId: string) {
    const org = actor.organizationId;
    const company = await this.db.company.findUnique({
      where: { organizationId_placeId: { organizationId: org, placeId } },
    });
    if (!company) throw notFound('Candidato');
    const now = new Date();
    const osm = isOsmPlace(placeId);
    // Details ainda no prazo: não consulta o Google de novo (OSM: só revalida depois de 30 dias).
    if (!(company.detailsFetchedAt && company.detailsExpiresAt && company.detailsExpiresAt > now)) {
      const l = await this.limits(org);
      // shortcut: o teto diário dos details é checado antes da chamada sem reserva atômica (ação manual, uma por vez); reservar como na busca se houver uso em lote.
      // OpenStreetMap: detalhes sem custo e fora do teto (uma consulta Overpass por id).
      if (!osm && this.exhausted(l, await this.usedToday(this.db, org), DETAILS_SKU))
        throw new AppError(429, 'BUDGET_EXCEEDED', 'Teto diário (chamadas ou orçamento) da Places atingido.');
      // maps_scraper não tem consulta avulsa: os dados vêm com a busca; vencidos, só refazendo a busca.
      if (this.scraper && !osm)
        throw conflict(
          'SCRAPER_REFETCH_REQUIRED',
          'Dados do Google Maps vencidos (retenção); refaça a busca para atualizar esta empresa.',
        );
      // Empresa OSM com o servidor em outra fonte: não manda id do OSM para a Google.
      if (osm && !this.free)
        throw new AppError(
          409,
          'SOURCE_DISABLED',
          'Fonte OpenStreetMap desligada (PLACES_PROVIDER); detalhes indisponíveis.',
        );
      let d;
      try {
        d = await this.places.details(placeId);
      } catch (err) {
        logger.event('warn', 'places_details_failed', { error: (err as Error).message });
        throw new AppError(
          503,
          'PLACES_UNAVAILABLE',
          osm ? 'OpenStreetMap (Overpass) indisponível no momento.' : 'Places API indisponível no momento.',
        );
      }
      if (!d && this.places.simulated) {
        // O FakePlacesClient gera empresas em memória no processo que buscou (worker); a API reidrata
        // repetindo a consulta da execução de origem (determinística, sem custo).
        const origin = await this.db.searchRunResult.findFirst({
          where: { organizationId: org, companyId: company.id },
          include: { searchRun: true },
        });
        if (origin) {
          await this.places.searchText({ textQuery: `${origin.searchRun.segment} em ${origin.searchRun.city}` });
          d = await this.places.details(placeId);
        }
      }
      if (!d) throw notFound('Candidato na Places');
      const website = d.websiteUri;
      const social = isSocialOnly(website);
      const reachable = website && !social ? await this.websiteReachable(website) : null;
      const domain = normalizeDomain(website);
      const phone = normalizePhone(d.nationalPhoneNumber);
      await this.db.$transaction(async (tx) => {
        await lock(tx, `place:${org}:${placeId}`);
        const s = scoreV1({
          details: {
            rating: d.rating,
            userRatingCount: d.userRatingCount,
            photoCount: d.photoCount,
            phone: d.nationalPhoneNumber,
          },
          signals: { hasWebsite: Boolean(website), websiteIsSocialOnly: social, websiteReachable: reachable },
        });
        const expiresAt = new Date(now.getTime() + this.ttlFor(placeId));
        const updated = await tx.company.update({
          where: { id: company.id },
          data: {
            // Refetch sob demanda também renova o conteúdo da busca (que o job de retenção apaga ao vencer).
            displayName: d.displayName,
            formattedAddress: d.formattedAddress,
            latitude: d.location?.lat ?? null,
            longitude: d.location?.lng ?? null,
            types: d.types,
            businessStatus: d.businessStatus,
            normalizedNameAddressKey:
              nameAddressKey(d.displayName, d.formattedAddress) ?? company.normalizedNameAddressKey,
            fetchedAt: now,
            expiresAt,
            websiteUri: website,
            nationalPhoneNumber: d.nationalPhoneNumber,
            rating: d.rating,
            userRatingCount: d.userRatingCount,
            photoCount: d.photoCount,
            detailsFetchedAt: now,
            detailsExpiresAt: expiresAt,
            normalizedDomain: domain,
            // Telefone digitado no CRM (phone_owned_at) vence o da Places/coleta.
            ...(company.phoneOwnedAt ? {} : { normalizedPhone: phone, hasPhone: Boolean(d.nationalPhoneNumber) }),
            hasWebsite: Boolean(website),
            websiteIsSocialOnly: social,
            websiteReachable: reachable,
            websiteCheckedAt: reachable === null ? null : now,
            score: s.score,
            scoreBreakdown: s.breakdown as unknown as Prisma.InputJsonValue,
            rulesVersion: s.rulesVersion,
          },
          include: { lead: LEAD_SELECT },
        });
        // Domínio + telefone (confiança média): só agora existem; linha própria + revisão, herda a exclusão.
        if (domain && phone) {
          const same = await tx.company.findFirst({
            where: { organizationId: org, normalizedDomain: domain, normalizedPhone: phone, id: { not: company.id } },
            orderBy: { createdAt: 'asc' },
          });
          const m = resolveIdentity({ byDomainPhone: same });
          if (same) {
            const last = await tx.searchRunResult.findFirst({
              where: { organizationId: org, companyId: company.id },
              orderBy: { createdAt: 'desc' },
              select: { searchRunId: true },
            });
            await this.ensureReview(tx, org, last?.searchRunId ?? null, company.id, same.id, m, {
              id: placeId,
              displayName: d.displayName,
              formattedAddress: d.formattedAddress,
            });
          }
        }
        if (updated.lead?.status === 'NEW') {
          await this.leads.systemAdvance(tx, org, updated.lead.id, 'NEW', 'RESEARCHED', 'Place Details consultado');
        }
        await this.audit.record(tx, {
          organizationId: org,
          actorUserId: actor.userId,
          action: 'prospecting.details_fetched',
          targetType: 'company',
          targetId: company.id,
          payload: {
            place_id: placeId,
            simulated: this.places.simulated,
            source: osm ? 'openstreetmap' : this.places.source,
            website_checked: reachable !== null,
          },
        });
      });
    }
    const fresh = await this.db.company.findUniqueOrThrow({
      where: { id: company.id },
      include: { lead: LEAD_SELECT },
    });
    const state = await this.classify(this.db, org, fresh);
    // Origem do dado: última proveniência gravada da empresa (simulada ou Google).
    const source = await this.db.leadSource.findFirst({
      where: { organizationId: org, companyId: fresh.id },
      orderBy: { fetchedAt: 'desc' },
      select: { source: true },
    });
    return candidateView(fresh, {
      ...(state.pending ?? { method: 'PLACE_ID', confidence: 'HIGH', matchedCompanyId: fresh.id }),
      exclusion: state.exclusion,
      duplicateOfLeadId: state.duplicateOfLeadId,
      simulated: source ? source.source === 'simulated_places' : this.places.simulated,
      source: source?.source === 'maps_scraper' ? 'maps_scraper' : undefined,
    });
  }

  // --- importação (FR-LEAD-001) ---

  async import(actor: Actor, runId: string, placeIds: string[]) {
    const run = await this.confirmedRun(actor.organizationId, runId);
    const wanted = [...new Set(placeIds)];
    const results = await this.db.searchRunResult.findMany({
      where: { organizationId: actor.organizationId, searchRunId: run.id, company: { placeId: { in: wanted } } },
      include: { company: { include: { lead: LEAD_SELECT } } },
    });
    const found = new Set(results.map((r) => r.company.placeId));
    const missing = wanted.filter((id) => !found.has(id));
    if (missing.length > 0)
      throw unprocessable('CANDIDATE_NOT_IN_RUN', `place_id fora desta execução: ${missing.join(', ')}`);
    // Empresa já trabalhada (ou suprimida) nunca vira lead novo: conta como duplicata.
    const eligible: string[] = [];
    for (const r of results) {
      const state = await this.classify(this.db, actor.organizationId, r.company);
      if (!state.exclusion) eligible.push(r.companyId);
    }
    const { created } = await this.leads.importCompanies(actor.organizationId, eligible, {
      importedFromRunId: run.id,
      actorUserId: actor.userId,
    });
    // Lead de cada empresa (criado agora ou já existente): a tela leva a seleção direto para uma campanha.
    // Empresa suprimida sem lead fica fora da lista.
    const leads = await this.db.lead.findMany({
      where: { organizationId: actor.organizationId, companyId: { in: results.map((r) => r.companyId) } },
      select: { id: true, companyId: true },
    });
    const placeOf = new Map(results.map((r) => [r.companyId, r.company.placeId]));
    return {
      created,
      duplicates: wanted.length - created,
      leads: leads.map((l) => ({ place_id: placeOf.get(l.companyId)!, lead_id: l.id })),
    };
  }
}
