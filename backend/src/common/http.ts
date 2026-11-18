import { randomUUID } from 'node:crypto';

import { Inject, Injectable, NestMiddleware, ParseUUIDPipe, PipeTransform } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';

import { APP_CONFIG, type AppConfig } from '../config/env';
import { AppError } from './errors';
import { logger, requestContext } from './logger';

/** Validação de entrada com zod (corpo e query). ZodError vira 422 VALIDATION_FAILED no filtro. */
export class ZodPipe<T extends z.ZodType> implements PipeTransform<unknown, z.infer<T>> {
  constructor(private readonly schema: T) {}
  transform(value: unknown): z.infer<T> {
    return this.schema.parse(value ?? {});
  }
}
export const zp = <T extends z.ZodType>(schema: T) => new ZodPipe(schema);

/** Path param uuid: id malformado vira 404 (não vaza 500 do Postgres nem existência). */
export const UuidParam = new ParseUUIDPipe({
  exceptionFactory: () => new AppError(404, 'NOT_FOUND', 'Recurso não encontrado.'),
});

export const CursorQuery = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const REQUEST_ID_RE = /^[A-Za-z0-9._:-]{8,128}$/;

/** X-Request-ID: aceita o recebido (formato seguro) ou gera; devolve no response; log de acesso. */
@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const incoming = req.header('x-request-id');
    const requestId = incoming && REQUEST_ID_RE.test(incoming) ? incoming : randomUUID();
    res.setHeader('X-Request-ID', requestId);
    const started = process.hrtime.bigint();
    const store = { requestId } as { requestId: string; userId?: string; organizationId?: string };
    res.on('finish', () => {
      // Caminho sem query string (pode ter filtros com dado pessoal).
      logger.event(res.statusCode >= 500 ? 'error' : 'info', 'http_request', {
        requestId,
        userId: store.userId,
        organizationId: store.organizationId,
        method: req.method,
        path: req.baseUrl + req.path,
        status: res.statusCode,
        durationMs: Number((process.hrtime.bigint() - started) / 1_000_000n),
      });
    });
    requestContext.run(store, next);
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF: requisição que muda estado precisa vir da origem do frontend (Origin ou Referer = WEB_ORIGIN)
 * ou, sem esses cabeçalhos (cliente não-navegador), trazer X-Requested-With — cabeçalho custom força
 * preflight CORS, que só WEB_ORIGIN passa. Complementa o SameSite=Lax do cookie.
 */
@Injectable()
export class CsrfMiddleware implements NestMiddleware {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}
  use(req: Request, _res: Response, next: NextFunction) {
    if (SAFE_METHODS.has(req.method)) return next();
    const origin = req.header('origin');
    const referer = req.header('referer');
    let ok: boolean;
    if (origin) ok = origin === this.config.WEB_ORIGIN;
    else if (referer) ok = safeOrigin(referer) === this.config.WEB_ORIGIN;
    else ok = Boolean(req.header('x-requested-with'));
    if (!ok) throw new AppError(403, 'CSRF_REJECTED', 'Origem da requisição não permitida.');
    next();
  }
}

function safeOrigin(url: string) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}
