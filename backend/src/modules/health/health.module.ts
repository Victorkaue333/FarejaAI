import { Controller, Get, Inject, Module, Res } from '@nestjs/common';
import type { Response } from 'express';
import type Redis from 'ioredis';

import { PRISMA, REDIS, type Db } from '../../infra/infra.module';
import { AiEngineClient } from '../ai-gateway/ai-engine.client';
import { Public } from '../auth/auth.decorators';

type Check = 'up' | 'down';
const within = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms).unref())]);
const probe = (p: () => Promise<unknown>, ms = 2_000): Promise<Check> =>
  within(p(), ms).then(
    () => 'up',
    () => 'down',
  );

/**
 * GET /v1/health. Banco fora = 503 `down`; Redis ou AI Engine fora = 200 `degraded`
 * (o compose só sobe o frontend com o backend saudável, inclusive sem o perfil ai).
 */
@Controller('health')
export class HealthController {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly ai: AiEngineClient,
  ) {}

  @Public()
  @Get()
  async health(@Res({ passthrough: true }) res: Response) {
    const [db, redis, aiEngine] = await Promise.all([
      probe(() => this.db.$queryRaw`SELECT 1`),
      probe(() => this.redis.ping()),
      probe(() => this.ai.health()),
    ]);
    const status = db === 'down' ? 'down' : redis === 'down' || aiEngine === 'down' ? 'degraded' : 'ok';
    res.status(status === 'down' ? 503 : 200);
    return { status, checks: { db, redis, ai_engine: aiEngine } };
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
