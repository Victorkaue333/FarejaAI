import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Redis } from 'ioredis';
import { SIGNATURE_VERSION } from '../../contracts/send.js';

export interface SignedFields {
  organization_id: string;
  session_id: string;
  conversation_id: string;
  recipient: string;
  text: string;
  authorization_id: string;
  expires_at: string;
}

export const sha256Hex = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/** String canônica assinada pelo backend (docs/backend-contract.md §3). Campos separados por "\n". */
export function canonicalString(f: SignedFields): string {
  return [
    SIGNATURE_VERSION,
    f.organization_id,
    f.session_id,
    f.conversation_id,
    f.recipient,
    sha256Hex(f.text),
    f.authorization_id,
    f.expires_at,
  ].join('\n');
}

/** Referência do lado do backend; o gateway usa só para testes. */
export function signAuthorization(secret: string, f: SignedFields): string {
  return createHmac('sha256', secret).update(canonicalString(f), 'utf8').digest('hex');
}

export type AuthCheck =
  | { ok: true }
  | { ok: false; code: 'AUTH_INVALID_SIGNATURE' | 'AUTH_EXPIRED' | 'AUTH_TTL_TOO_LONG' };

export function verifyAuthorization(
  secret: string,
  f: SignedFields,
  signature: string,
  now: Date,
  maxTtlSeconds: number,
): AuthCheck {
  const expected = Buffer.from(signAuthorization(secret, f), 'hex');
  const given = Buffer.from(signature, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, code: 'AUTH_INVALID_SIGNATURE' };
  }
  const exp = Date.parse(f.expires_at);
  if (!Number.isFinite(exp) || exp <= now.getTime()) return { ok: false, code: 'AUTH_EXPIRED' };
  if (exp - now.getTime() > maxTtlSeconds * 1000) return { ok: false, code: 'AUTH_TTL_TOO_LONG' };
  return { ok: true };
}

/** Uso único da autorização. Falha do armazenamento propaga (o envio é recusado). */
export interface ReplayGuard {
  /** true se é o primeiro uso; false se já foi usada. */
  consume(authorizationId: string, ttlSeconds: number): Promise<boolean>;
}

export class RedisReplayGuard implements ReplayGuard {
  constructor(
    private readonly redis: Redis,
    private readonly sessionId: string,
  ) {}

  async consume(authorizationId: string, ttlSeconds: number): Promise<boolean> {
    const res = await this.redis.set(
      `wa-gw:send-auth:${this.sessionId}:${authorizationId}`,
      '1',
      'EX',
      Math.max(1, Math.ceil(ttlSeconds)),
      'NX',
    );
    return res === 'OK';
  }
}

export class MemoryReplayGuard implements ReplayGuard {
  private used = new Map<string, number>();
  constructor(private readonly now: () => number = Date.now) {}

  async consume(authorizationId: string, ttlSeconds: number): Promise<boolean> {
    const t = this.now();
    for (const [k, exp] of this.used) if (exp <= t) this.used.delete(k);
    if (this.used.has(authorizationId)) return false;
    this.used.set(authorizationId, t + ttlSeconds * 1000);
    return true;
  }
}
