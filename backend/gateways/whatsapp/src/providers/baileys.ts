// Único arquivo que importa o Baileys em tempo de execução. Só é carregado por import() dinâmico
// em gateway.ts quando MESSAGING_MODE=baileys E WA_REAL_SESSION_ENABLED=true.
import {
  Browsers,
  BufferJSON,
  DisconnectReason,
  initAuthCreds,
  makeCacheableSignalKeyStore,
  makeWASocket,
  proto,
  type AuthenticationCreds,
  type SignalDataTypeMap,
  type SignalKeyStore,
  type UserFacingSocketConfig,
  type WASocket,
} from 'baileys';
import { EncryptedFileStore } from '../credential-store.js';
import type { Logger } from '../logger.js';
import type { CloseReason, MessagingProvider, PairingMethod, ProviderEvent } from './types.js';

export type SocketLike = Pick<WASocket, 'ev' | 'end' | 'logout' | 'sendMessage' | 'requestPairingCode'>;
export type SocketFactory = (config: UserFacingSocketConfig) => SocketLike;

/** Codec do Baileys (Buffers ↔ JSON) para o store cifrado. */
export function createCredentialStore(dir: string, key: Buffer): EncryptedFileStore {
  return new EncryptedFileStore(dir, key, { replacer: BufferJSON.replacer, reviver: BufferJSON.reviver });
}

/** Equivalente ao useMultiFileAuthState, mas sobre o store cifrado. */
export async function loadEncryptedAuthState(store: EncryptedFileStore) {
  const creds = (await store.get<AuthenticationCreds>('creds')) ?? initAuthCreds();
  const keys: SignalKeyStore = {
    async get<T extends keyof SignalDataTypeMap>(type: T, ids: string[]) {
      const data: { [id: string]: SignalDataTypeMap[T] } = {};
      await Promise.all(
        ids.map(async (id) => {
          let value = await store.get<SignalDataTypeMap[T]>(`${type}-${id}`);
          if (type === 'app-state-sync-key' && value) {
            value = proto.Message.AppStateSyncKeyData.fromObject(value) as unknown as SignalDataTypeMap[T];
          }
          if (value) data[id] = value;
        }),
      );
      return data;
    },
    async set(data) {
      const tasks: Promise<void>[] = [];
      for (const category of Object.keys(data) as (keyof SignalDataTypeMap)[]) {
        for (const [id, value] of Object.entries(data[category] ?? {})) {
          const name = `${category}-${id}`;
          tasks.push(value ? store.set(name, value) : store.delete(name));
        }
      }
      await Promise.all(tasks);
    },
  };
  return { creds, keys, saveCreds: () => store.set('creds', creds) };
}

export function mapDisconnectCode(code: number | null): CloseReason {
  switch (code) {
    case DisconnectReason.loggedOut:
      return 'logged_out';
    case DisconnectReason.forbidden:
    case DisconnectReason.badSession:
    case DisconnectReason.multideviceMismatch:
      return 'auth_failed';
    case DisconnectReason.connectionReplaced:
      return 'connection_replaced';
    case DisconnectReason.restartRequired:
      return 'restart_required';
    default:
      return 'transient';
  }
}

export class BaileysProvider implements MessagingProvider {
  readonly kind = 'baileys' as const;
  private sock: SocketLike | null = null;
  private state: 'closed' | 'connecting' | 'open' = 'closed';
  private listeners = new Set<(e: ProviderEvent) => void>();
  // Incrementa em disconnect/logout (drop). Um close natural NÃO incrementa: o Baileys pode gravar
  // creds logo após o close 515 do pareamento, e essas creds precisam ser salvas.
  private epoch = 0;

  constructor(
    private readonly store: EncryptedFileStore,
    private readonly logger: Logger,
    private readonly makeSocket: SocketFactory = makeWASocket,
  ) {}

  async connect(pairing?: PairingMethod): Promise<void> {
    if (this.sock) this.drop();
    const { creds, keys, saveCreds } = await loadEncryptedAuthState(this.store);
    // Logger próprio e mudo: o log interno do Baileys inclui JIDs e conteúdo.
    const baileysLogger = this.logger.child({ component: 'baileys' });
    baileysLogger.level = 'silent';

    const sock = this.makeSocket({
      auth: { creds, keys: makeCacheableSignalKeyStore(keys, baileysLogger) },
      logger: baileysLogger,
      browser: Browsers.ubuntu('Fareja.AI Gateway'),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false,
    });
    this.sock = sock;
    this.state = 'connecting';
    let pairingRequested = false;
    const epoch = this.epoch;

    sock.ev.on('creds.update', () => {
      if (epoch !== this.epoch) return; // socket descartado (wipe/logout): não regrava credenciais
      saveCreds().catch((err: unknown) =>
        this.logger.error({ err_name: (err as Error).name }, 'failed to persist credentials'),
      );
    });

    sock.ev.on('connection.update', (u) => {
      if (sock !== this.sock) return; // evento de socket antigo
      if (u.qr) {
        if (pairing?.method === 'code' && !creds.registered) {
          if (!pairingRequested) {
            pairingRequested = true;
            sock
              .requestPairingCode(pairing.phone)
              .then((code) => this.emit({ type: 'pairing_code', code }))
              .catch(() => this.logger.error('pairing code request failed'));
          }
        } else {
          this.emit({ type: 'qr', qr: u.qr });
        }
      }
      if (u.connection === 'connecting') {
        this.state = 'connecting';
        this.emit({ type: 'connecting' });
      } else if (u.connection === 'open') {
        this.state = 'open';
        this.emit({ type: 'open' });
      } else if (u.connection === 'close') {
        const err = u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined;
        const code = err?.output?.statusCode ?? null;
        this.sock = null;
        this.state = 'closed';
        this.emit({ type: 'close', reason: mapDisconnectCode(code), code });
      }
    });

    sock.ev.on('messages.upsert', ({ messages, type }) => {
      if (sock === this.sock) this.emit({ type: 'messages', upsertType: type, messages });
    });
    sock.ev.on('messages.update', (updates) => {
      if (sock === this.sock) this.emit({ type: 'message_status', updates });
    });
  }

  async disconnect(): Promise<void> {
    this.drop();
  }

  async logout(): Promise<void> {
    const sock = this.sock;
    if (!sock) return;
    await sock.logout();
  }

  async sendText(jid: string, text: string): Promise<{ messageId: string }> {
    if (!this.sock || this.state !== 'open') throw new Error('session not open');
    const msg = await this.sock.sendMessage(jid, { text });
    const messageId = msg?.key.id;
    if (!messageId) throw new Error('provider returned no message id');
    return { messageId };
  }

  onEvent(listener: (e: ProviderEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  status() {
    return this.state;
  }

  private drop(): void {
    const sock = this.sock;
    this.epoch++;
    this.sock = null; // antes do end(): o close resultante é ignorado
    this.state = 'closed';
    sock?.end(undefined);
  }

  private emit(event: ProviderEvent): void {
    for (const l of this.listeners) l(event);
  }
}
