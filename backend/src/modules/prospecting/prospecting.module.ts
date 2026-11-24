import { Body, Controller, Get, Headers, HttpCode, Module, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';

import { notFound } from '../../common/errors';
import { CursorQuery, UuidParam, zp } from '../../common/http';
import { logger } from '../../common/logger';
import { Idempotent } from '../../common/idempotency';
import { APP_CONFIG, type AppConfig } from '../../config/env';
import { FakePlacesClient } from '../../infra/google-places/fake-places.client';
import { HttpPlacesClient, PLACES_CLIENT, type PlacesClient } from '../../infra/google-places/places.client';
import { MapsScraperClient } from '../../infra/maps-scraper/maps-scraper.client';
import { OsmPlacesClient } from '../../infra/osm/osm-places.client';
import { type Actor, CurrentActor } from '../auth/auth.decorators';
import { LeadsModule } from '../leads/leads.module';
import { ProspectingService } from './prospecting.service';

/** docs/contracts/schemas/ProspectingSearch.schema.json#/$defs/request */
const SearchRequest = z.strictObject({
  segment: z.string().trim().min(2).max(120),
  city: z.string().trim().min(2).max(120),
  radius_m: z.number().int().min(500).max(50_000),
  max_calls: z.number().int().min(1).max(21),
  // Só PLACES_PROVIDER=maps_scraper (FR-PROS-008); as outras fontes ignoram.
  mode: z.enum(['city', 'neighborhoods']).optional(),
  enrich_contacts: z.boolean().optional(),
  read_reviews: z.boolean().optional(),
  // Só maps_scraper: admin+ pula o intervalo mínimo entre buscas (cota diária, 1 por vez e bloqueio continuam).
  skip_interval: z.boolean().optional(),
});
const ConfirmBody = z.object({ estimate_id: z.uuid() });
const CandidatesQuery = CursorQuery.extend({ view: z.enum(['new', 'previous', 'uncertain']).default('new') });
const ImportBody = z.object({ place_ids: z.array(z.string().trim().min(1).max(256)).min(1).max(200) });
/** place_id da Google/simulada ou do OpenStreetMap (`osm:node/123`; o cliente envia com %2F). */
const PLACE_ID = /^(?:[A-Za-z0-9_-]{1,256}|osm:(?:node|way|relation)\/\d{1,20})$/;

@Controller('prospecting')
export class ProspectingController {
  constructor(private readonly prospecting: ProspectingService) {}

  /** Fonte configurada no servidor (antes da estimativa) e cota da coleta maps_scraper. */
  @Get('source')
  source(@CurrentActor() actor: Actor) {
    return this.prospecting.sourceInfo(actor);
  }

  @Post('estimates')
  @HttpCode(200)
  estimate(@CurrentActor() actor: Actor, @Body(zp(SearchRequest)) body: z.infer<typeof SearchRequest>) {
    return this.prospecting.estimate(actor, body);
  }

  @Post('searches')
  @HttpCode(202)
  @Idempotent()
  run(
    @CurrentActor() actor: Actor,
    @Body(zp(ConfirmBody)) body: z.infer<typeof ConfirmBody>,
    @Headers('idempotency-key') key: string,
  ) {
    return this.prospecting.confirm(actor, body.estimate_id, key);
  }

  @Get('searches')
  list(@CurrentActor() actor: Actor, @Query(zp(CursorQuery)) q: z.infer<typeof CursorQuery>) {
    return this.prospecting.listRuns(actor, q);
  }

  @Get('searches/:runId')
  get(@CurrentActor() actor: Actor, @Param('runId', UuidParam) runId: string) {
    return this.prospecting.getRun(actor, runId);
  }

  /** Padrão: só empresas novas. Ver uma empresa antiga (view=previous) não autoriza novo contato. */
  @Get('searches/:runId/candidates')
  candidates(
    @CurrentActor() actor: Actor,
    @Param('runId', UuidParam) runId: string,
    @Query(zp(CandidatesQuery)) q: z.infer<typeof CandidatesQuery>,
  ) {
    return this.prospecting.candidates(actor, runId, q);
  }

  @Post('candidates/:placeId/details')
  @HttpCode(200)
  @Idempotent()
  details(@CurrentActor() actor: Actor, @Param('placeId') placeId: string) {
    if (!PLACE_ID.test(placeId)) throw notFound('Candidato');
    return this.prospecting.details(actor, placeId);
  }

  @Post('searches/:runId/import')
  @HttpCode(200)
  @Idempotent()
  import(
    @CurrentActor() actor: Actor,
    @Param('runId', UuidParam) runId: string,
    @Body(zp(ImportBody)) body: z.infer<typeof ImportBody>,
  ) {
    return this.prospecting.import(actor, runId, body.place_ids);
  }
}

/**
 * Places real só com chave E PLACES_REAL_CALLS_ENABLED=true; qualquer outro caso = simulada (dev e testes
 * nunca chamam o Google). PLACES_PROVIDER=osm usa o OpenStreetMap (gratuito) e ignora a chave; =simulated
 * força a simulada; =google mantém a mesma trava. Loga só o modo, nunca a chave.
 */
export function placesClientFor(
  c: Pick<AppConfig, 'GOOGLE_PLACES_API_KEY' | 'PLACES_REAL_CALLS_ENABLED'> &
    Partial<
      Pick<
        AppConfig,
        'PLACES_PROVIDER' | 'OVERPASS_URL' | 'MAPS_SCRAPER_URL' | 'MAPS_SCRAPER_TOKEN' | 'MAPS_SCRAPER_POLL_MS'
      >
    >,
): PlacesClient {
  if (c.PLACES_PROVIDER === 'maps_scraper') {
    // Coleta não oficial no Google Maps (serviço local); a chave da Places é ignorada. Loga só o modo.
    logger.event('info', 'places_client', { mode: 'maps_scraper' });
    const osm = new OsmPlacesClient({ overpassUrl: c.OVERPASS_URL });
    return new MapsScraperClient({
      url: c.MAPS_SCRAPER_URL!,
      token: c.MAPS_SCRAPER_TOKEN!,
      pollMs: c.MAPS_SCRAPER_POLL_MS,
      // Bairro a bairro: nomes de bairros do OpenStreetMap no raio da cidade (Nominatim + Overpass).
      neighborhoods: async (city, radiusM, limit) => {
        const center = await osm.geocode(city);
        return center ? osm.neighborhoods(center, radiusM, limit) : [];
      },
    });
  }
  if (c.PLACES_PROVIDER === 'osm') {
    logger.event('info', 'places_client', { mode: 'openstreetmap' });
    return new OsmPlacesClient({ overpassUrl: c.OVERPASS_URL });
  }
  const key = c.GOOGLE_PLACES_API_KEY?.trim();
  const real = c.PLACES_PROVIDER !== 'simulated' && Boolean(key) && c.PLACES_REAL_CALLS_ENABLED === 'true';
  if (key && !real)
    logger.event('warn', 'places_key_ignored', {
      reason: c.PLACES_PROVIDER === 'simulated' ? 'PLACES_PROVIDER=simulated' : 'PLACES_REAL_CALLS_ENABLED!=true',
    });
  logger.event('info', 'places_client', { mode: real ? 'real' : 'simulated' });
  return real ? new HttpPlacesClient(key!) : new FakePlacesClient();
}

@Module({
  imports: [LeadsModule],
  controllers: [ProspectingController],
  providers: [
    ProspectingService,
    {
      provide: PLACES_CLIENT,
      inject: [APP_CONFIG],
      useFactory: (c: AppConfig) => placesClientFor(c),
    },
  ],
  exports: [ProspectingService],
})
export class ProspectingModule {}
