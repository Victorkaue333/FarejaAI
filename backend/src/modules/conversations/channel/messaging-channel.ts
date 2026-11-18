import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { Channel, Message } from '@fareja/database';

import { PRISMA, type Db } from '../../../infra/infra.module';

export interface OutboundMessage {
  organizationId: string;
  conversationId: string;
  leadId: string;
  channel: Channel;
  contactAddress: string | null;
  text: string;
  authorKind: 'HUMAN' | 'AGENT';
  authorUserId: string | null;
  /** Tipo de envio para a política (automático exige AI_ACTIVE e permissão). */
  kind: 'HUMAN' | 'AUTOMATIC';
}

/**
 * Porta de envio (FR-INT-001). Só é chamada DEPOIS de ContactPolicyService/motor de decisão;
 * o adaptador grava a mensagem de saída e devolve-a. Nenhum adaptador decide política comercial.
 */
export interface MessagingChannel {
  readonly channel: Channel;
  send(msg: OutboundMessage): Promise<Message>;
}

export const MESSAGING_CHANNELS = Symbol('MESSAGING_CHANNELS');

/** Canal simulado: registra mensagem + evento de entrega marcados como simulados; nenhum transporte real. */
@Injectable()
export class SimulatedChannel implements MessagingChannel {
  readonly channel = 'SIMULATED' as const;

  constructor(@Inject(PRISMA) private readonly db: Db) {}

  send(msg: OutboundMessage) {
    return this.db.$transaction(async (tx) => {
      const now = new Date();
      const message = await tx.message.create({
        data: {
          organizationId: msg.organizationId,
          conversationId: msg.conversationId,
          channel: 'SIMULATED',
          direction: 'OUTBOUND',
          authorKind: msg.authorKind,
          authorUserId: msg.authorUserId,
          body: msg.text,
          externalMessageId: `sim-out-${randomUUID()}`,
          status: 'SENT',
          isSimulated: true,
          sentAt: now,
        },
      });
      await tx.deliveryEvent.create({
        data: {
          organizationId: msg.organizationId,
          messageId: message.id,
          provider: 'simulated',
          externalEventId: randomUUID(),
          status: 'SENT',
          payload: { simulated: true },
          occurredAt: now,
        },
      });
      await tx.conversation.update({ where: { id: msg.conversationId }, data: { lastOutboundAt: now } });
      return message;
    });
  }
}
