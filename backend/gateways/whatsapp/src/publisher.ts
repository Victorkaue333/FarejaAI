import { createHash, randomUUID } from 'node:crypto';
import type { Queue } from 'bullmq';
import { EVENT_SCHEMA_VERSION, type GatewayEvent, type GatewayEventType, type PayloadOf } from '../contracts/events.js';
import type { EncryptedFileStore } from './credential-store.js';
import type { Logger } from './logger.js';

/** Transporte substituível (BullMQ hoje; HTTP com HMAC é alternativa). */
export interface EventTransport {
  publish(event: GatewayEvent): Promise<void>;
  isReady(): boolean;
  close(): Promise<void>;
}

export interface EventPublisher {
  publish(event: GatewayEvent): Promise<void>;
  pending(): number;
  isHealthy(): boolean;
}

/** UUID determinístico a partir da chave de idempotência: o mesmo fato tem o mesmo event_id. */
export function deterministicUuid(key: string): string {
  const h = createHash('sha256').update(key).digest('hex');
  const variant = ((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function buildEvent<T extends GatewayEventType>(args: {
  type: T;
  organizationId: string;
  sessionId: string;
  idempotencyKey?: string; // ausente = fato único (evento de conexão)
  correlationId?: string;
  occurredAt: Date;
  payload: PayloadOf<T>;
}): GatewayEvent {
  const idempotencyKey = args.idempotencyKey ?? `${args.type}.${args.sessionId}.${randomUUID()}`;
  return {
    schema_version: EVENT_SCHEMA_VERSION,
    event_id: deterministicUuid(idempotencyKey),
    event_type: args.type,
    organization_id: args.organizationId,
    session_id: args.sessionId,
    occurred_at: args.occurredAt.toISOString(),
    idempotency_key: idempotencyKey,
    correlation_id: args.correlationId ?? deterministicUuid(`corr.${idempotencyKey}`),
    payload: args.payload,
  } as GatewayEvent;
}

export class BullMqTransport implements EventTransport {
  constructor(
    private readonly queue: Queue,
    private readonly redisReady: () => boolean,
  ) {}

  async publish(event: GatewayEvent): Promise<void> {
    // jobId = chave de idempotência: o BullMQ ignora um add repetido com o mesmo id.
    await this.queue.add(event.event_type, event, {
      jobId: event.idempotency_key,
      attempts: 8,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: { age: 7 * 24 * 3600 },
      removeOnFail: { age: 30 * 24 * 3600 },
    });
  }

  isReady(): boolean {
    return this.redisReady();
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}

interface Timers {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

/**
 * Outbox: grava o evento cifrado em disco ANTES de publicar e só apaga após o ack do Redis.
 * Redis fora do ar → retentativa com backoff; reinício do processo → reenvio do que ficou no disco.
 * Duplicatas são inofensivas (jobId + unicidade no backend).
 */
export class OutboxPublisher implements EventPublisher {
  private queue = new Map<string, GatewayEvent>();
  private flushing = false;
  private retryHandle: unknown = null;
  private failures = 0;

  constructor(
    private readonly transport: EventTransport,
    private readonly outbox: EncryptedFileStore,
    private readonly logger: Logger,
    private readonly opts = { publishTimeoutMs: 5000, retryBaseMs: 1000, retryMaxMs: 30_000 },
    private readonly timers: Timers = {
      setTimeout: (fn, ms) => setTimeout(fn, ms).unref(),
      clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
    },
  ) {}

  /** Recupera eventos pendentes do disco (reinício) e tenta publicá-los. */
  async start(): Promise<void> {
    const { values: stored, unreadable } = await this.outbox.values<GatewayEvent>();
    if (unreadable) this.logger.error({ unreadable }, 'outbox records unreadable (key changed or tampered); left on disk');
    stored.sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
    for (const e of stored) this.queue.set(e.idempotency_key, e);
    if (stored.length) this.logger.info({ recovered: stored.length }, 'outbox recovered pending events');
    await this.flush();
  }

  async publish(event: GatewayEvent): Promise<void> {
    if (this.queue.has(event.idempotency_key)) return;
    await this.outbox.set(event.idempotency_key, event); // falha de disco propaga: nada é perdido em silêncio
    this.queue.set(event.idempotency_key, event);
    await this.flush();
  }

  pending(): number {
    return this.queue.size;
  }

  isHealthy(): boolean {
    return this.transport.isReady() && this.failures === 0;
  }

  async flush(): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      for (const [key, event] of this.queue) {
        try {
          await this.withTimeout(this.transport.publish(event));
        } catch (err) {
          this.failures++;
          this.scheduleRetry();
          this.logger.warn(
            { pending: this.queue.size, failures: this.failures, err_name: (err as Error).name },
            'event publish failed; kept in outbox',
          );
          return;
        }
        await this.outbox.delete(key);
        this.queue.delete(key);
      }
      this.failures = 0; // fila drenada
    } finally {
      this.flushing = false;
    }
  }

  stop(): void {
    if (this.retryHandle) this.timers.clearTimeout(this.retryHandle);
    this.retryHandle = null;
  }

  private scheduleRetry(): void {
    if (this.retryHandle) return;
    const delay = Math.min(this.opts.retryMaxMs, this.opts.retryBaseMs * 2 ** Math.min(this.failures - 1, 10));
    this.retryHandle = this.timers.setTimeout(() => {
      this.retryHandle = null;
      void this.flush();
    }, delay);
  }

  private withTimeout<T>(p: Promise<T>): Promise<T> {
    // queue.add pode ficar pendurado com o Redis fora; o timeout devolve o evento ao outbox.
    return new Promise<T>((resolve, reject) => {
      const h = setTimeout(() => reject(new Error('publish timeout')), this.opts.publishTimeoutMs);
      p.then(
        (v) => {
          clearTimeout(h);
          resolve(v);
        },
        (e: unknown) => {
          clearTimeout(h);
          reject(e instanceof Error ? e : new Error(String(e)));
        },
      );
    });
  }
}
