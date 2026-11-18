// Comando de envio backend → gateway e resposta do callback de verificação gateway → backend.
import { z } from 'zod';

export const SIGNATURE_VERSION = 'fareja-wa-send-v1' as const;

export const SendAuthorization = z.object({
  authorization_id: z.uuid(),
  // Copiado byte a byte para a string canônica; o gateway não reformata.
  expires_at: z.iso.datetime(),
  signature: z.string().regex(/^[0-9a-f]{64}$/),
});

export const SendTextCommand = z.object({
  organization_id: z.uuid(),
  conversation_id: z.uuid(),
  // E.164 sem "+": só conversa individual. Grupos e listas de transmissão não são aceitos.
  recipient: z.string().regex(/^[1-9]\d{7,14}$/),
  text: z.string().min(1).max(4096),
  correlation_id: z.string().min(1).max(128).optional(),
  authorization: SendAuthorization,
});
export type SendTextCommand = z.infer<typeof SendTextCommand>;

export const SendAccepted = z.object({
  authorization_id: z.uuid(),
  external_message_id: z.string(),
  remote_jid: z.string(),
  status: z.literal('SENT_TO_PROVIDER'),
});

// Resposta de GET /internal/v1/sessions/{session_id}/sends/{authorization_id} (consulta para reconciliação).
export const SendOutcomeResponse = z.discriminatedUnion('state', [
  z.object({ authorization_id: z.uuid(), state: z.literal('unknown') }),
  // Passou do uso único sem resultado registrado: ambíguo (em andamento ou falha do provedor).
  z.object({ authorization_id: z.uuid(), state: z.literal('consumed') }),
  z.object({ authorization_id: z.uuid(), state: z.literal('refused'), code: z.string() }),
  z.object({ authorization_id: z.uuid(), state: z.literal('sent'), external_message_id: z.string() }),
]);
export type SendOutcomeResponse = z.infer<typeof SendOutcomeResponse>;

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

// Corpo de POST {BACKEND_INTERNAL_URL}/internal/v1/messaging/authorizations/{authorization_id}/verify
export const VerifyAuthorizationRequest = z.object({
  organization_id: z.uuid(),
  session_id: z.string(),
  conversation_id: z.uuid(),
  recipient: z.string(),
  text_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  expires_at: z.iso.datetime(),
});
export type VerifyAuthorizationRequest = z.infer<typeof VerifyAuthorizationRequest>;

export const VerifyAuthorizationResponse = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('ALLOWED') }),
  z.object({ decision: z.literal('BLOCKED'), reason: BlockReason }),
]);
export type VerifyAuthorizationResponse = z.infer<typeof VerifyAuthorizationResponse>;
