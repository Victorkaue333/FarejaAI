import { randomUUID } from 'node:crypto';
import { SendTextCommand, type BlockReason } from '../../contracts/send.js';
import type { Logger } from '../logger.js';
import { jidRef } from '../logger.js';
import type { MessagingProvider } from '../providers/types.js';
import type { SessionManager } from '../session-manager.js';
import { sha256Hex, verifyAuthorization, type ReplayGuard } from './authorization.js';
import type { PolicyClient } from './policy-client.js';
import type { SendOutcome, SendResultStore } from './result-store.js';

export type SendErrorCode =
  | 'VALIDATION_FAILED'
  | 'AUTH_MISSING'
  | 'AUTH_INVALID_SIGNATURE'
  | 'AUTH_EXPIRED'
  | 'AUTH_TTL_TOO_LONG'
  | 'AUTH_REPLAYED'
  | 'ORGANIZATION_MISMATCH'
  | `BLOCKED_${BlockReason}`
  | 'BACKEND_UNAVAILABLE'
  | 'REPLAY_STORE_UNAVAILABLE'
  | 'GATEWAY_RATE_LIMITED'
  | 'SESSION_NOT_CONNECTED'
  | 'SEND_FAILED';

export type SendResult =
  | { ok: true; authorization_id: string; external_message_id: string; remote_jid: string }
  | { ok: false; status: number; code: SendErrorCode };

export interface SendServiceDeps {
  organizationId: string;
  sessionId: string;
  signingSecret: string;
  maxTtlSeconds: number;
  maxPerMinute: number;
  replay: ReplayGuard;
  results: SendResultStore;
  policy: PolicyClient;
  provider: MessagingProvider;
  session: SessionManager;
  logger: Logger;
  now?: () => Date;
}

const fail = (status: number, code: SendErrorCode): SendResult => ({ ok: false, status, code });

/**
 * Pipeline de envio, fechado em cada etapa:
 * schema → organização → HMAC (sha256 recalculado do texto recebido) → expiração/TTL →
 * sessão aberta → uso único → verificação de política no backend → limite local → provedor.
 * O gateway nunca decide conteúdo nem destinatário: só executa o que o backend assinou e reconfirmou.
 */
export class SendService {
  private recent: number[] = [];
  private readonly now: () => Date;

  constructor(private readonly d: SendServiceDeps) {
    this.now = d.now ?? (() => new Date());
  }

  async send(body: unknown, correlationHeader?: string): Promise<SendResult> {
    const raw = body as { authorization?: unknown } | null;
    if (!raw || typeof raw !== 'object' || raw.authorization == null) return fail(401, 'AUTH_MISSING');
    const parsed = SendTextCommand.safeParse(body);
    if (!parsed.success) {
      const authBad = parsed.error.issues.some((i) => i.path[0] === 'authorization');
      return authBad ? fail(401, 'AUTH_INVALID_SIGNATURE') : fail(422, 'VALIDATION_FAILED');
    }
    const cmd = parsed.data;
    const auth = cmd.authorization;
    const correlationId = cmd.correlation_id ?? correlationHeader ?? randomUUID();
    const log = this.d.logger.child({ authorization_id: auth.authorization_id, correlation_id: correlationId });

    if (cmd.organization_id !== this.d.organizationId) return fail(403, 'ORGANIZATION_MISMATCH');

    const now = this.now();
    const check = verifyAuthorization(
      this.d.signingSecret,
      { ...cmd, session_id: this.d.sessionId, authorization_id: auth.authorization_id, expires_at: auth.expires_at },
      auth.signature,
      now,
      this.d.maxTtlSeconds,
    );
    if (!check.ok) {
      log.warn({ reason: check.code }, 'send refused: authorization check failed');
      return fail(401, check.code);
    }

    // Antes de qualquer efeito (consumo da autorização aqui e no backend).
    if (!this.d.session.isOpen()) return fail(409, 'SESSION_NOT_CONNECTED');

    // Uso único antes da chamada ao backend: duas requisições simultâneas com a mesma autorização
    // não passam. Se o envio falhar depois, a autorização fica queimada e o backend emite outra.
    try {
      const ttl = (Date.parse(auth.expires_at) - now.getTime()) / 1000;
      if (!(await this.d.replay.consume(auth.authorization_id, ttl))) {
        log.warn('send refused: authorization replayed');
        return fail(409, 'AUTH_REPLAYED');
      }
    } catch {
      log.error('send refused: replay store unavailable');
      return fail(503, 'REPLAY_STORE_UNAVAILABLE');
    }
    // Registro de 24 h para a reconciliação do backend (o TTL do uso único é ≤ 300 s).
    await this.record(log, auth.authorization_id, { state: 'consumed' });

    const decision = await this.d.policy.verify(
      auth.authorization_id,
      {
        organization_id: cmd.organization_id,
        session_id: this.d.sessionId,
        conversation_id: cmd.conversation_id,
        recipient: cmd.recipient,
        text_sha256: sha256Hex(cmd.text),
        expires_at: auth.expires_at,
      },
      correlationId,
    );
    if (decision.decision === 'UNAVAILABLE') {
      log.error('send refused: backend policy check unavailable (fail closed)');
      return this.refuse(log, auth.authorization_id, 503, 'BACKEND_UNAVAILABLE');
    }
    if (decision.decision === 'BLOCKED') {
      log.warn({ reason: decision.reason }, 'send refused by backend policy');
      return this.refuse(log, auth.authorization_id, 403, `BLOCKED_${decision.reason}`);
    }

    if (!this.takeRateSlot(now.getTime())) {
      log.warn('send refused: gateway safety rate limit reached');
      return this.refuse(log, auth.authorization_id, 429, 'GATEWAY_RATE_LIMITED');
    }

    const jid = `${cmd.recipient}@s.whatsapp.net`;
    let messageId: string;
    try {
      ({ messageId } = await this.d.provider.sendText(jid, cmd.text));
    } catch (err) {
      // Ambíguo (o provedor pode ter repassado): o registro fica em `consumed`.
      log.error({ err_name: (err as Error).name }, 'provider send failed');
      return fail(502, 'SEND_FAILED');
    }
    log.info({ external_message_id: messageId, chat: jidRef(jid), provider: this.d.provider.kind }, 'message sent');
    await this.record(log, auth.authorization_id, { state: 'sent', external_message_id: messageId });
    return { ok: true, authorization_id: auth.authorization_id, external_message_id: messageId, remote_jid: jid };
  }

  private async refuse(log: Logger, authorizationId: string, status: number, code: SendErrorCode): Promise<SendResult> {
    await this.record(log, authorizationId, { state: 'refused', code });
    return fail(status, code);
  }

  /** Melhor esforço: falha do registro nunca muda a resposta do envio. */
  private async record(log: Logger, authorizationId: string, outcome: SendOutcome) {
    try {
      await this.d.results.put(authorizationId, outcome);
    } catch (err) {
      log.error({ err_name: (err as Error).name, state: outcome.state }, 'send result store write failed');
    }
  }

  private takeRateSlot(t: number): boolean {
    this.recent = this.recent.filter((x) => x > t - 60_000);
    if (this.recent.length >= this.d.maxPerMinute) return false;
    this.recent.push(t);
    return true;
  }
}
