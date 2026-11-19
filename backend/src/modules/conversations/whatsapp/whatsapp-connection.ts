import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { z } from 'zod';

import { AppError, notFound } from '../../../common/errors';
import { logger } from '../../../common/logger';
import { APP_CONFIG, type AppConfig } from '../../../config/env';
import { PRISMA, REDIS, type Db } from '../../../infra/infra.module';
import { AuditService } from '../../audit/audit.module';
import type { Actor } from '../../auth/auth.decorators';
import { CONNECTION_FOR, type MessagingConnection } from './whatsapp-gateway.channel';

const TIMEOUT_MS = 5_000;

/** Corpo de POST /v1/messaging/whatsapp/pairing. Telefone em E.164 com "+"; o gateway recebe só os dígitos. */
export const PairingBody = z.discriminatedUnion('method', [
  z.strictObject({ method: z.literal('qr') }),
  z.strictObject({ method: z.literal('code'), phone_e164: z.string().regex(/^\+[1-9]\d{7,14}$/) }),
]);
export type PairingBody = z.infer<typeof PairingBody>;

/** Lista branca do snapshot do gateway (backend/gateways/whatsapp/src/session-manager.ts snapshot()). */
const Snapshot = z.object({
  mode: z.enum(['simulated', 'baileys']),
  state: z.string(),
  qr: z.string().max(4096).nullable(),
  pairing_code: z.string().max(32).nullable(),
  pairing_expires_at: z.iso.datetime().nullable().optional(),
});

export interface PairingView {
  gateway_mode: 'simulated' | 'baileys';
  connection: MessagingConnection;
  method: 'qr' | 'code' | null;
  /** Credencial temporária: nunca logada, persistida nem cacheada (Cache-Control: no-store). */
  qr: string | null;
  pairing_code: string | null;
  expires_at: string | null;
  checked_at: string;
}

const realDisabled = (detail: string) => new AppError(409, 'REAL_SESSION_DISABLED', detail);
const gatewayDown = () =>
  new AppError(503, 'GATEWAY_UNAVAILABLE', 'Gateway WhatsApp indisponível. Tente de novo em instantes.');

/**
 * Conexão da sessão WhatsApp pelo dono/admin (FR-INT-003): proxy para a API interna do gateway
 * (backend/gateways/whatsapp/docs/backend-contract.md §4). Só a organização dona da sessão
 * (GATEWAY_ORGANIZATION_ID); outra organização recebe 404. QR e código saem só em pairing(), que
 * nunca é idempotente nem auditado com o valor. Conectar não envia mensagem nem muda MESSAGING_PROVIDER.
 */
@Injectable()
export class WhatsAppConnectionService {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly audit: AuditService,
  ) {}

  private guard(actor: Actor) {
    const c = this.config;
    if (c.MESSAGING_PROVIDER !== 'whatsapp_gateway') {
      throw realDisabled(
        'Envio real desligado no servidor (MESSAGING_PROVIDER=simulated): não há sessão WhatsApp para conectar.',
      );
    }
    if (actor.organizationId !== c.GATEWAY_ORGANIZATION_ID) throw notFound('Sessão WhatsApp');
  }

  /** Chamada interna ao gateway; corpo e resposta nunca vão para o log. */
  private async call(method: 'GET' | 'POST', path: string, body?: unknown) {
    const c = this.config;
    let res: Response;
    try {
      res = await fetch(new URL(`/internal/v1/sessions/${c.GATEWAY_SESSION_ID}/${path}`, c.GATEWAY_URL), {
        method,
        headers: {
          authorization: `Bearer ${c.GATEWAY_INTERNAL_TOKEN}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
      });
    } catch (err) {
      logger.event('warn', 'whatsapp_gateway_unreachable', { path, err_name: (err as Error).name });
      throw gatewayDown();
    }
    const json = (await res.json().catch(() => null)) as unknown;
    if (res.ok) return json;
    const code = (json as { code?: unknown } | null)?.code;
    if (res.status === 409 && code === 'PAIRING_NOT_ALLOWED') {
      throw realDisabled(
        'O gateway está em modo simulado (MESSAGING_MODE=simulated). Habilite a sessão real no servidor para conectar.',
      );
    }
    if (res.status === 409 && code === 'SESSION_BUSY') {
      throw new AppError(
        409,
        'SESSION_BUSY',
        'A sessão já está conectada ou reconectando. Desconecte antes de parear de novo.',
      );
    }
    logger.event('warn', 'whatsapp_gateway_error', {
      path,
      status: res.status,
      code: typeof code === 'string' ? code : null,
    });
    throw gatewayDown();
  }

  private async snapshot() {
    const parsed = Snapshot.safeParse(await this.call('GET', 'status'));
    if (!parsed.success) throw gatewayDown();
    return parsed.data;
  }

  /** QR/código atuais. Só owner/admin (controller). */
  async pairing(actor: Actor): Promise<PairingView> {
    this.guard(actor);
    const s = await this.snapshot();
    const qr = s.state === 'qr_pending' ? s.qr : null;
    const code = s.state === 'pairing_code_pending' ? s.pairing_code : null;
    if (qr || code) await this.auditView(actor, qr ? 'qr' : 'code');
    return {
      gateway_mode: s.mode,
      connection: CONNECTION_FOR[s.state] ?? 'unreachable',
      method: qr ? 'qr' : code ? 'code' : null,
      qr,
      pairing_code: code,
      expires_at: qr || code ? (s.pairing_expires_at ?? null) : null,
      checked_at: new Date().toISOString(),
    };
  }

  /**
   * Quem viu um QR/código fica na trilha (FR-ACCESS-003), sem o valor. A tela consulta a cada 2 s, então
   * no máximo um registro por usuário e método a cada 5 min. Redis fora → audita mesmo assim.
   */
  private async auditView(actor: Actor, method: 'qr' | 'code') {
    const first = await this.redis
      .set(`wa:pairing-viewed:${actor.organizationId}:${actor.userId}:${method}`, '1', 'EX', 300, 'NX')
      .catch(() => 'OK');
    if (first !== 'OK') return;
    await this.db.$transaction((tx) =>
      this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'whatsapp.pairing_viewed',
        targetType: 'whatsapp_session',
        targetId: this.config.GATEWAY_SESSION_ID ?? null,
        payload: { method },
      }),
    );
  }

  /** Inicia (ou renova) o pareamento. A resposta não traz QR nem código: é guardada pela idempotência. */
  async startPairing(actor: Actor, body: PairingBody) {
    this.guard(actor);
    await this.call(
      'POST',
      'pairing',
      body.method === 'qr' ? { method: 'qr' } : { method: 'code', phone: body.phone_e164.slice(1) },
    );
    await this.db.$transaction((tx) =>
      this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'whatsapp.pairing_started',
        targetType: 'whatsapp_session',
        targetId: this.config.GATEWAY_SESSION_ID ?? null,
        payload: { method: body.method }, // sem telefone
      }),
    );
    return { status: 'PAIRING_STARTED' as const, method: body.method };
  }

  /** Desvincula o aparelho e apaga as credenciais no gateway. */
  async logout(actor: Actor) {
    this.guard(actor);
    // No simulado não há aparelho: deslogar só derrubaria a sessão simulada usada pelos fluxos de teste.
    if ((await this.snapshot()).mode !== 'baileys') {
      throw realDisabled(
        'O gateway está em modo simulado (MESSAGING_MODE=simulated): não há aparelho para desconectar.',
      );
    }
    const s = Snapshot.safeParse(
      await this.call('POST', 'logout', { confirm_session_id: this.config.GATEWAY_SESSION_ID }),
    );
    await this.db.$transaction((tx) =>
      this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'whatsapp.logged_out',
        targetType: 'whatsapp_session',
        targetId: this.config.GATEWAY_SESSION_ID ?? null,
      }),
    );
    return {
      status: 'LOGGED_OUT' as const,
      connection: s.success ? (CONNECTION_FOR[s.data.state] ?? 'unreachable') : ('logged_out' as const),
    };
  }
}
