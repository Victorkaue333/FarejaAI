import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';

import { logger } from './common/logger';
import { WorkerModule } from './worker.module';

/** Processo worker: consome filas BullMQ e publica a outbox. Mesma imagem do backend. */
async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule, { logger, bufferLogs: true });
  app.enableShutdownHooks();
  logger.event('info', 'worker_started', {});
}

bootstrap().catch((err: Error) => {
  logger.event('error', 'worker_boot_failed', { error: err.message });
  process.exit(1);
});
