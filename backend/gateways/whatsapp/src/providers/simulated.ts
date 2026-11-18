import { randomUUID } from 'node:crypto';
import type { Logger } from '../logger.js';
import type { MessagingProvider, PairingMethod, ProviderEvent, RawMessage, RawMessageUpdate } from './types.js';

/**
 * Provedor simulado: não abre socket, não importa o Baileys, não toca a rede.
 * Envio só grava em memória. Os métodos `simulate*` existem para testes e demonstração.
 */
export class SimulatedProvider implements MessagingProvider {
  readonly kind = 'simulated' as const;
  readonly sent: { jid: string; text: string; messageId: string }[] = [];
  private listeners = new Set<(e: ProviderEvent) => void>();
  private state: 'closed' | 'connecting' | 'open' = 'closed';

  constructor(private readonly logger: Logger) {}

  async connect(_pairing?: PairingMethod): Promise<void> {
    this.state = 'connecting';
    this.emit({ type: 'connecting' });
    this.state = 'open';
    this.emit({ type: 'open' });
  }

  async disconnect(): Promise<void> {
    this.state = 'closed';
  }

  async logout(): Promise<void> {
    this.state = 'closed';
    this.emit({ type: 'close', reason: 'logged_out', code: 401 });
  }

  async sendText(jid: string, text: string): Promise<{ messageId: string }> {
    if (this.state !== 'open') throw new Error('simulated session not open');
    const messageId = `SIM${randomUUID().replace(/-/g, '').toUpperCase()}`;
    this.sent.push({ jid, text, messageId });
    this.logger.info({ external_message_id: messageId }, 'simulated send recorded (nothing left this process)');
    return { messageId };
  }

  onEvent(listener: (e: ProviderEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  status() {
    return this.state;
  }

  // ---- ganchos de simulação ----
  simulateEvent(event: ProviderEvent): void {
    if (event.type === 'open') this.state = 'open';
    if (event.type === 'close') this.state = 'closed';
    if (event.type === 'connecting') this.state = 'connecting';
    this.emit(event);
  }

  simulateIncoming(messages: RawMessage[], upsertType: 'notify' | 'append' = 'notify'): void {
    this.emit({ type: 'messages', upsertType, messages });
  }

  simulateStatus(updates: RawMessageUpdate[]): void {
    this.emit({ type: 'message_status', updates });
  }

  private emit(event: ProviderEvent): void {
    for (const l of this.listeners) l(event);
  }
}
