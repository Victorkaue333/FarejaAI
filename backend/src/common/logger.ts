import { AsyncLocalStorage } from 'node:async_hooks';

import type { LoggerService } from '@nestjs/common';

export interface RequestContext {
  requestId: string;
  userId?: string;
  organizationId?: string;
}

/** Contexto por requisição (requestId, ator) disponível para logs, auditoria e cliente da IA. */
export const requestContext = new AsyncLocalStorage<RequestContext>();
export const currentRequestId = (): string | undefined => requestContext.getStore()?.requestId;

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 } as const;
type Level = keyof typeof LEVELS;

/** Chaves nunca escritas em log (segredos e conteúdo pessoal). Comparação sem caixa e por substring. */
const REDACT = ['password', 'token', 'secret', 'authorization', 'cookie', 'body', 'text', 'email', 'phone', 'contact'];

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value instanceof Error) return { name: value.name, message: value.message };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = REDACT.some((r) => k.toLowerCase().includes(r)) ? '[redacted]' : redact(v, depth + 1);
  }
  return out;
}

/** Logger JSON de uma linha por evento em stdout (docker/README "Logs"). */
export class JsonLogger implements LoggerService {
  constructor(private readonly minLevel: Level = 'info') {}

  private write(level: Level, message: unknown, context?: string, extra?: Record<string, unknown>) {
    if (LEVELS[level] < LEVELS[this.minLevel]) return;
    const ctx = requestContext.getStore();
    const line: Record<string, unknown> = {
      ts: new Date().toISOString(),
      level,
      msg: typeof message === 'string' ? message : 'event',
      ...(context ? { context } : {}),
      ...(ctx ? { requestId: ctx.requestId, userId: ctx.userId, organizationId: ctx.organizationId } : {}),
      ...(typeof message === 'object' && message !== null ? (redact(message) as object) : {}),
      ...(extra ? (redact(extra) as object) : {}),
    };
    process.stdout.write(`${JSON.stringify(line)}\n`);
  }

  log(message: unknown, context?: string) {
    this.write('info', message, context);
  }
  error(message: unknown, stackOrContext?: string, context?: string) {
    // Stack só em debug: pode carregar trechos de dados.
    const extra = this.minLevel === 'debug' && context && stackOrContext ? { stack: stackOrContext } : undefined;
    this.write('error', message, context ?? stackOrContext, extra);
  }
  warn(message: unknown, context?: string) {
    this.write('warn', message, context);
  }
  debug(message: unknown, context?: string) {
    this.write('debug', message, context);
  }
  verbose(message: unknown, context?: string) {
    this.write('debug', message, context);
  }
  event(level: Level, msg: string, fields: Record<string, unknown>, context?: string) {
    this.write(level, msg, context, fields);
  }
}

const envLevel = process.env.LOG_LEVEL ?? 'info';
export const logger = new JsonLogger(envLevel in LEVELS ? (envLevel as Level) : 'info');
