import { createHash } from 'node:crypto';

import {
  applyDecorators,
  CallHandler,
  ExecutionContext,
  Inject,
  Injectable,
  NestInterceptor,
  SetMetadata,
  UseInterceptors,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import type Redis from 'ioredis';
import { from, Observable, of, switchMap, tap } from 'rxjs';

import { REDIS } from '../infra/infra.module';
import type { AuthContext } from '../modules/auth/auth.decorators';
import { AppError } from './errors';
import { logger } from './logger';

const IDEMPOTENT = 'fareja:idempotent';
const TTL_DONE_S = 24 * 3600; // SDD §10.6 (proposta: 24 h)
const TTL_PENDING_S = 120;
const KEY_RE = /^[\x21-\x7e]{8,128}$/;

interface Stored {
  state: 'pending' | 'done';
  hash: string;
  status?: number;
  body?: unknown;
}

/**
 * Comandos com efeito externo (contrato: parâmetro Idempotency-Key obrigatório).
 * Chave + resultado guardados no Redis por organização e rota por 24 h; repetir a chave devolve a
 * mesma resposta sem repetir o efeito; mesma chave com corpo diferente → 409 IDEMPOTENCY_KEY_REUSED;
 * repetição concorrente → 409 IDEMPOTENCY_IN_PROGRESS. Erro não é guardado (nada foi efetivado).
 */
export const Idempotent = () => applyDecorators(SetMetadata(IDEMPOTENT, true), UseInterceptors(IdempotencyInterceptor));

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (!this.reflector.get<boolean>(IDEMPOTENT, ctx.getHandler())) return next.handle();
    const req = ctx.switchToHttp().getRequest<Request & { auth?: AuthContext }>();
    const res = ctx.switchToHttp().getResponse<Response>();
    const key = req.header('idempotency-key');
    if (!key || !KEY_RE.test(key)) {
      throw new AppError(
        400,
        'IDEMPOTENCY_KEY_REQUIRED',
        'Cabeçalho Idempotency-Key obrigatório (8 a 128 caracteres).',
      );
    }
    const scope = req.auth?.organizationId ?? req.auth?.userId ?? 'anon';
    const redisKey = `idem:${scope}:${req.method}:${req.baseUrl + req.path}:${createHash('sha256').update(key).digest('hex')}`;
    const hasher = createHash('sha256').update(JSON.stringify(req.body ?? {}));
    // Upload multipart (interceptor de arquivo antes deste): o arquivo também é parte do corpo.
    const file = (req as { file?: { buffer?: Buffer } }).file;
    if (file?.buffer) hasher.update(file.buffer);
    const hash = hasher.digest('hex');

    return from(this.begin(redisKey, hash)).pipe(
      switchMap((replay) => {
        if (replay) {
          res.status(replay.status ?? 200).setHeader('Idempotent-Replayed', 'true');
          return of(replay.body);
        }
        return next.handle().pipe(
          tap({
            next: (body) => {
              // Status final só é conhecido no envio (handlers que trocam 200/201 via passthrough).
              res.once('finish', () => {
                const done: Stored = { state: 'done', hash, status: res.statusCode, body: body ?? null };
                this.redis
                  .set(redisKey, JSON.stringify(done), 'EX', TTL_DONE_S)
                  .catch((err: Error) => logger.event('warn', 'idempotency_store_failed', { error: err.message }));
              });
            },
            error: () => void this.redis.del(redisKey).catch(() => undefined),
          }),
        );
      }),
    );
  }

  /** Reserva a chave (SET NX) ou devolve a resposta guardada. */
  private async begin(redisKey: string, hash: string): Promise<Stored | null> {
    let raw: string | null;
    try {
      const pending: Stored = { state: 'pending', hash };
      const reserved = await this.redis.set(redisKey, JSON.stringify(pending), 'EX', TTL_PENDING_S, 'NX');
      if (reserved === 'OK') return null;
      raw = await this.redis.get(redisKey);
    } catch {
      // Sem Redis não há garantia de "uma vez só": recusar é mais seguro que executar.
      throw new AppError(503, 'IDEMPOTENCY_UNAVAILABLE', 'Serviço de idempotência indisponível.');
    }
    if (!raw) return this.begin(redisKey, hash);
    const stored = JSON.parse(raw) as Stored;
    if (stored.hash !== hash)
      throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'Idempotency-Key já usada com outro corpo.');
    if (stored.state === 'pending')
      throw new AppError(409, 'IDEMPOTENCY_IN_PROGRESS', 'Requisição com esta chave em andamento.');
    return stored;
  }
}
