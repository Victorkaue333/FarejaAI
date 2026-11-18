import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Global, Injectable, Module } from '@nestjs/common';
import type { Job, JobsOptions, Queue } from 'bullmq';

import { APP_CONFIG, type AppConfig } from '../../config/env';

/** Fila genérica de jobs (prospecção, simulações...). O nome do job escolhe o handler no registro. */
export const JOBS_QUEUE = 'jobs';
/** Eventos da outbox (core.domain_events), publicados pelo worker com jobId = id do evento. */
export const DOMAIN_EVENTS_QUEUE = 'domain-events';
/** Eventos do gateway WhatsApp (ADR-07), publicados pelo gateway; consumidos só no worker. */
export const WHATSAPP_EVENTS_QUEUE = 'whatsapp-events';

export type JobHandler<T = unknown> = (data: T, job: Job<T>) => Promise<unknown>;
export interface DomainEventMessage {
  id: string;
  organizationId: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: unknown;
  createdAt: string;
}
export type DomainEventHandler = (event: DomainEventMessage) => Promise<void>;

/**
 * Registro de handlers. Módulos registram em `onModuleInit`:
 *   registry.register('prospecting.run', (data) => this.run(data));
 * Só o processo worker consome as filas; a API apenas enfileira (JobsService).
 */
@Injectable()
export class JobRegistry {
  private readonly jobs = new Map<string, JobHandler>();
  private readonly events = new Map<string, DomainEventHandler[]>();

  register<T>(name: string, handler: JobHandler<T>) {
    if (this.jobs.has(name)) throw new Error(`Job já registrado: ${name}`);
    this.jobs.set(name, handler as JobHandler);
  }
  onEvent(eventType: string, handler: DomainEventHandler) {
    this.events.set(eventType, [...(this.events.get(eventType) ?? []), handler]);
  }
  jobHandler(name: string) {
    return this.jobs.get(name);
  }
  eventHandlers(eventType: string) {
    return this.events.get(eventType) ?? [];
  }
}

@Injectable()
export class JobsService {
  constructor(@InjectQueue(JOBS_QUEUE) private readonly queue: Queue) {}

  /** Enfileira com retentativa exponencial. Passe `jobId` para deduplicar (ex.: id da execução). */
  enqueue<T extends object>(name: string, data: T, opts: JobsOptions = {}) {
    return this.queue.add(name, data, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 2_000 },
      removeOnComplete: 1_000,
      removeOnFail: 5_000,
      ...opts,
    });
  }

  /** Estado do job na fila (`waiting`, `active`, `failed`...) ou null se não existe mais. */
  async state(jobId: string) {
    const job = await this.queue.getJob(jobId);
    return job ? job.getState() : null;
  }
}

@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [APP_CONFIG],
      // Opções (não instância) para o BullMQ abrir e fechar as próprias conexões no shutdown.
      useFactory: (c: AppConfig) => ({ connection: { url: c.REDIS_URL } }),
    }),
    BullModule.registerQueue({ name: JOBS_QUEUE }, { name: DOMAIN_EVENTS_QUEUE }),
  ],
  providers: [JobRegistry, JobsService],
  exports: [JobRegistry, JobsService, BullModule],
})
export class QueueModule {}
