// Contrato abstrato do provedor. Tipos do Baileys são importados só como tipo (apagados na compilação),
// então este arquivo não carrega o Baileys em tempo de execução.
import type { WAMessage, WAMessageUpdate } from 'baileys';

export type RawMessage = WAMessage;
export type RawMessageUpdate = WAMessageUpdate;

export type CloseReason =
  | 'logged_out' // 401: aparelho desvinculado
  | 'auth_failed' // 403/411/500: credencial recusada ou corrompida
  | 'connection_replaced' // 440: outra conexão assumiu
  | 'restart_required' // 515: reinício normal após pareamento
  | 'transient'; // rede, timeout, 428, 503...

export type ProviderEvent =
  | { type: 'connecting' }
  | { type: 'qr'; qr: string }
  | { type: 'pairing_code'; code: string }
  | { type: 'open' }
  | { type: 'close'; reason: CloseReason; code: number | null }
  | { type: 'messages'; upsertType: 'notify' | 'append'; messages: RawMessage[] }
  | { type: 'message_status'; updates: RawMessageUpdate[] };

export type PairingMethod = { method: 'qr' } | { method: 'code'; phone: string };

export interface MessagingProvider {
  readonly kind: 'simulated' | 'baileys';
  /** Abre a conexão; com `pairing`, inicia um pareamento novo (credenciais já apagadas pelo SessionManager). */
  connect(pairing?: PairingMethod): Promise<void>;
  /** Fecha a conexão mantendo as credenciais. */
  disconnect(): Promise<void>;
  /** Desvincula o aparelho no WhatsApp. */
  logout(): Promise<void>;
  sendText(jid: string, text: string): Promise<{ messageId: string }>;
  onEvent(listener: (event: ProviderEvent) => void): () => void;
  status(): 'closed' | 'connecting' | 'open';
}
