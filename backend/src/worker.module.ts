import { BullModule, InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Module, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { type Job, type Queue, UnrecoverableError } from 'bullmq';

import { AppModule } from './app.module';
import { logger } from './common/logger';
import { PRISMA, type Db } from './infra/infra.module';
import {
  DOMAIN_EVENTS_QUEUE,
  type DomainEventMessage,
  JOBS_QUEUE,
  JobRegistry,
  WHATSAPP_EVENTS_QUEUE,
} from './infra/queue/queue.module';
import { CampaignsModule } from './modules/campaigns/campaigns.module';
import { CampaignsService } from './modules/campaigns/campaigns.service';
import { FollowupsModule, FollowupsService } from './modules/followups/followups.module';
import { GatewayEvent } from './modules/conversations/whatsapp/gateway-contract';
import { SendReconciliationService } from './modules/conversations/whatsapp/send-reconciliation';
import { WhatsAppEventsService, WhatsAppModule } from './modules/conversations/whatsapp/whatsapp.module';
import { ProspectingModule } from './modules/prospecting/prospecting.module';
import { ProspectingService } from './modules/prospecting/prospecting.service';

const OUTBOX_INTERVAL_MS = 1_000;
const RECOVERY_INTERVAL_MS = 60_000;
const RETENTION_INTERVAL_MS = 10 * 60_000;
const SEND_RECONCILE_INTERVAL_MS = 60_000;
const OUTBOX_BATCH = 100;
const CAMPAIGN_TICK_MS = 20_000;
const FOLLOWUP_MAINTAIN_MS = 5 * 60_000;

/**
 * Publicador da outbox (FR-EVT-001): lê core.domain_events com published_at nulo (FOR UPDATE SKIP LOCKED,
 * seguro com várias réplicas), enfileira com jobId = id do evento (sem duplicata na fila) e marca publicado.
 */
@Injectable()
export class OutboxPublisher implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(PRISMA) private readonly db: Db,
    @InjectQueue(DOMAIN_EVENTS_QUEUE) private readonly queue: Queue,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), OUTBOX_INTERVAL_MS);
  }
  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return 0;
    this.running = true;
    try {
      return await this.publishBatch();
    } catch (err) {
      logger.event('warn', 'outbox_publish_failed', { error: (err as Error).message });
      return 0;
    } finally {
      this.running = false;
    }
  }

  async publishBatch() {
    return this.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        {
          id: string;
          organization_id: string;
          event_type: string;
          aggregate_type: string;
          aggregate_id: string;
          payload: unknown;
          created_at: Date;
        }[]
      >`SELECT id, organization_id, event_type, aggregate_type, aggregate_id, payload, created_at
          FROM core.domain_events WHERE published_at IS NULL
          ORDER BY created_at LIMIT ${OUTBOX_BATCH} FOR UPDATE SKIP LOCKED`;
      if (rows.length === 0) return 0;
      await this.queue.addBulk(
        rows.map((r) => ({
          name: r.event_type,
          data: {
            id: r.id,
            organizationId: r.organization_id,
            eventType: r.event_type,
            aggregateType: r.aggregate_type,
            aggregateId: r.aggregate_id,
            payload: r.payload,
            createdAt: r.created_at.toISOString(),
          } satisfies DomainEventMessage,
          opts: {
            jobId: r.id,
            attempts: 5,
            backoff: { type: 'exponential', delay: 2_000 },
            removeOnComplete: 1_000,
            removeOnFail: 5_000,
          },
        })),
      );
      await tx.domainEvent.updateMany({
        where: { id: { in: rows.map((r) => r.id) } },
        data: { publishedAt: new Date() },
      });
      return rows.length;
    });
  }
}

/**
 * Manutenção periódica da prospecção: encerra execuções presas (worker caiu, job perdido) e aplica a
 * retenção do conteúdo da Places. Falha de um ciclo só é registrada; o próximo tenta de novo.
 */
@Injectable()
export class ProspectingMaintenance implements OnApplicationBootstrap, OnApplicationShutdown {
  private timers: NodeJS.Timeout[] = [];

  constructor(private readonly prospecting: ProspectingService) {}

  onApplicationBootstrap() {
    const every = (ms: number, name: string, fn: () => Promise<unknown>) =>
      this.timers.push(
        setInterval(
          () =>
            void fn().catch((err: Error) =>
              logger.event('warn', 'maintenance_failed', { task: name, error: err.message }),
            ),
          ms,
        ),
      );
    every(RECOVERY_INTERVAL_MS, 'prospecting_recovery', () => this.prospecting.recoverStuckRuns());
    every(RETENTION_INTERVAL_MS, 'places_retention', () => this.prospecting.purgeExpiredPlacesContent());
  }
  onApplicationShutdown() {
    this.timers.forEach(clearInterval);
  }
}

/** B2: encerra envios WhatsApp sem confirmação (FAILED ou revisão humana). Nunca reenvia. */
@Injectable()
export class SendReconciliationMaintenance implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;

  constructor(private readonly reconciler: SendReconciliationService) {}

  onApplicationBootstrap() {
    this.timer = setInterval(
      () =>
        void this.reconciler
          .reconcile()
          .catch((err: Error) =>
            logger.event('warn', 'maintenance_failed', { task: 'whatsapp_send_reconcile', error: err.message }),
          ),
      SEND_RECONCILE_INTERVAL_MS,
    );
  }
  onApplicationShutdown() {
    clearInterval(this.timer);
  }
}

/** Campanha diária (FR-CAMP-003): um envio por organização por ciclo; o banco é a fonte da agenda. */
@Injectable()
export class CampaignSenderMaintenance implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly campaigns: CampaignsService) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = true;
      void this.campaigns
        .tick()
        .catch((err: Error) =>
          logger.event('warn', 'maintenance_failed', { task: 'campaign_send', error: err.message }),
        )
        .finally(() => (this.running = false));
    }, CAMPAIGN_TICK_MS);
  }
  onApplicationShutdown() {
    clearInterval(this.timer);
  }
}

/** Follow-up (FR-CAMP-004): envio no ritmo da campanha; geração e cancelamentos a cada 5 min. */
@Injectable()
export class FollowupMaintenance implements OnApplicationBootstrap, OnApplicationShutdown {
  private timers: NodeJS.Timeout[] = [];
  private running = { send: false, maintain: false };

  constructor(private readonly followups: FollowupsService) {}

  onApplicationBootstrap() {
    const every = (ms: number, task: 'send' | 'maintain', fn: () => Promise<unknown>) =>
      this.timers.push(
        setInterval(() => {
          if (this.running[task]) return;
          this.running[task] = true;
          void fn()
            .catch((err: Error) =>
              logger.event('warn', 'maintenance_failed', { task: `followup_${task}`, error: err.message }),
            )
            .finally(() => (this.running[task] = false));
        }, ms),
      );
    every(CAMPAIGN_TICK_MS, 'send', () => this.followups.tick());
    every(FOLLOWUP_MAINTAIN_MS, 'maintain', () => this.followups.maintain());
  }
  onApplicationShutdown() {
    this.timers.forEach(clearInterval);
  }
}

/** Fila genérica: despacha pelo nome do job para o handler registrado (JobRegistry). */
@Processor(JOBS_QUEUE)
export class JobsProcessor extends WorkerHost {
  constructor(private readonly registry: JobRegistry) {
    super();
  }
  async process(job: Job) {
    const handler = this.registry.jobHandler(job.name);
    if (!handler) throw new UnrecoverableError(`job sem handler: ${job.name}`);
    return handler(job.data, job);
  }
}

/** Eventos de domínio: consumidores registrados por tipo; tipo sem consumidor é só confirmado. */
@Processor(DOMAIN_EVENTS_QUEUE)
export class DomainEventsProcessor extends WorkerHost {
  constructor(private readonly registry: JobRegistry) {
    super();
  }
  async process(job: Job<DomainEventMessage>) {
    for (const h of this.registry.eventHandlers(job.data.eventType)) await h(job.data);
  }
}

/** Eventos do gateway WhatsApp: schema inválido vai direto para falhas (sem retentativa). */
@Processor(WHATSAPP_EVENTS_QUEUE)
export class WhatsAppEventsProcessor extends WorkerHost {
  constructor(private readonly events: WhatsAppEventsService) {
    super();
  }
  async process(job: Job) {
    const parsed = GatewayEvent.safeParse(job.data);
    if (!parsed.success) {
      logger.event('warn', 'whatsapp_event_invalid', { jobId: job.id, issues: parsed.error.issues.length });
      throw new UnrecoverableError('evento fora do schema');
    }
    const applied = await this.events.handle(parsed.data);
    return { applied };
  }
}

/** Processo worker: mesmos módulos da API (controllers ficam inertes) + consumidores das filas. */
@Module({
  imports: [
    AppModule,
    WhatsAppModule,
    ProspectingModule,
    CampaignsModule,
    FollowupsModule,
    BullModule.registerQueue({ name: WHATSAPP_EVENTS_QUEUE }),
  ],
  providers: [
    OutboxPublisher,
    ProspectingMaintenance,
    SendReconciliationMaintenance,
    CampaignSenderMaintenance,
    FollowupMaintenance,
    JobsProcessor,
    DomainEventsProcessor,
    WhatsAppEventsProcessor,
  ],
})
export class WorkerModule {}
