// Contrato local do gateway WhatsApp (proposta para docs/contracts, ver docs/backend-contract.md).
// Eventos publicados na fila BullMQ `whatsapp-events`. Nenhuma entidade de CRM aparece aqui.
import { z } from 'zod';

export const EVENT_SCHEMA_VERSION = '1.0' as const;

export const SessionState = z.enum([
  'idle', // sem credencial; aguardando pareamento autorizado
  'connecting',
  'qr_pending',
  'pairing_code_pending',
  'open',
  'reconnecting',
  'logged_out', // aparelho desvinculado: exige novo pareamento autorizado
  'auth_failed', // credencial inválida/adulterada ou recusada: exige ação humana
  'replaced', // outra conexão assumiu a sessão
  'failed', // tentativas de reconexão esgotadas
  'stopped',
]);
export type SessionState = z.infer<typeof SessionState>;

export const MessageStatus = z.enum(['PENDING', 'SENT', 'DELIVERED', 'READ', 'PLAYED', 'FAILED']);
export type MessageStatus = z.infer<typeof MessageStatus>;

export const MessageType = z.enum([
  'text',
  'image',
  'video',
  'audio',
  'document',
  'sticker',
  'location',
  'contact',
  'other',
  // Sinais sobre outra mensagem (target_external_message_id): não são mensagem comercial nova.
  'reaction', // text = emoji; '' = reação removida
  'edit', // text = novo texto da mensagem editada
  'revoke', // contato apagou a mensagem para todos (text nulo)
]);
export type MessageType = z.infer<typeof MessageType>;

export const ConnectionUpdatedPayload = z.object({
  state: SessionState,
  previous_state: SessionState,
  // O QR/código nunca viaja no evento; só a API interna o expõe ao operador autorizado.
  pairing_available: z.boolean(),
  reconnect_attempt: z.number().int().min(0),
});

export const MessageReceivedPayload = z.object({
  external_message_id: z.string().min(1),
  remote_jid: z.string().min(1),
  // E.164 sem "+", quando conhecido. JIDs @lid não revelam o número.
  phone_e164: z.string().regex(/^[1-9]\d{7,14}$/).nullable(),
  contact_name: z.string().max(256).nullable(),
  message_type: MessageType,
  text: z.string().nullable(),
  wa_timestamp: z.iso.datetime(),
  // Aditivos (schema 1.0): presentes só quando se aplicam. Mídia nunca é baixada nem viaja no evento.
  target_external_message_id: z.string().min(1).optional(),
  forwarded: z.literal(true).optional(),
});

export const MessageStatusUpdatedPayload = z.object({
  external_message_id: z.string().min(1),
  remote_jid: z.string().min(1),
  status: MessageStatus,
  // Rank monotônico: o backend nunca regride um status já gravado (READ → DELIVERED é ignorado).
  status_rank: z.number().int().min(0),
});

export const DisconnectReason = z.enum([
  'transient',
  'restart_required',
  'logged_out',
  'connection_replaced',
  'reconnect_exhausted',
  'logout_requested',
  'wiped',
]);

export const SessionDisconnectedPayload = z.object({
  reason: DisconnectReason,
  will_reconnect: z.boolean(),
  retry_in_ms: z.number().int().min(0).nullable(),
  reconnect_attempt: z.number().int().min(0),
});

export const AuthenticationFailedPayload = z.object({
  reason: z.enum(['credentials_rejected', 'credentials_unreadable']),
  provider_code: z.number().int().nullable(),
});

const envelope = <T extends string, P extends z.ZodType>(eventType: T, payload: P) =>
  z.object({
    schema_version: z.literal(EVENT_SCHEMA_VERSION),
    event_id: z.uuid(),
    event_type: z.literal(eventType),
    organization_id: z.uuid(),
    session_id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
    occurred_at: z.iso.datetime(),
    // Chave estável: o mesmo fato gera a mesma chave (dedupe na fila e no backend).
    idempotency_key: z.string().regex(/^[A-Za-z0-9._-]{1,200}$/),
    correlation_id: z.string().min(1).max(128),
    payload,
  });

export const ConnectionUpdatedEvent = envelope('whatsapp.connection.updated', ConnectionUpdatedPayload);
export const MessageReceivedEvent = envelope('whatsapp.message.received', MessageReceivedPayload);
export const MessageStatusUpdatedEvent = envelope(
  'whatsapp.message.status.updated',
  MessageStatusUpdatedPayload,
);
export const SessionDisconnectedEvent = envelope('whatsapp.session.disconnected', SessionDisconnectedPayload);
export const AuthenticationFailedEvent = envelope(
  'whatsapp.session.authentication_failed',
  AuthenticationFailedPayload,
);

export const GatewayEvent = z.discriminatedUnion('event_type', [
  ConnectionUpdatedEvent,
  MessageReceivedEvent,
  MessageStatusUpdatedEvent,
  SessionDisconnectedEvent,
  AuthenticationFailedEvent,
]);
export type GatewayEvent = z.infer<typeof GatewayEvent>;
export type GatewayEventType = GatewayEvent['event_type'];
export type PayloadOf<T extends GatewayEventType> = Extract<GatewayEvent, { event_type: T }>['payload'];
