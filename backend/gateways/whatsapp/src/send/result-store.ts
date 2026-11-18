import type { Redis } from 'ioredis';

/** Desfecho de uma autorização depois do uso único (docs/backend-contract.md §3.4). */
export type SendOutcome =
  | { state: 'consumed' }
  | { state: 'refused'; code: string }
  | { state: 'sent'; external_message_id: string };

export const SEND_RESULT_TTL_SECONDS = 24 * 60 * 60;

/** Registro do resultado do envio por autorização, para a reconciliação do backend. */
export interface SendResultStore {
  put(authorizationId: string, outcome: SendOutcome): Promise<void>;
  /** null se não há registro (nunca passou do uso único, expirou ou a gravação falhou). */
  get(authorizationId: string): Promise<SendOutcome | null>;
}

export class RedisSendResultStore implements SendResultStore {
  constructor(
    private readonly redis: Redis,
    private readonly sessionId: string,
  ) {}

  private key(authorizationId: string) {
    return `wa-gw:send-result:${this.sessionId}:${authorizationId}`;
  }

  async put(authorizationId: string, outcome: SendOutcome): Promise<void> {
    await this.redis.set(this.key(authorizationId), JSON.stringify(outcome), 'EX', SEND_RESULT_TTL_SECONDS);
  }

  async get(authorizationId: string): Promise<SendOutcome | null> {
    const raw = await this.redis.get(this.key(authorizationId));
    return raw ? (JSON.parse(raw) as SendOutcome) : null;
  }
}

// shortcut: sem expiração de 24 h, serve para testes e modo sem Redis; usar o Redis em produção.
export class MemorySendResultStore implements SendResultStore {
  private results = new Map<string, SendOutcome>();

  async put(authorizationId: string, outcome: SendOutcome): Promise<void> {
    this.results.set(authorizationId, outcome);
  }

  async get(authorizationId: string): Promise<SendOutcome | null> {
    return this.results.get(authorizationId) ?? null;
  }
}
