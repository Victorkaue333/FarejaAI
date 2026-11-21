import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';

import { logger } from '../../common/logger';
import { APP_CONFIG, type AppConfig } from '../../config/env';
import { REDIS, type Db, type Tx } from '../../infra/infra.module';
import {
  SendAccepted,
  sha256Hex,
  signSendAuthorization,
  type SignedFields,
} from '../conversations/whatsapp/gateway-contract';
import {
  authConsumedKey,
  authKey,
  REVOKED,
  type SendAuthorizationRecord,
  WhatsAppGatewayChannel,
} from '../conversations/whatsapp/whatsapp-gateway.channel';

const SEND_TIMEOUT_MS = 15_000;
const CONNECT_FAILURES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);

export type InternalSendResult =
  { status: 'SENT'; externalMessageId: string } | { status: 'FAILED' | 'OUTCOME_UNKNOWN'; code: string };

/**
 * Reconfirmação (verify do gateway) de um alerta interno: a autorização só vale para a tentativa em SENDING e
 * para o número pessoal configurado AGORA (trocar o número no meio do envio bloqueia). Sem política comercial:
 * o destino não é lead.
 */
export async function internalAlertAllowed(
  db: Db | Tx,
  rec: Pick<SendAuthorizationRecord, 'organization_id' | 'conversation_id' | 'recipient'>,
) {
  const [delivery, settings] = await Promise.all([
    db.alertDelivery.findFirst({
      where: { id: rec.conversation_id, organizationId: rec.organization_id, status: 'SENDING' },
      select: { id: true },
    }),
    db.alertSettings.findUnique({ where: { organizationId: rec.organization_id }, select: { phoneE164: true } }),
  ]);
  return Boolean(delivery && settings?.phoneE164 === `+${rec.recipient}`);
}

/**
 * Envio do alerta pelo mesmo caminho seguro do gateway (autorização assinada de uso único, tipo INTERNAL,
 * reconfirmada no verify). Não cria mensagem nem conversa de lead; o id da tentativa vai no campo
 * conversation_id assinado. Nunca reenvia: resultado desconhecido fica desconhecido.
 */
@Injectable()
export class InternalAlertSender {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly whatsapp: WhatsAppGatewayChannel,
  ) {}

  async connected(organizationId: string) {
    if (!this.whatsapp.enabled || organizationId !== this.config.GATEWAY_ORGANIZATION_ID) return false;
    return (await this.whatsapp.status(organizationId)).connection === 'connected';
  }

  async send(organizationId: string, deliveryId: string, phoneE164: string, text: string): Promise<InternalSendResult> {
    const c = this.config;
    const fields: SignedFields = {
      organization_id: organizationId,
      session_id: c.GATEWAY_SESSION_ID!,
      conversation_id: deliveryId,
      recipient: phoneE164.replace(/^\+/, ''),
      text_sha256: sha256Hex(text),
      authorization_id: randomUUID(),
      expires_at: new Date(Date.now() + c.GATEWAY_AUTH_TTL_S * 1000).toISOString(),
    };
    const record: SendAuthorizationRecord = {
      ...fields,
      kind: 'INTERNAL',
      message_id: deliveryId,
      issued_by_user_id: null,
    };
    try {
      await this.redis.set(authKey(fields.authorization_id), JSON.stringify(record), 'EX', c.GATEWAY_AUTH_TTL_S + 60);
    } catch {
      return { status: 'FAILED', code: 'AUTHORIZATION_STORE' };
    }
    let res: Response;
    try {
      res = await fetch(new URL(`/internal/v1/sessions/${fields.session_id}/messages`, c.GATEWAY_URL).toString(), {
        method: 'POST',
        headers: {
          authorization: `Bearer ${c.GATEWAY_INTERNAL_TOKEN}`,
          'content-type': 'application/json',
          'x-correlation-id': deliveryId,
        },
        body: JSON.stringify({
          organization_id: fields.organization_id,
          conversation_id: fields.conversation_id,
          recipient: fields.recipient,
          text,
          correlation_id: deliveryId,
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
      const code = (err as { cause?: { code?: unknown } }).cause?.code;
      if (typeof code === 'string' && CONNECT_FAILURES.has(code)) return this.refused(fields.authorization_id, code);
      return this.unresolved(fields.authorization_id, `gateway_${(err as Error).name}`);
    }
    const json: unknown = await res.json().catch(() => undefined);
    const accepted = res.status === 202 ? SendAccepted.safeParse(json) : null;
    if (accepted?.success) return { status: 'SENT', externalMessageId: accepted.data.external_message_id };
    const code = (json as { code?: string } | undefined)?.code ?? `HTTP_${res.status}`;
    if ((res.status >= 400 && res.status < 500) || res.status === 503)
      return this.refused(fields.authorization_id, code);
    return this.unresolved(fields.authorization_id, code);
  }

  private async refused(authorizationId: string, code: string): Promise<InternalSendResult> {
    await this.redis.set(authConsumedKey(authorizationId), REVOKED, 'EX', 3600, 'NX').catch(() => undefined);
    return { status: 'FAILED', code };
  }

  /** Queima a autorização: se vencer o verify, nada saiu; se perder, o alerta pode ter saído (desconhecido). */
  private async unresolved(authorizationId: string, code: string): Promise<InternalSendResult> {
    const revoked = await this.redis
      .set(authConsumedKey(authorizationId), REVOKED, 'EX', 3600, 'NX')
      .then((r) => r === 'OK')
      .catch(() => false);
    if (!revoked) logger.event('warn', 'owner_alert_outcome_unknown', { authorizationId, code });
    return { status: revoked ? 'FAILED' : 'OUTCOME_UNKNOWN', code };
  }
}
