import { z } from 'zod';

const bool = z
  .enum(['true', 'false', ''])
  .optional()
  .transform((v) => v === 'true');

const Env = z.object({
  MESSAGING_MODE: z.enum(['simulated', 'baileys']).default('simulated'),
  // Segunda trava do modo real: sem ela o processo se recusa a subir em modo baileys.
  WA_REAL_SESSION_ENABLED: bool,
  WA_ORGANIZATION_ID: z.uuid(),
  WA_SESSION_ID: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  WA_DATA_DIR: z.string().min(1).default('./data'),
  // 32 bytes em base64 (openssl rand -base64 32). Obrigatória no modo real.
  WA_CREDENTIALS_KEY: z.string().optional(),
  GATEWAY_HOST: z.string().default('127.0.0.1'),
  GATEWAY_PORT: z.coerce.number().int().min(1).max(65535).default(3102),
  GATEWAY_INTERNAL_TOKEN: z.string().min(32),
  GATEWAY_SEND_SIGNING_SECRET: z.string().min(32),
  BACKEND_INTERNAL_URL: z.url(),
  BACKEND_CALLBACK_TOKEN: z.string().min(32),
  REDIS_URL: z.string().regex(/^rediss?:\/\//),
  WA_EVENTS_QUEUE: z.string().min(1).default('whatsapp-events'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export interface GatewayConfig {
  mode: 'simulated' | 'baileys';
  organizationId: string;
  sessionId: string;
  dataDir: string;
  credentialsKey: Buffer | null; // null só no modo simulado sem chave (outbox efêmero)
  host: string;
  port: number;
  internalToken: string;
  sendSigningSecret: string;
  backendUrl: string;
  backendCallbackToken: string;
  redisUrl: string;
  eventsQueue: string;
  logLevel: z.infer<typeof Env>['LOG_LEVEL'];
  sendAuthMaxTtlSeconds: number;
  backendVerifyTimeoutMs: number;
  sendMaxPerMinute: number;
  reconnect: { baseMs: number; maxMs: number; maxAttempts: number };
}

export class ConfigError extends Error {}

export function loadConfig(env: NodeJS.ProcessEnv): GatewayConfig {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    // Só nomes de variáveis, nunca valores.
    const vars = [...new Set(parsed.error.issues.map((i) => i.path.join('.')))].join(', ');
    throw new ConfigError(`invalid or missing environment variables: ${vars}`);
  }
  const e = parsed.data;

  if (e.MESSAGING_MODE === 'baileys' && !e.WA_REAL_SESSION_ENABLED) {
    throw new ConfigError('MESSAGING_MODE=baileys requires WA_REAL_SESSION_ENABLED=true (explicit approval)');
  }

  let credentialsKey: Buffer | null = null;
  if (e.WA_CREDENTIALS_KEY) {
    credentialsKey = Buffer.from(e.WA_CREDENTIALS_KEY, 'base64');
    if (credentialsKey.length !== 32) throw new ConfigError('WA_CREDENTIALS_KEY must be 32 bytes in base64');
  } else if (e.MESSAGING_MODE === 'baileys') {
    throw new ConfigError('WA_CREDENTIALS_KEY is required when MESSAGING_MODE=baileys');
  }

  return {
    mode: e.MESSAGING_MODE,
    organizationId: e.WA_ORGANIZATION_ID,
    sessionId: e.WA_SESSION_ID,
    dataDir: e.WA_DATA_DIR,
    credentialsKey,
    host: e.GATEWAY_HOST,
    port: e.GATEWAY_PORT,
    internalToken: e.GATEWAY_INTERNAL_TOKEN,
    sendSigningSecret: e.GATEWAY_SEND_SIGNING_SECRET,
    backendUrl: e.BACKEND_INTERNAL_URL.replace(/\/+$/, ''),
    backendCallbackToken: e.BACKEND_CALLBACK_TOKEN,
    redisUrl: e.REDIS_URL,
    eventsQueue: e.WA_EVENTS_QUEUE,
    logLevel: e.LOG_LEVEL,
    sendAuthMaxTtlSeconds: 300,
    backendVerifyTimeoutMs: 3000,
    // Rede de segurança contra bug do backend; o limite comercial é do backend (SDD §10.4).
    sendMaxPerMinute: 20,
    reconnect: { baseMs: 1000, maxMs: 60_000, maxAttempts: 10 },
  };
}
