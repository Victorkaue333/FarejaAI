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
import { SendAccepted, SendOutcome, sha256Hex, signSendAuthorization, type SignedFields } from './gateway-contract';

/** Registro de autorização de envio de uso único (Redis com TTL; tabela proposta: messaging.send_authorizations). */
export interface SendAuthorizationRecord extends SignedFields {
  /** INTERNAL = alerta ao número pessoal do dono (alerts/internal-alert.ts): não é lead, sem mensagem gravada. */
  kind: 'HUMAN' | 'AUTOMATIC' | 'INTERNAL';
  message_id: string;
  issued_by_user_id: string | null;
}
export const authKey = (id: string) => `wa:sendauth:${id}`;
export const authConsumedKey = (id: string) => `wa:sendauth:${id}:consumed`;
export const sessionStateKey = (orgId: string) => `wa:session-state:${orgId}`;

/** Valor gravado na chave de consumo quando o backend queima a autorização (verify passa a recusar). */
export const REVOKED = 'revoked';

const SEND_TIMEOUT_MS = 15_000;
const STATUS_TIMEOUT_MS = 3_000;
/** Folga depois de expires_at: verify em voo (timeout de 3 s no gateway) já terminou. */
export const AUTH_GRACE_S = 120;
/** cause.code do fetch quando a conexão nem abriu: a requisição não saiu. */
const CONNECT_FAILURES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);

/** Saída WhatsApp sem external_message_id (status PENDING também grava QUEUED, mas sempre com id externo). */
export const orphanWhere = (organizationId?: string) => ({
  ...(organizationId ? { organizationId } : {}),
  channel: 'WHATSAPP' as const,
  direction: 'OUTBOUND' as const,
  status: 'QUEUED' as const,
  externalMessageId: null,
});

const gatewayUnavailable = () =>
  new AppError(
    503,
    'GATEWAY_UNAVAILABLE',
    'Gateway WhatsApp indisponível: a mensagem não foi enviada. Tente novamente em instantes.',
  );
/** `message_id` em details: a campanha liga o item à mensagem para a reconciliação/revisão fechá-lo depois. */
const outcomeUnknown = (messageId: string) =>
  new AppError(
    502,
    'SEND_OUTCOME_UNKNOWN',
    'Não foi possível confirmar o envio. Não reenvie agora: o envio fica em verificação e a equipe será avisada.',
    [{ message_id: messageId }],
  );

/** Estados da sessão do gateway (SessionState, gateways/whatsapp/contracts/events.ts) → contrato /v1/messaging/status. */
export const CONNECTION_FOR: Record<string, MessagingConnection> = {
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

  /**
   * Consulta o resultado de uma autorização no gateway (backend-contract §3.4). Somente leitura; qualquer
   * falha, timeout ou corpo inesperado = null (o chamador mantém o resultado como desconhecido).
   */
  async sendOutcome(authorizationId: string): Promise<SendOutcome | null> {
    const c = this.config;
    if (!this.enabled) return null;
    try {
      const res = await fetch(
        new URL(`/internal/v1/sessions/${c.GATEWAY_SESSION_ID}/sends/${authorizationId}`, c.GATEWAY_URL),
        {
          headers: { authorization: `Bearer ${c.GATEWAY_INTERNAL_TOKEN}` },
          signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
          redirect: 'error',
        },
      );
      const body = SendOutcome.safeParse(await res.json().catch(() => null));
      return res.ok && body.success && body.data.authorization_id === authorizationId ? body.data : null;
    } catch {
      return null;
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
    // Id gerado antes de qualquer efeito: falha em qualquer etapa fica rastreável pelo id da mensagem.
    const messageId = randomUUID();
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
      message_id: messageId,
      issued_by_user_id: msg.authorUserId,
    };

    // B1: antes da requisição sair nada pode ter sido enviado; falha = 503 e nenhuma linha criada.
    let stage = 'session_state';
    let message: Message;
    try {
      // Sessão conhecida e não aberta: não emitir autorização (§2, item 5).
      const state = await this.redis.get(sessionStateKey(msg.organizationId));
      if (state && state !== 'open') throw new AppError(409, 'CHANNEL_NOT_CONNECTED', `Sessão WhatsApp em ${state}.`);
      stage = 'authorization_store';
      await this.redis.set(authKey(fields.authorization_id), JSON.stringify(record), 'EX', c.GATEWAY_AUTH_TTL_S + 60);
      stage = 'message_create';
      message = await this.db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM messaging.conversations WHERE id = ${msg.conversationId}::uuid FOR UPDATE`;
        // Um envio por vez por conversa: nada novo enquanto houver envio sem confirmação (em voo, aguardando a
        // reconciliação ou OUTCOME_UNKNOWN sem revisão humana). Sem duas autorizações vivas, sem duplicata.
        const pending = await tx.message.count({
          where: {
            organizationId: msg.organizationId,
            conversationId: msg.conversationId,
            OR: [orphanWhere(), { status: 'OUTCOME_UNKNOWN' }],
          },
        });
        if (pending > 0) {
          throw new AppError(
            409,
            'SEND_OUTCOME_PENDING',
            'Há um envio anterior desta conversa sem confirmação. Não reenvie: aguarde a verificação ou a revisão do envio.',
          );
        }
        const created = await tx.message.create({
          data: {
            id: messageId,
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
        await this.audit.record(tx, {
          organizationId: msg.organizationId,
          actorUserId: msg.authorUserId,
          action: 'messaging.send_authorization.issued',
          targetType: 'message',
          targetId: messageId,
          payload: { authorization_id: fields.authorization_id, kind: msg.kind, expires_at: fields.expires_at },
        });
        return created;
      });
    } catch (err) {
      // Autorização que ninguém recebeu não deve ficar utilizável.
      if (stage === 'message_create') await this.redis.del(authKey(fields.authorization_id)).catch(() => undefined);
      if (err instanceof AppError) throw err;
      logger.event('warn', 'whatsapp_send_not_sent', { messageId, stage, error: (err as Error).name });
      throw new AppError(
        503,
        'SEND_UNAVAILABLE',
        'Envio indisponível no momento: a mensagem não foi enviada. Tente novamente em instantes.',
      );
    }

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
      const code = (err as { cause?: { code?: unknown } }).cause?.code;
      // B2: conexão nem abriu = a requisição não saiu. Timeout ou conexão caída depois = resultado desconhecido.
      if (typeof code === 'string' && CONNECT_FAILURES.has(code)) {
        await this.notSent(message, 'gateway_connect', fields.authorization_id, code);
        throw gatewayUnavailable();
      }
      return this.unresolved(message, fields.authorization_id, `gateway_${(err as Error).name}`);
    }

    const json: unknown = await res.json().catch(() => undefined);
    const accepted = res.status === 202 ? SendAccepted.safeParse(json) : null;
    if (accepted?.success) {
      const now = new Date();
      try {
        const [sent] = await this.db.$transaction([
          this.db.message.update({
            where: { id: message.id },
            data: { externalMessageId: accepted.data.external_message_id, status: 'SENT', sentAt: now },
          }),
          this.db.conversation.update({ where: { id: msg.conversationId }, data: { lastOutboundAt: now } }),
        ]);
        return sent;
      } catch (err) {
        // Enviado e não registrado: nunca 500 genérico (o vendedor reenviaria); a reconciliação leva à revisão.
        logger.event('error', 'whatsapp_send_unrecorded', {
          messageId: message.id,
          externalMessageId: accepted.data.external_message_id,
          error: (err as Error).name,
        });
        throw outcomeUnknown(message.id);
      }
    }
    const code = (json as { code?: string } | undefined)?.code ?? `HTTP_${res.status}`;
    // Só 4xx e 503 são recusas antes do provedor (backend-contract §3.2). Todo o resto (202 ilegível,
    // 502 SEND_FAILED: o provedor pode falhar depois de entregar ao WhatsApp, outros 2xx/5xx) é desconhecido.
    if (!((res.status >= 400 && res.status < 500) || res.status === 503)) {
      return this.unresolved(message, fields.authorization_id, `gateway_http_${res.status}`);
    }
    await this.notSent(message, 'gateway_refused', fields.authorization_id, code);
    if (res.status === 403) throw new AppError(409, 'SEND_BLOCKED', `Envio bloqueado na reconfirmação (${code}).`);
    if (code === 'SESSION_NOT_CONNECTED')
      throw new AppError(409, 'CHANNEL_NOT_CONNECTED', 'Sessão WhatsApp não conectada.');
    throw new AppError(502, 'GATEWAY_SEND_FAILED', `Gateway recusou o envio (${code}).`);
  }

  /**
   * Resultado desconhecido: tenta queimar a autorização na mesma chave de uso único do verify. Se vencer,
   * o gateway nunca recebe ALLOWED, logo nada foi enviado. Se perder (o verify já consumiu) ou o Redis
   * estiver fora, a mensagem fica QUEUED e a reconciliação decide depois da expiração, sem reenviar.
   */
  private async unresolved(message: Message, authorizationId: string, stage: string): Promise<never> {
    const revoked = await this.redis
      .set(authConsumedKey(authorizationId), REVOKED, 'EX', 3600, 'NX')
      .then((r) => r === 'OK')
      .catch(() => false);
    if (revoked) {
      await this.notSent(message, stage, authorizationId, 'AUTHORIZATION_REVOKED');
      throw gatewayUnavailable();
    }
    logger.event('warn', 'whatsapp_send_outcome_unknown', { messageId: message.id, stage, authorizationId });
    throw outcomeUnknown(message.id);
  }

  /**
   * Certamente não enviado: queima a autorização (best-effort; a próxima tentativa não deixa duas vivas),
   * FAILED + auditoria. Banco fora: fica QUEUED e a reconciliação encerra depois.
   */
  private async notSent(message: Message, stage: string, authorizationId: string, code: string) {
    logger.event('warn', 'whatsapp_send_not_sent', { messageId: message.id, stage, code });
    await this.redis.set(authConsumedKey(authorizationId), REVOKED, 'EX', 3600, 'NX').catch(() => undefined);
    await this.db
      .$transaction(async (tx) => {
        await tx.message.updateMany({ where: { id: message.id, status: 'QUEUED' }, data: { status: 'FAILED' } });
        await this.audit.record(tx, {
          organizationId: message.organizationId,
          actorUserId: null,
          action: 'messaging.send.not_sent',
          targetType: 'message',
          targetId: message.id,
          payload: { stage, code, authorization_id: authorizationId },
        });
      })
      .catch((err: Error) =>
        logger.event('error', 'whatsapp_send_state_unrecorded', { messageId: message.id, stage, error: err.name }),
      );
  }
}
