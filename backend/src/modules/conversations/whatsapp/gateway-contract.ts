import { createHash, createHmac } from 'node:crypto';

import { z } from 'zod';

/**
 * Espelho do contrato local do gateway (backend/gateways/whatsapp/contracts/*.ts, schema_version 1.0;
 * docs/backend-contract.md). Copiado porque o gateway é pacote ESM separado (não importamos dele).
 */
export const SIGNATURE_VERSION = 'fareja-wa-send-v1';

const SessionState = z.enum([
  'idle',
  'connecting',
  'qr_pending',
  'pairing_code_pending',
  'open',
  'reconnecting',
  'logged_out',
  'auth_failed',
  'replaced',
  'failed',
  'stopped',
]);
export const WaMessageStatus = z.enum(['PENDING', 'SENT', 'DELIVERED', 'READ', 'PLAYED', 'FAILED']);

const envelope = <T extends string, P extends z.ZodType>(eventType: T, payload: P) =>
  z.object({
    schema_version: z.literal('1.0'),
    event_id: z.uuid(),
    event_type: z.literal(eventType),
    organization_id: z.uuid(),
    session_id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
    occurred_at: z.iso.datetime(),
    idempotency_key: z.string().regex(/^[A-Za-z0-9._-]{1,200}$/),
    correlation_id: z.string().min(1).max(128),
    payload,
  });

export const GatewayEvent = z.discriminatedUnion('event_type', [
  envelope(
    'whatsapp.connection.updated',
    z.object({
      state: SessionState,
      previous_state: SessionState,
      pairing_available: z.boolean(),
      reconnect_attempt: z.number().int().min(0),
    }),
  ),
  envelope(
    'whatsapp.message.received',
    z.object({
      external_message_id: z.string().min(1),
      remote_jid: z.string().min(1),
      phone_e164: z
        .string()
        .regex(/^[1-9]\d{7,14}$/)
        .nullable(),
      contact_name: z.string().max(256).nullable(),
      message_type: z.enum([
        'text',
        'image',
        'video',
        'audio',
        'document',
        'sticker',
        'location',
        'contact',
        'other',
        'reaction',
        'edit',
        'revoke',
      ]),
      text: z.string().nullable(),
      wa_timestamp: z.iso.datetime(),
      /** Alvo de reação/edição/apagamento (aditivo no schema 1.0). */
      target_external_message_id: z.string().min(1).optional(),
      forwarded: z.literal(true).optional(),
    }),
  ),
  envelope(
    'whatsapp.message.status.updated',
    z.object({
      external_message_id: z.string().min(1),
      remote_jid: z.string().min(1),
      status: WaMessageStatus,
      status_rank: z.number().int().min(0),
    }),
  ),
  envelope(
    'whatsapp.session.disconnected',
    z.object({
      reason: z.enum([
        'transient',
        'restart_required',
        'logged_out',
        'connection_replaced',
        'reconnect_exhausted',
        'logout_requested',
        'wiped',
      ]),
      will_reconnect: z.boolean(),
      retry_in_ms: z.number().int().min(0).nullable(),
      reconnect_attempt: z.number().int().min(0),
    }),
  ),
  envelope(
    'whatsapp.session.authentication_failed',
    z.object({
      reason: z.enum(['credentials_rejected', 'credentials_unreadable']),
      provider_code: z.number().int().nullable(),
    }),
  ),
]);
export type GatewayEvent = z.infer<typeof GatewayEvent>;

export const BlockReason = z.enum([
  'OPT_OUT',
  'HUMAN_HANDOFF',
  'NOT_AUTHORIZED',
  'CONVERSATION_CLOSED',
  'AUTOMATION_PAUSED',
  'RATE_LIMITED',
  'AUTHORIZATION_CONSUMED',
]);
export type BlockReason = z.infer<typeof BlockReason>;
export type VerifyResponse = { decision: 'ALLOWED' } | { decision: 'BLOCKED'; reason: BlockReason };

export const VerifyAuthorizationRequest = z.object({
  organization_id: z.uuid(),
  session_id: z.string(),
  conversation_id: z.uuid(),
  recipient: z.string(),
  text_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  expires_at: z.iso.datetime(),
});
export type VerifyAuthorizationRequest = z.infer<typeof VerifyAuthorizationRequest>;

export const SendAccepted = z.object({
  authorization_id: z.uuid(),
  external_message_id: z.string(),
  remote_jid: z.string(),
  status: z.literal('SENT_TO_PROVIDER'),
});

/** GET /internal/v1/sessions/{sid}/sends/{authorization_id} (backend-contract §3.4; WhatsAppSendOutcomeResponse). */
export const SendOutcome = z.discriminatedUnion('state', [
  z.object({ authorization_id: z.uuid(), state: z.literal('unknown') }),
  z.object({ authorization_id: z.uuid(), state: z.literal('consumed') }),
  z.object({ authorization_id: z.uuid(), state: z.literal('refused'), code: z.string() }),
  z.object({ authorization_id: z.uuid(), state: z.literal('sent'), external_message_id: z.string().min(1) }),
]);
export type SendOutcome = z.infer<typeof SendOutcome>;

export const sha256Hex = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

export interface SignedFields {
  organization_id: string;
  session_id: string;
  conversation_id: string;
  recipient: string;
  text_sha256: string;
  authorization_id: string;
  expires_at: string;
}

/** HMAC-SHA256 hex da string canônica de 8 linhas (LF, sem LF final) — §3.1 do contrato. */
export function signSendAuthorization(secret: string, f: SignedFields): string {
  const canonical = [
    SIGNATURE_VERSION,
    f.organization_id,
    f.session_id,
    f.conversation_id,
    f.recipient,
    f.text_sha256,
    f.authorization_id,
    f.expires_at,
  ].join('\n');
  return createHmac('sha256', Buffer.from(secret, 'utf8')).update(canonical, 'utf8').digest('hex');
}

/** Rank monotônico do gateway: PENDING 1 < SENT 2 < FAILED 3 < DELIVERED 4 < READ 5 < PLAYED 6. */
export const STATUS_RANK: Record<z.infer<typeof WaMessageStatus>, number> = {
  PENDING: 1,
  SENT: 2,
  FAILED: 3,
  DELIVERED: 4,
  READ: 5,
  PLAYED: 6,
};
