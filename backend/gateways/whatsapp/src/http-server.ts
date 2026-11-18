import { randomUUID, timingSafeEqual, createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { z } from 'zod';
import type { SendOutcomeResponse } from '../contracts/send.js';
import type { Logger } from './logger.js';
import type { EventPublisher } from './publisher.js';
import type { SendResultStore } from './send/result-store.js';
import type { SendService } from './send/send-service.js';
import { SessionError, type SessionManager } from './session-manager.js';

const MAX_BODY = 64 * 1024;

const PairingBody = z.discriminatedUnion('method', [
  z.object({ method: z.literal('qr') }),
  z.object({ method: z.literal('code'), phone: z.string().regex(/^[1-9]\d{7,14}$/) }),
]);
const ConfirmBody = z.object({ confirm_session_id: z.string() });

export interface HttpDeps {
  internalToken: string;
  sessionId: string;
  session: SessionManager;
  sender: SendService;
  results: SendResultStore;
  publisher: EventPublisher;
  logger: Logger;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly title: string,
  ) {
    super(title);
  }
}

// Compara hashes de tamanho fixo: tempo constante mesmo com tamanhos diferentes.
const sameSecret = (a: string, b: string) =>
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

function send(res: ServerResponse, status: number, body: unknown, requestId: string) {
  res.writeHead(status, {
    'content-type': status >= 400 ? 'application/problem+json' : 'application/json',
    'x-request-id': requestId,
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'request body too large');
    chunks.push(chunk as Buffer);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'request body is not valid JSON');
  }
}

/** API interna (rede Docker interna). /health e /ready são abertas; o resto exige Bearer. */
export function createHttpServer(d: HttpDeps): Server {
  const base = `/internal/v1/sessions/${d.sessionId}`;

  const handle = async (req: IncomingMessage, res: ServerResponse, requestId: string) => {
    const url = new URL(req.url ?? '/', 'http://gateway.internal');
    const route = `${req.method} ${url.pathname}`;

    if (route === 'GET /health') return send(res, 200, { status: 'ok' }, requestId);
    if (route === 'GET /ready') {
      const ready = d.publisher.isHealthy();
      return send(
        res,
        ready ? 200 : 503,
        {
          status: ready ? 'ready' : 'degraded',
          session_state: d.session.getState(),
          outbox_pending: d.publisher.pending(),
        },
        requestId,
      );
    }

    if (!url.pathname.startsWith('/internal/')) throw new HttpError(404, 'NOT_FOUND', 'route not found');
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token || !sameSecret(token, d.internalToken)) {
      throw new HttpError(401, 'UNAUTHENTICATED', 'missing or invalid bearer token');
    }
    if (!url.pathname.startsWith(`${base}/`)) throw new HttpError(404, 'SESSION_NOT_FOUND', 'unknown session');

    if (route.startsWith(`GET ${base}/sends/`)) {
      const id = z.uuid().safeParse(url.pathname.slice(`${base}/sends/`.length));
      if (!id.success) throw new HttpError(422, 'VALIDATION_FAILED', 'authorization_id must be a UUID');
      let outcome;
      try {
        outcome = await d.results.get(id.data);
      } catch (err) {
        d.logger.error({ err_name: (err as Error).name, request_id: requestId }, 'send result store read failed');
        throw new HttpError(503, 'RESULT_STORE_UNAVAILABLE', 'send result store unavailable');
      }
      const body: SendOutcomeResponse = { authorization_id: id.data, ...(outcome ?? { state: 'unknown' }) };
      return send(res, 200, body, requestId);
    }

    switch (route) {
      case `GET ${base}/status`:
        return send(res, 200, d.session.snapshot(), requestId);

      case `POST ${base}/pairing`: {
        const body = PairingBody.safeParse(await readJson(req));
        if (!body.success) throw new HttpError(422, 'VALIDATION_FAILED', 'invalid pairing request');
        await d.session.startPairing(body.data);
        return send(res, 202, d.session.snapshot(), requestId);
      }

      case `POST ${base}/logout`:
      case `POST ${base}/wipe`: {
        const body = ConfirmBody.safeParse(await readJson(req));
        if (!body.success || body.data.confirm_session_id !== d.sessionId) {
          throw new HttpError(422, 'CONFIRMATION_REQUIRED', 'confirm_session_id must match the session');
        }
        d.logger.warn({ action: route.endsWith('logout') ? 'logout' : 'wipe' }, 'authorized session action');
        if (route.endsWith('logout')) await d.session.logout();
        else await d.session.wipe();
        return send(res, 200, d.session.snapshot(), requestId);
      }

      case `POST ${base}/messages`: {
        const correlation = req.headers['x-correlation-id'];
        const result = await d.sender.send(await readJson(req), typeof correlation === 'string' ? correlation : undefined);
        if (result.ok) {
          return send(
            res,
            202,
            {
              authorization_id: result.authorization_id,
              external_message_id: result.external_message_id,
              remote_jid: result.remote_jid,
              status: 'SENT_TO_PROVIDER',
            },
            requestId,
          );
        }
        throw new HttpError(result.status, result.code, 'send refused');
      }
    }
    throw new HttpError(404, 'NOT_FOUND', 'route not found');
  };

  return createServer((req, res) => {
    const incoming = req.headers['x-request-id'];
    const requestId = typeof incoming === 'string' && /^[\w-]{1,64}$/.test(incoming) ? incoming : randomUUID();
    handle(req, res, requestId).catch((err: unknown) => {
      let problem: HttpError;
      if (err instanceof HttpError) problem = err;
      else if (err instanceof SessionError) {
        problem = new HttpError(409, err.code, err.message);
      } else {
        d.logger.error({ err_name: (err as Error).name, request_id: requestId }, 'unhandled request error');
        problem = new HttpError(500, 'INTERNAL_ERROR', 'internal error');
      }
      send(
        res,
        problem.status,
        { type: 'about:blank', title: problem.title, status: problem.status, code: problem.code, requestId },
        requestId,
      );
    });
  });
}
