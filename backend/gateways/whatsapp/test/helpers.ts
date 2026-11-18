import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { vi } from 'vitest';
import { GatewayEvent } from '../contracts/events.js';
import type { GatewayConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import type { RawMessage } from '../src/providers/types.js';
import type { EventPublisher, EventTransport } from '../src/publisher.js';
import { signAuthorization } from '../src/send/authorization.js';

export const ORG = '0b6f3c1e-8a59-4c7e-9b1d-2f4a6c8e0a11';
export const OTHER_ORG = '9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
export const CONV = '5d2e7f90-1a3b-4c5d-8e9f-0a1b2c3d4e5f';
export const SESSION = 'sess-test';
export const SECRET = 's'.repeat(40);
export const TOKEN = 't'.repeat(40);
export const PHONE = '5511987654321';
export const CONTACT_JID = `${PHONE}@s.whatsapp.net`;

export const tmp = () => mkdtemp(join(tmpdir(), 'wa-gw-'));
export const key32 = () => Buffer.alloc(32, 7);

export function testConfig(dataDir: string, over: Partial<GatewayConfig> = {}): GatewayConfig {
  return {
    mode: 'simulated',
    organizationId: ORG,
    sessionId: SESSION,
    dataDir,
    credentialsKey: key32(),
    host: '127.0.0.1',
    port: 0,
    internalToken: TOKEN,
    sendSigningSecret: SECRET,
    backendUrl: 'http://127.0.0.1:9',
    backendCallbackToken: 'b'.repeat(40),
    redisUrl: 'redis://127.0.0.1:1',
    eventsQueue: 'whatsapp-events',
    logLevel: 'info',
    sendAuthMaxTtlSeconds: 300,
    backendVerifyTimeoutMs: 500,
    sendMaxPerMinute: 20,
    reconnect: { baseMs: 1000, maxMs: 60_000, maxAttempts: 3 },
    ...over,
  };
}

/** Logger que guarda tudo o que foi escrito (para provar ausência de PII). */
export function captureLogger() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      lines.push(String(chunk));
      cb();
    },
  });
  return { logger: createLogger('trace', stream), lines, text: () => lines.join('') };
}

/** Publisher que só coleta, validando cada evento contra o contrato. */
export class CollectingPublisher implements EventPublisher {
  events: GatewayEvent[] = [];
  async publish(e: GatewayEvent) {
    this.events.push(GatewayEvent.parse(e));
  }
  pending() {
    return 0;
  }
  isHealthy() {
    return true;
  }
  ofType<T extends GatewayEvent['event_type']>(t: T) {
    return this.events.filter((e) => e.event_type === t) as Extract<GatewayEvent, { event_type: T }>[];
  }
}

export class FakeTransport implements EventTransport {
  published: GatewayEvent[] = [];
  failing = false;
  async publish(e: GatewayEvent) {
    if (this.failing) throw new Error('redis down');
    this.published.push(GatewayEvent.parse(e));
  }
  isReady() {
    return !this.failing;
  }
  async close() {}
}

export function inbound(id: string, text: string, opts: { ts?: number; jid?: string; fromMe?: boolean } = {}): RawMessage {
  return {
    key: { remoteJid: opts.jid ?? CONTACT_JID, id, fromMe: opts.fromMe ?? false },
    message: { conversation: text },
    messageTimestamp: opts.ts ?? 1_763_400_000,
    pushName: 'Cliente Teste',
  } as RawMessage;
}

export function signedCommand(over: Record<string, unknown> = {}, now = Date.now()) {
  const fields = {
    organization_id: ORG,
    session_id: SESSION,
    conversation_id: CONV,
    recipient: PHONE,
    text: 'Olá! Mensagem aprovada pelo backend.',
    authorization_id: crypto.randomUUID(),
    expires_at: new Date(now + 120_000).toISOString(),
    ...over,
  } as {
    organization_id: string;
    session_id: string;
    conversation_id: string;
    recipient: string;
    text: string;
    authorization_id: string;
    expires_at: string;
  };
  return {
    organization_id: fields.organization_id,
    conversation_id: fields.conversation_id,
    recipient: fields.recipient,
    text: fields.text,
    authorization: {
      authorization_id: fields.authorization_id,
      expires_at: fields.expires_at,
      signature: signAuthorization(SECRET, fields),
    },
  };
}

// ---- socket Baileys falso (nenhuma conexão real) ----
type Handler = (data: unknown) => void;
export class FakeEv {
  private handlers = new Map<string, Handler[]>();
  on(event: string, fn: Handler) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]);
  }
  emit(event: string, data: unknown) {
    for (const fn of this.handlers.get(event) ?? []) fn(data);
  }
}

export const boom = (statusCode: number) => Object.assign(new Error('closed'), { output: { statusCode } });

export function fakeSocketFactory() {
  const sockets: {
    ev: FakeEv;
    config: { auth: { creds: { registered?: boolean; noiseKey?: unknown } } };
    end: ReturnType<typeof vi.fn>;
    logout: ReturnType<typeof vi.fn>;
    sendMessage: ReturnType<typeof vi.fn>;
    requestPairingCode: ReturnType<typeof vi.fn>;
    close: (code: number) => void;
    open: () => void;
  }[] = [];
  const factory = vi.fn((config: unknown) => {
    const ev = new FakeEv();
    const s = {
      ev,
      config: config as never,
      end: vi.fn(),
      logout: vi.fn(async () => s.close(401)),
      sendMessage: vi.fn(async (jid: string) => ({ key: { id: 'OUTMSG1', remoteJid: jid, fromMe: true } })),
      requestPairingCode: vi.fn(async () => 'ABCD-1234'),
      close: (code: number) =>
        ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: boom(code), date: new Date() } }),
      open: () => ev.emit('connection.update', { connection: 'open' }),
    };
    sockets.push(s);
    return s as never;
  });
  return { factory, sockets, last: () => sockets[sockets.length - 1]! };
}

export const flush = () => new Promise((r) => setImmediate(r));
