import { Global, Module } from '@nestjs/common';
import { z } from 'zod';

/** Segredo mínimo: 32 caracteres (ex.: `openssl rand -hex 32` gera 64). */
const secret = z.string().trim().min(32, 'precisa de pelo menos 32 caracteres');

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3101),
    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().min(1),
    AI_ENGINE_URL: z.url(),
    AI_INTERNAL_TOKEN: secret,
    SESSION_SECRET: secret,
    WEB_ORIGIN: z.url(),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    /** simulated = nenhum envio real; whatsapp_gateway = gateway ADR-07 (backend/gateways/whatsapp). */
    MESSAGING_PROVIDER: z.enum(['simulated', 'whatsapp_gateway']).default('simulated'),
    GATEWAY_URL: z.url().optional(),
    GATEWAY_INTERNAL_TOKEN: secret.optional(),
    GATEWAY_SEND_SIGNING_SECRET: secret.optional(),
    /** Uma sessão = um número = uma organização (WA_SESSION_ID / WA_ORGANIZATION_ID do gateway). */
    GATEWAY_SESSION_ID: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
      .optional(),
    GATEWAY_ORGANIZATION_ID: z.uuid().optional(),
    /** Bearer do callback /internal/v1/messaging/authorizations/{id}/verify. Ausente = rota 404. */
    BACKEND_CALLBACK_TOKEN: secret.optional(),
    /** TTL da autorização de envio (o gateway recusa > 300 s). */
    GATEWAY_AUTH_TTL_S: z.coerce.number().int().min(10).max(300).default(120),
    /** Timeout por chamada ao AI Engine (classify/suggest podem rodar LLM local). */
    AI_ENGINE_TIMEOUT_MS: z.coerce.number().int().min(100).default(150_000),
    /** Limiar usado enquanto app_settings.ai_confidence_threshold é nulo (proposta; calibrar no simulador). */
    AI_CONFIDENCE_THRESHOLD_DEFAULT: z.coerce.number().min(0).max(1).default(0.7),
    SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(168),
    DEV_OWNER_EMAIL: z.email().optional(),
    DEV_OWNER_PASSWORD: z.string().min(8).optional(),
    // Nomes reais do dono e da organização no bootstrap de desenvolvimento (vazio = rótulos fictícios).
    DEV_OWNER_NAME: z.string().trim().min(2).max(120).optional(),
    DEV_ORGANIZATION_NAME: z.string().trim().min(2).max(120).optional(),
    // Consumidos pelo módulo prospecting (Agent F); validados aqui para falhar cedo.
    GOOGLE_PLACES_API_KEY: z.string().optional(),
    /**
     * Trava de segurança: só `true` (com a chave) liga a Places real e paga. Chave sem esta variável = Places
     * simulada, para uma chave colada no .env nunca gerar custo sem decisão explícita.
     */
    PLACES_REAL_CALLS_ENABLED: z.enum(['true', 'false']).default('false'),
    /**
     * Fonte da prospecção. Ausente = regra antiga (google só com chave + PLACES_REAL_CALLS_ENABLED=true, senão
     * simulada). `osm` = OpenStreetMap (Nominatim + Overpass), gratuito, ignora a chave do Google.
     */
    PLACES_PROVIDER: z.enum(['google', 'osm', 'simulated', 'maps_scraper']).optional(),
    /**
     * PLACES_PROVIDER=maps_scraper (FR-PROS-008): coleta no Google Maps pelo serviço local
     * backend/gateways/maps-scraper. Não oficial (risco dos termos do Google assumido pelo dono). Padrões
     * conservadores de volume; o bloqueio vale para o servidor inteiro (o Google bloqueia o IP).
     */
    MAPS_SCRAPER_URL: z.url().optional(),
    /** = SCRAPER_API_KEY do serviço (X-API-Key). */
    MAPS_SCRAPER_TOKEN: secret.optional(),
    MAPS_SCRAPER_DAILY_SEARCHES: z.coerce.number().int().min(0).max(100).default(6),
    MAPS_SCRAPER_MAX_RESULTS: z.coerce.number().int().min(1).max(200).default(40),
    MAPS_SCRAPER_MIN_INTERVAL_MINUTES: z.coerce.number().int().min(0).max(1440).default(5),
    MAPS_SCRAPER_BLOCK_COOLDOWN_HOURS: z.coerce.number().min(0).max(168).default(6),
    MAPS_SCRAPER_NEIGHBORHOOD_MODE: z.enum(['true', 'false']).default('false'),
    MAPS_SCRAPER_MAX_NEIGHBORHOODS: z.coerce.number().int().min(1).max(30).default(8),
    /** max_time do job no motor (segundos). */
    MAPS_SCRAPER_JOB_TIMEOUT_S: z.coerce.number().int().min(60).max(3600).default(600),
    MAPS_SCRAPER_POLL_MS: z.coerce.number().int().min(200).max(60_000).default(3_000),
    /** Endpoint Overpass (API pública por padrão; trocar por instância própria se houver volume). */
    OVERPASS_URL: z.url().default('https://overpass-api.de/api/interpreter'),
    PROSPECTING_MAX_CALLS_PER_SEARCH: z.coerce.number().int().min(1).max(21).default(7),
    PROSPECTING_DAILY_CALL_LIMIT: z.coerce.number().int().min(0).default(50),
    /** Teto de empresas por execução (Text Search devolve no máximo 60 por consulta; 7 pontos × 60). */
    PROSPECTING_MAX_RESULTS_PER_SEARCH: z.coerce.number().int().min(1).max(420).default(80),
    /**
     * Validade do conteúdo da Places (nome, endereço, tipos, situação, site, telefone, nota, coordenadas) no
     * banco; depois disso o job de retenção apaga (docs/reports/fase-1.3/places.md). Máx. 720 h = 30 dias,
     * único prazo explícito nos termos (lat/lng); place_id não vence.
     */
    PLACES_CONTENT_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(24),
    /** Execução QUEUED/RUNNING sem progresso há mais que isso e sem job vivo na fila → FAILED (worker caiu). */
    PROSPECTING_STALE_RUN_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  })
  .superRefine((c, ctx) => {
    if (c.PLACES_PROVIDER === 'maps_scraper') {
      for (const k of ['MAPS_SCRAPER_URL', 'MAPS_SCRAPER_TOKEN'] as const)
        if (!c[k]) ctx.addIssue({ code: 'custom', path: [k], message: 'obrigatória com PLACES_PROVIDER=maps_scraper' });
    }
    if (c.MESSAGING_PROVIDER !== 'whatsapp_gateway') return;
    for (const k of [
      'GATEWAY_URL',
      'GATEWAY_INTERNAL_TOKEN',
      'GATEWAY_SEND_SIGNING_SECRET',
      'GATEWAY_SESSION_ID',
      'GATEWAY_ORGANIZATION_ID',
      'BACKEND_CALLBACK_TOKEN',
    ] as const) {
      if (!c[k])
        ctx.addIssue({ code: 'custom', path: [k], message: 'obrigatória com MESSAGING_PROVIDER=whatsapp_gateway' });
    }
  });

export type AppConfig = z.infer<typeof EnvSchema> & {
  /** Cookie Secure quando WEB_ORIGIN não é localhost (compose roda production em localhost). */
  cookieSecure: boolean;
  isDevLike: boolean;
};

export const APP_CONFIG = Symbol('APP_CONFIG');

/** Valida o ambiente e recusa iniciar sem segredos. Mensagens citam só o nome da variável. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // Variável vazia no .env (ex.: `AI_INTERNAL_TOKEN=`) conta como ausente.
  const parsed = EnvSchema.safeParse(Object.fromEntries(Object.entries(env).filter(([, v]) => v !== '')));
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Configuração inválida: ${issues}`);
  }
  const cfg = parsed.data;
  const host = new URL(cfg.WEB_ORIGIN).hostname;
  return {
    ...cfg,
    WEB_ORIGIN: new URL(cfg.WEB_ORIGIN).origin,
    cookieSecure: !['localhost', '127.0.0.1', '[::1]'].includes(host),
    isDevLike: cfg.NODE_ENV !== 'production',
  };
}

@Global()
@Module({
  providers: [{ provide: APP_CONFIG, useFactory: () => loadConfig() }],
  exports: [APP_CONFIG],
})
export class ConfigModule {}
