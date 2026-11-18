import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { Message } from '@fareja/database';
import type Redis from 'ioredis';

import { AppError } from '../../../common/errors';
import { currentRequestId, logger } from '../../../common/logger';
import { APP_CONFIG, type AppConfig } from '../../../config/env';
import { PRISMA, REDIS, type Db } from '../../../infra/infra.module';
import { AuditService } from '../../audit/audit.module';
import type { MessagingChannel, OutboundMessage } from '../channel/messaging-channel';
import { SendAccepted, sha256Hex, signSendAuthorization, type SignedFields } from './gateway-contract';

/** Registro de autorização de envio de uso único (Redis com TTL; tabela proposta: messaging.send_authorizations). */
export interface SendAuthorizationRecord extends SignedFields {
  kind: 'HUMAN' | 'AUTOMATIC';
  message_id: string;
  issued_by_user_id: string | null;
}
export const authKey = (id: string) => `wa:sendauth:${id}`;
export const authConsumedKey = (id: string) => `wa:sendauth:${id}:consumed`;
export const sessionStateKey = (orgId: string) => `wa:session-state:${orgId}`;

const SEND_TIMEOUT_MS = 15_000;
const STATUS_TIMEOUT_MS = 3_000;

/** Estados da sessão do gateway (SessionState, gateways/whatsapp/contracts/events.ts) → contrato /v1/messaging/status. */
const CONNECTION_FOR: Record<string, MessagingConnection> = {
  open: 'connected',
  connecting: 'connecting',
  reconnecting: 'connecting',
  qr_pending: 'pairing',
  pairing_code_pending: 'pairing',
  idle: 'disconnected',
  replaced: 'disconnected',
  failed: 'disconnected',
  stopped: 'disconnected',
  logged_out: 'logged_out',
  auth_failed: 'auth_failed',
};
export type MessagingConnection =
  | 'not_applicable'
  | 'connected'
  | 'connecting'
  | 'pairing'
  | 'disconnected'
  | 'logged_out'
  | 'auth_failed'
  | 'unreachable';
export interface MessagingStatus {
  provider: 'simulated' | 'whatsapp_gateway';
  gateway_mode: 'simulated' | 'baileys' | null;
  real_sending_enabled: boolean;
  connection: MessagingConnection;
  session_id: string | null;
  checked_at: string;
}

/**
 * Adaptador do gateway WhatsApp (ADR-07; backend/gateways/whatsapp/docs/backend-contract.md §3).
 * Chamado só depois da política; emite autorização assinada (TTL ≤ 300 s), o gateway reconfirma no
 * callback /internal/v1/messaging/authorizations/{id}/verify antes de enviar. Sem retentativa: a
 * autorização é de uso único; nova tentativa = nova autorização.
 */
@Injectable()
export class WhatsAppGatewayChannel implements MessagingChannel {
  readonly channel = 'WHATSAPP' as const;

  constructor(
    @Inject(PRISMA) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly audit: AuditService,
  ) {}

  get enabled() {
    return this.config.MESSAGING_PROVIDER === 'whatsapp_gateway';
  }

  /**
   * Estado observado (GET /v1/messaging/status). Só campos da lista branca: qr e pairing_code do snapshot
   * do gateway nunca saem daqui. Falha, timeout, redirecionamento ou corpo inesperado = `unreachable`.
   */
  async status(organizationId: string): Promise<MessagingStatus> {
    const c = this.config;
    const base: MessagingStatus = {
      provider: c.MESSAGING_PROVIDER,
      gateway_mode: null,
      real_sending_enabled: false,
      connection: 'not_applicable',
      session_id: null,
      checked_at: new Date().toISOString(),
    };
    // Simulado ou sessão de outra organização: essa organização usa o canal simulado (como em open());
    // nada a observar e a sessão alheia não é exposta.
    if (!this.enabled || organizationId !== c.GATEWAY_ORGANIZATION_ID) return { ...base, provider: 'simulated' };
    base.session_id = c.GATEWAY_SESSION_ID ?? null;
    try {
      const res = await fetch(new URL(`/internal/v1/sessions/${c.GATEWAY_SESSION_ID}/status`, c.GATEWAY_URL), {
        headers: { authorization: `Bearer ${c.GATEWAY_INTERNAL_TOKEN}` },
        signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
        redirect: 'error',
      });
      const body = (await res.json().catch(() => null)) as { mode?: unknown; state?: unknown } | null;
      const connection = typeof body?.state === 'string' ? CONNECTION_FOR[body.state] : undefined;
      const mode = body?.mode === 'simulated' || body?.mode === 'baileys' ? body.mode : null;
      if (!res.ok || !connection || !mode) return { ...base, connection: 'unreachable' };
      return { ...base, gateway_mode: mode, real_sending_enabled: mode === 'baileys', connection };
    } catch {
      return { ...base, connection: 'unreachable' };
    }
  }

  async send(msg: OutboundMessage): Promise<Message> {
    const c = this.config;
    if (!this.enabled || msg.organizationId !== c.GATEWAY_ORGANIZATION_ID) {
      throw new AppError(409, 'CHANNEL_UNAVAILABLE', 'Canal WhatsApp não configurado para esta organização.');
    }
    const recipient = (msg.contactAddress ?? '').replace(/^\+/, '');
    if (!/^[1-9]\d{7,14}$/.test(recipient)) {
      throw new AppError(422, 'CONTACT_ADDRESS_INVALID', 'Contato sem telefone E.164 válido.');
    }
    // Sessão conhecida e não aberta: não emitir autorização (§2, item 5).
    const state = await this.redis.get(sessionStateKey(msg.organizationId));
    if (state && state !== 'open') throw new AppError(409, 'CHANNEL_NOT_CONNECTED', `Sessão WhatsApp em ${state}.`);

    const message = await this.db.message.create({
      data: {
        organizationId: msg.organizationId,
        conversationId: msg.conversationId,
        channel: 'WHATSAPP',
        direction: 'OUTBOUND',
        authorKind: msg.authorKind,
        authorUserId: msg.authorUserId,
        body: msg.text,
        status: 'QUEUED',
      },
    });

    const fields: SignedFields = {
      organization_id: msg.organizationId,
      session_id: c.GATEWAY_SESSION_ID!,
      conversation_id: msg.conversationId,
      recipient,
      text_sha256: sha256Hex(msg.text),
      authorization_id: randomUUID(),
      expires_at: new Date(Date.now() + c.GATEWAY_AUTH_TTL_S * 1000).toISOString(),
    };
    const record: SendAuthorizationRecord = {
      ...fields,
      kind: msg.kind,
      message_id: message.id,
      issued_by_user_id: msg.authorUserId,
    };
    await this.redis.set(authKey(fields.authorization_id), JSON.stringify(record), 'EX', c.GATEWAY_AUTH_TTL_S + 60);
    await this.db.$transaction((tx) =>
      this.audit.record(tx, {
        organizationId: msg.organizationId,
        actorUserId: msg.authorUserId,
        action: 'messaging.send_authorization.issued',
        targetType: 'message',
        targetId: message.id,
        payload: { authorization_id: fields.authorization_id, kind: msg.kind, expires_at: fields.expires_at },
      }),
    );

    let res: Response;
    try {
      res = await fetch(new URL(`/internal/v1/sessions/${fields.session_id}/messages`, c.GATEWAY_URL).toString(), {
        method: 'POST',
        headers: {
          authorization: `Bearer ${c.GATEWAY_INTERNAL_TOKEN}`,
          'content-type': 'application/json',
          'x-correlation-id': currentRequestId() ?? message.id,
        },
        body: JSON.stringify({
          organization_id: fields.organization_id,
          conversation_id: fields.conversation_id,
          recipient,
          text: msg.text,
          correlation_id: message.id,
          authorization: {
            authorization_id: fields.authorization_id,
            expires_at: fields.expires_at,
            signature: signSendAuthorization(c.GATEWAY_SEND_SIGNING_SECRET!, fields),
          },
        }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        redirect: 'error',
      });
    } catch (err) {
      // Timeout: o envio pode ter ocorrido. Mensagem fica QUEUED (sem external_message_id) — reconciliação PENDENTE.
      logger.event('warn', 'whatsapp_gateway_unreachable', { messageId: message.id, error: (err as Error).name });
      throw new AppError(502, 'GATEWAY_UNAVAILABLE', 'Gateway WhatsApp indisponível.');
    }

    const json: unknown = await res.json().catch(() => undefined);
    const accepted = res.status === 202 ? SendAccepted.safeParse(json) : null;
    if (!accepted?.success) {
      const code = (json as { code?: string } | undefined)?.code ?? `HTTP_${res.status}`;
      await this.db.message.update({ where: { id: message.id }, data: { status: 'FAILED' } });
      logger.event('warn', 'whatsapp_send_refused', { messageId: message.id, status: res.status, code });
      if (res.status === 403) throw new AppError(409, 'SEND_BLOCKED', `Envio bloqueado na reconfirmação (${code}).`);
      if (code === 'SESSION_NOT_CONNECTED')
        throw new AppError(409, 'CHANNEL_NOT_CONNECTED', 'Sessão WhatsApp não conectada.');
      throw new AppError(502, 'GATEWAY_SEND_FAILED', `Gateway recusou o envio (${code}).`);
    }
    const now = new Date();
    const [sent] = await this.db.$transaction([
      this.db.message.update({
        where: { id: message.id },
        data: { externalMessageId: accepted.data.external_message_id, status: 'SENT', sentAt: now },
      }),
      this.db.conversation.update({ where: { id: msg.conversationId }, data: { lastOutboundAt: now } }),
    ]);
    return sent;
  }
}
