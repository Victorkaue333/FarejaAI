import { Global, Inject, Injectable, Module, OnApplicationShutdown } from '@nestjs/common';
import { createPrismaClient, type Prisma, type PrismaClient } from '@fareja/database';
import Redis from 'ioredis';

import { logger } from '../common/logger';
import { APP_CONFIG, type AppConfig } from '../config/env';

export const PRISMA = Symbol('PRISMA');
export const REDIS = Symbol('REDIS');
export type Db = PrismaClient;
export type Tx = Prisma.TransactionClient;

@Injectable()
class InfraShutdown implements OnApplicationShutdown {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}
  async onApplicationShutdown() {
    await Promise.allSettled([this.db.$disconnect(), this.redis.quit()]);
  }
}

/** Postgres (via @fareja/database) e Redis compartilhados por API e worker. */
@Global()
@Module({
  providers: [
    { provide: PRISMA, inject: [APP_CONFIG], useFactory: (c: AppConfig) => createPrismaClient(c.DATABASE_URL) },
    {
      provide: REDIS,
      inject: [APP_CONFIG],
      // Comandos falham rápido com Redis fora (health/idempotência respondem em vez de pendurar).
      useFactory: (c: AppConfig) => {
        const redis = new Redis(c.REDIS_URL, { maxRetriesPerRequest: 1 });
        let lastLog = 0;
        redis.on('error', (err) => {
          if (Date.now() - lastLog < 30_000) return;
          lastLog = Date.now();
          logger.event('warn', 'redis_error', { error: err.message });
        });
        return redis;
      },
    },
    InfraShutdown,
  ],
  exports: [PRISMA, REDIS],
})
export class InfraModule {}
