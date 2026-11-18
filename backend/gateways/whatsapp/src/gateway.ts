import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import { join } from 'node:path';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { GatewayConfig } from './config.js';
import { EncryptedFileStore } from './credential-store.js';
import { createHttpServer } from './http-server.js';
import type { Logger } from './logger.js';
import { MessageNormalizer } from './normalizer.js';
import { SimulatedProvider } from './providers/simulated.js';
import type { MessagingProvider } from './providers/types.js';
import { BullMqTransport, OutboxPublisher, type EventTransport } from './publisher.js';
import { RedisReplayGuard, type ReplayGuard } from './send/authorization.js';
import { HttpPolicyClient, type PolicyClient } from './send/policy-client.js';
import { MemorySendResultStore, RedisSendResultStore, type SendResultStore } from './send/result-store.js';
import { SendService } from './send/send-service.js';
import { SessionManager } from './session-manager.js';

export interface GatewayOverrides {
  transport?: EventTransport;
  replay?: ReplayGuard;
  results?: SendResultStore;
  policy?: PolicyClient;
  /** Só testes: provedor pronto (ex.: BaileysProvider com socket falso). */
  provider?: MessagingProvider;
  now?: () => Date;
}

export interface Gateway {
  provider: MessagingProvider;
  session: SessionManager;
  publisher: OutboxPublisher;
  sender: SendService;
  http: Server;
  start(): Promise<void>;
  stop(): Promise<void>;
}

async function createProvider(config: GatewayConfig, credentials: EncryptedFileStore, logger: Logger) {
  if (config.mode !== 'baileys') return new SimulatedProvider(logger);
  // Segunda trava já validada em loadConfig; o Baileys só é carregado neste ramo.
  const { BaileysProvider } = await import('./providers/baileys.js');
  return new BaileysProvider(credentials, logger);
}

export async function createGateway(config: GatewayConfig, logger: Logger, o: GatewayOverrides = {}): Promise<Gateway> {
  const sessionDir = join(config.dataDir, 'sessions', config.sessionId);
  let key = config.credentialsKey;
  const ephemeralKey = !key;
  if (!key) {
    // Só no modo simulado (loadConfig exige a chave no modo real).
    logger.warn('WA_CREDENTIALS_KEY not set: using an ephemeral key; outbox will not survive restart');
    key = randomBytes(32);
  }

  let credentials: EncryptedFileStore;
  if (config.mode === 'baileys') {
    const { createCredentialStore } = await import('./providers/baileys.js');
    credentials = createCredentialStore(join(sessionDir, 'creds'), key);
  } else {
    credentials = new EncryptedFileStore(join(sessionDir, 'creds'), key);
  }
  const outbox = new EncryptedFileStore(join(sessionDir, 'outbox'), key);

  let redis: Redis | null = null;
  const needRedis = !o.transport || !o.replay;
  if (needRedis) {
    // Sem fila offline: comando com Redis fora falha na hora e o evento fica no outbox.
    redis = new Redis(config.redisUrl, { maxRetriesPerRequest: null, enableOfflineQueue: false, lazyConnect: true });
    redis.on('error', (err: Error) => logger.warn({ err_name: err.name }, 'redis connection error'));
  }
  let transport = o.transport;
  if (!transport) {
    const queue = new Queue(config.eventsQueue, { connection: redis! });
    // Sem listener o BullMQ imprime o stack cru no stderr; o outbox já cobre a indisponibilidade.
    queue.on('error', (err: Error) => logger.warn({ err_name: err.name }, 'event queue error'));
    transport = new BullMqTransport(queue, () => redis?.status === 'ready');
  }
  const replay = o.replay ?? new RedisReplayGuard(redis!, config.sessionId);
  // Sem Redis só acontece em testes (transport e replay injetados).
  const results = o.results ?? (redis ? new RedisSendResultStore(redis, config.sessionId) : new MemorySendResultStore());
  const policy =
    o.policy ?? new HttpPolicyClient(config.backendUrl, config.backendCallbackToken, config.backendVerifyTimeoutMs);

  const provider = o.provider ?? (await createProvider(config, credentials, logger));
  const publisher = new OutboxPublisher(transport, outbox, logger);
  const session = new SessionManager({
    provider,
    credentials,
    publisher,
    normalizer: new MessageNormalizer(o.now),
    logger,
    organizationId: config.organizationId,
    sessionId: config.sessionId,
    reconnect: config.reconnect,
    now: o.now,
  });
  const sender = new SendService({
    organizationId: config.organizationId,
    sessionId: config.sessionId,
    signingSecret: config.sendSigningSecret,
    maxTtlSeconds: config.sendAuthMaxTtlSeconds,
    maxPerMinute: config.sendMaxPerMinute,
    replay,
    results,
    policy,
    provider,
    session,
    logger,
    now: o.now,
  });
  const http = createHttpServer({
    internalToken: config.internalToken,
    sessionId: config.sessionId,
    session,
    sender,
    results,
    publisher,
    logger,
  });

  return {
    provider,
    session,
    publisher,
    sender,
    http,
    async start() {
      // O Queue do BullMQ pode já ter iniciado a conexão do cliente compartilhado.
      if (redis?.status === 'wait') {
        await redis.connect().catch(() => logger.warn('redis unavailable at startup; events buffered'));
      }
      // Chave efêmera: o que ficou de um boot anterior é ilegível por construção; descarta.
      if (ephemeralKey) await outbox.wipe();
      await publisher.start();
      await session.start();
    },
    async stop() {
      await session.stop();
      publisher.stop();
      await new Promise<void>((r) => http.close(() => r()));
      await transport.close().catch(() => undefined);
      redis?.disconnect();
    },
  };
}
