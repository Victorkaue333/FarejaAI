import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { Prisma } from '@fareja/database';
import type { Request, Response } from 'express';
import { ZodError } from 'zod';

import { currentRequestId, logger } from './logger';

/** Erro de domínio com código estável (ProblemDetails.code). */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail?: string,
    readonly details?: Record<string, unknown>[],
    readonly headers?: Record<string, string>,
  ) {
    super(detail ?? code);
  }
}

export const notFound = (what = 'Recurso') => new AppError(404, 'NOT_FOUND', `${what} não encontrado.`);
export const conflict = (code: string, detail?: string) => new AppError(409, code, detail);
export const forbidden = (detail = 'Papel sem permissão para esta ação.') => new AppError(403, 'FORBIDDEN', detail);
export const unprocessable = (code: string, detail?: string) => new AppError(422, code, detail);

const TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  422: 'Unprocessable Content',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

const NEST_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  429: 'RATE_LIMITED',
};

interface Problem {
  status: number;
  code: string;
  detail?: string;
  details?: Record<string, unknown>[];
  headers?: Record<string, string>;
}

export function toProblem(err: unknown): Problem {
  if (err instanceof AppError) return err;
  if (err instanceof ZodError) {
    return {
      status: 422,
      code: 'VALIDATION_FAILED',
      detail: 'Dados inválidos.',
      details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    };
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') return { status: 409, code: 'CONFLICT', detail: 'Registro já existe.' };
    if (err.code === 'P2025') return { status: 404, code: 'NOT_FOUND', detail: 'Recurso não encontrado.' };
  }
  if (err instanceof HttpException) {
    const status = err.getStatus();
    // Corpo malformado (JSON inválido) chega como 400 do body-parser.
    return { status, code: NEST_CODES[status] ?? `HTTP_${status}`, detail: status < 500 ? err.message : undefined };
  }
  const status = (err as { status?: number; type?: string })?.status;
  if (status === 400 || status === 413) {
    return {
      status,
      code: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST',
      detail: 'Corpo da requisição inválido.',
    };
  }
  return { status: 500, code: 'INTERNAL_ERROR' };
}

/** Todo erro sai como ProblemDetails (RFC 9457) com requestId; nunca stack nem dado interno. */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  catch(err: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    const req = http.getRequest<Request>();
    const p = toProblem(err);
    if (p.status >= 500) {
      logger.event('error', 'unhandled_error', { error: err instanceof Error ? err : String(err), route: req.path });
    }
    if (res.headersSent) return;
    const requestId = currentRequestId() ?? String(res.getHeader('x-request-id') ?? '');
    for (const [k, v] of Object.entries(p.headers ?? {})) res.setHeader(k, v);
    res
      .status(p.status)
      .type('application/problem+json')
      .json({
        type: `/problems/${p.code.toLowerCase().replaceAll('_', '-')}`,
        title: TITLES[p.status] ?? HttpStatus[p.status] ?? 'Error',
        status: p.status,
        code: p.code,
        ...(p.detail ? { detail: p.detail } : {}),
        requestId,
        ...(p.details ? { details: p.details } : {}),
      });
  }
}
