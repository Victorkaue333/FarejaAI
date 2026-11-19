import type { PayloadOf, SessionState } from '../contracts/events.js';
import { CredentialTamperError, type EncryptedFileStore } from './credential-store.js';
import { jidRef, type Logger } from './logger.js';
import type { MessageNormalizer } from './normalizer.js';
import type { CloseReason, MessagingProvider, PairingMethod, ProviderEvent } from './providers/types.js';
import { buildEvent, type EventPublisher } from './publisher.js';

export interface SessionManagerDeps {
  provider: MessagingProvider;
  credentials: EncryptedFileStore;
  publisher: EventPublisher;
  normalizer: MessageNormalizer;
  logger: Logger;
  organizationId: string;
  sessionId: string;
  reconnect: { baseMs: number; maxMs: number; maxAttempts: number };
  random?: () => number;
  now?: () => Date;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
}

export class SessionError extends Error {
  constructor(
    readonly code: 'PAIRING_NOT_ALLOWED' | 'SESSION_BUSY',
    message: string,
  ) {
    super(message);
  }
}

// qr_pending/pairing_code_pending ainda não têm credencial registrada: pedir de novo renova o QR/código
// ou troca o método. open/connecting/reconnecting podem ter credencial válida e ficam de fora.
const PAIRABLE: SessionState[] = [
  'idle',
  'logged_out',
  'auth_failed',
  'replaced',
  'failed',
  'stopped',
  'qr_pending',
  'pairing_code_pending',
];
/** Baileys 6.7: o 1º QR de um socket vive 60 s e os seguintes 20 s (Socket/socket.js, qrTimeout). */
const FIRST_QR_MS = 60_000;
const NEXT_QR_MS = 20_000;
// shortcut: o Baileys não informa a validade do código; 60 s é a janela garantida do 1º ref. Medir numa sessão real aprovada.
const PAIRING_CODE_MS = 60_000;

/**
 * Ciclo de vida da sessão: recuperação a partir do store cifrado, QR/código, reconexão com
 * backoff exponencial + jitter para falhas transitórias, e parada definitiva em logout/credencial
 * recusada (nunca reconecta sozinho nesses casos: exige novo pareamento autorizado).
 */
export class SessionManager {
  private state: SessionState = 'idle';
  private attempt = 0;
  private timer: unknown = null;
  // Toda ação do operador (parear, logout, wipe, stop) incrementa a geração: reconexões
  // agendadas ou em andamento de uma geração anterior são descartadas.
  private gen = 0;
  private freeRestartUsed = false;
  private qr: string | null = null;
  private pairingCode: string | null = null;
  private pairingExpiresAt: Date | null = null;
  private lastDisconnect: string | null = null;
  private updatedAt: Date;
  private readonly random: () => number;
  private readonly now: () => Date;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (h: unknown) => void;
  private readonly log: Logger;

  constructor(private readonly d: SessionManagerDeps) {
    this.random = d.random ?? Math.random;
    this.now = d.now ?? (() => new Date());
    this.setTimer = d.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = d.clearTimer ?? ((h) => clearTimeout(h as NodeJS.Timeout));
    this.updatedAt = this.now();
    this.log = d.logger.child({ session_id: d.sessionId });
    d.provider.onEvent((e) => {
      this.onProviderEvent(e).catch((err: unknown) =>
        this.log.error({ err_name: (err as Error).name, event: e.type }, 'failed to handle provider event'),
      );
    });
  }

  /** Inicialização: simulado conecta direto; real só reconecta se houver credencial gravada. */
  async start(): Promise<void> {
    if (this.d.provider.kind === 'simulated') return this.connect();
    let hasCreds: boolean;
    try {
      hasCreds = await this.d.credentials.has('creds');
    } catch (err) {
      if (!(err instanceof CredentialTamperError)) throw err;
      await this.transition('auth_failed');
      await this.emit('whatsapp.session.authentication_failed', {
        reason: 'credentials_unreadable',
        provider_code: null,
      });
      this.log.error('stored credentials failed integrity check; manual re-pairing required');
      return;
    }
    if (hasCreds) {
      this.log.info('recovering session from encrypted credential store');
      await this.connect();
    } else {
      this.log.info('no stored credentials; waiting for authorized pairing');
    }
  }

  async startPairing(method: PairingMethod): Promise<void> {
    if (this.d.provider.kind !== 'baileys') {
      throw new SessionError('PAIRING_NOT_ALLOWED', 'pairing is only available in real (baileys) mode');
    }
    if (!PAIRABLE.includes(this.state)) {
      throw new SessionError('SESSION_BUSY', `cannot pair while session is ${this.state}`);
    }
    this.gen++;
    this.cancelTimer();
    await this.d.credentials.wipe(); // pareamento sempre parte de credencial limpa
    this.attempt = 0;
    await this.connect(method);
  }

  /** Desvincula o aparelho e apaga as credenciais locais. */
  async logout(): Promise<void> {
    this.gen++;
    this.cancelTimer();
    const wasOpen = this.d.provider.status() === 'open';
    await this.transition('stopped'); // eventos de close a partir daqui não reconectam
    if (wasOpen) await this.d.provider.logout().catch(() => this.log.warn('provider logout failed'));
    await this.d.provider.disconnect();
    await this.d.credentials.wipe();
    await this.transition('logged_out');
    await this.disconnected('logout_requested', false, null);
  }

  /** Apaga as credenciais locais sem falar com o WhatsApp. */
  async wipe(): Promise<void> {
    this.gen++;
    this.cancelTimer();
    await this.transition('stopped');
    await this.d.provider.disconnect();
    await this.d.credentials.wipe();
    await this.transition('idle');
    await this.disconnected('wiped', false, null);
  }

  async stop(): Promise<void> {
    this.gen++;
    this.cancelTimer();
    await this.transition('stopped');
    await this.d.provider.disconnect();
  }

  isOpen(): boolean {
    return this.state === 'open' && this.d.provider.status() === 'open';
  }

  getState(): SessionState {
    return this.state;
  }

  snapshot() {
    return {
      session_id: this.d.sessionId,
      organization_id: this.d.organizationId,
      mode: this.d.provider.kind,
      state: this.state,
      qr: this.state === 'qr_pending' ? this.qr : null,
      pairing_code: this.state === 'pairing_code_pending' ? this.pairingCode : null,
      // Estimativa local de validade do QR/código atual; nulo fora do pareamento.
      pairing_expires_at:
        this.state === 'qr_pending' || this.state === 'pairing_code_pending'
          ? (this.pairingExpiresAt?.toISOString() ?? null)
          : null,
      reconnect_attempt: this.attempt,
      last_disconnect_reason: this.lastDisconnect,
      updated_at: this.updatedAt.toISOString(),
    };
  }

  // ---------------------------------------------------------------------------

  private async connect(pairing?: PairingMethod, gen = this.gen): Promise<void> {
    if (gen !== this.gen) return;
    // Socket novo = sequência nova de QR (o primeiro vive mais); QR/código antigos deixam de valer.
    this.qr = null;
    this.pairingCode = null;
    this.pairingExpiresAt = null;
    await this.transition(this.attempt > 0 ? 'reconnecting' : 'connecting');
    if (gen !== this.gen) return;
    try {
      await this.d.provider.connect(pairing);
    } catch (err) {
      this.log.warn({ err_name: (err as Error).name }, 'provider connect threw');
      await this.onClose('transient', null);
    }
  }

  private async onProviderEvent(e: ProviderEvent): Promise<void> {
    if (this.state === 'stopped' && e.type !== 'messages' && e.type !== 'message_status') return;
    switch (e.type) {
      case 'connecting':
        if (this.state !== 'reconnecting' && this.state !== 'qr_pending') await this.transition('connecting');
        return;
      case 'qr':
        this.pairingExpiresAt = new Date(this.now().getTime() + (this.qr === null ? FIRST_QR_MS : NEXT_QR_MS));
        this.qr = e.qr;
        await this.transition('qr_pending');
        return;
      case 'pairing_code':
        this.pairingCode = e.code;
        this.pairingExpiresAt = new Date(this.now().getTime() + PAIRING_CODE_MS);
        await this.transition('pairing_code_pending');
        return;
      case 'open':
        this.attempt = 0;
        this.freeRestartUsed = false;
        this.qr = null;
        this.pairingCode = null;
        this.pairingExpiresAt = null;
        await this.transition('open');
        this.log.info('session open');
        return;
      case 'close':
        return this.onClose(e.reason, e.code);
      case 'messages':
        for (const { ref, payload } of this.d.normalizer.received(e.upsertType, e.messages)) {
          this.log.info(
            { external_message_id: payload.external_message_id, chat: jidRef(payload.remote_jid) },
            'message received',
          );
          await this.d.publisher.publish(
            buildEvent({
              type: 'whatsapp.message.received',
              organizationId: this.d.organizationId,
              sessionId: this.d.sessionId,
              idempotencyKey: `wa.rcv.${this.d.sessionId}.${ref}`,
              occurredAt: new Date(payload.wa_timestamp),
              payload,
            }),
          );
        }
        return;
      case 'message_status':
        for (const { ref, payload } of this.d.normalizer.statuses(e.updates)) {
          await this.d.publisher.publish(
            buildEvent({
              type: 'whatsapp.message.status.updated',
              organizationId: this.d.organizationId,
              sessionId: this.d.sessionId,
              idempotencyKey: `wa.sts.${this.d.sessionId}.${ref}.${payload.status}`,
              occurredAt: this.now(),
              payload,
            }),
          );
        }
        return;
    }
  }

  private async onClose(reason: CloseReason, code: number | null) {
    if (this.state === 'stopped') return;
    const gen = this.gen;
    this.lastDisconnect = reason;
    this.log.warn({ reason, provider_status: code }, 'connection closed');
    switch (reason) {
      case 'logged_out':
        await this.transition('logged_out');
        return this.disconnected('logged_out', false, null);
      case 'auth_failed':
        await this.transition('auth_failed');
        return this.emit('whatsapp.session.authentication_failed', {
          reason: 'credentials_rejected',
          provider_code: code,
        });
      case 'connection_replaced':
        await this.transition('replaced');
        return this.disconnected('connection_replaced', false, null);
      case 'restart_required':
        // Normal logo após o pareamento: um reinício imediato grátis; repetido, vira transitório.
        if (!this.freeRestartUsed) {
          this.freeRestartUsed = true;
          await this.disconnected('restart_required', true, 0);
          return this.connect(undefined, gen);
        }
      // falls through
      case 'transient': {
        if (this.attempt >= this.d.reconnect.maxAttempts) {
          await this.transition('failed');
          return this.disconnected('reconnect_exhausted', false, null);
        }
        const delay = this.backoff(this.attempt);
        this.attempt++;
        await this.transition('reconnecting');
        await this.disconnected('transient', true, delay);
        if (gen !== this.gen) return; // logout/wipe/stop durante os awaits acima
        this.cancelTimer();
        this.timer = this.setTimer(() => {
          this.timer = null;
          void this.connect(undefined, gen);
        }, delay);
        return;
      }
    }
  }

  /** Backoff exponencial com "equal jitter": metade fixa + metade aleatória, limitado a maxMs. */
  backoff(attempt: number): number {
    const cap = Math.min(this.d.reconnect.maxMs, this.d.reconnect.baseMs * 2 ** attempt);
    return Math.round(cap / 2 + this.random() * (cap / 2));
  }

  private cancelTimer() {
    if (this.timer) this.clearTimer(this.timer);
    this.timer = null;
  }

  private async transition(next: SessionState): Promise<void> {
    const previous = this.state;
    if (previous === next) return;
    this.state = next;
    this.updatedAt = this.now();
    if (next === 'stopped') return; // estado interno de parada; não é publicado
    await this.emit('whatsapp.connection.updated', {
      state: next,
      previous_state: previous,
      pairing_available: next === 'qr_pending' || next === 'pairing_code_pending',
      reconnect_attempt: this.attempt,
    });
  }

  private disconnected(
    reason: PayloadOf<'whatsapp.session.disconnected'>['reason'],
    willReconnect: boolean,
    retryInMs: number | null,
  ) {
    return this.emit('whatsapp.session.disconnected', {
      reason,
      will_reconnect: willReconnect,
      retry_in_ms: retryInMs,
      reconnect_attempt: this.attempt,
    });
  }

  private emit<T extends Parameters<typeof buildEvent>[0]['type']>(type: T, payload: PayloadOf<T>) {
    return this.d.publisher.publish(
      buildEvent({
        type,
        organizationId: this.d.organizationId,
        sessionId: this.d.sessionId,
        occurredAt: this.now(),
        payload,
      }),
    );
  }
}
