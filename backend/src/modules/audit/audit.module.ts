import { randomUUID } from 'node:crypto';

import { Global, Injectable, Module } from '@nestjs/common';
import type { Prisma } from '@fareja/database';

import { currentRequestId } from '../../common/logger';
import type { Tx } from '../../infra/infra.module';

export interface AuditEntry {
  organizationId: string | null;
  /** Nulo quando o ator é o sistema. */
  actorUserId: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  /** Antes/depois sem segredos nem PII (ids e enums). */
  payload?: Prisma.InputJsonValue;
}

/** Trilha de auditoria (FR-ACCESS-003). Sempre dentro da transação da mudança. */
@Injectable()
export class AuditService {
  record(tx: Tx, e: AuditEntry) {
    return tx.auditLog.create({
      data: {
        organizationId: e.organizationId,
        actorUserId: e.actorUserId,
        action: e.action,
        targetType: e.targetType,
        targetId: e.targetId ?? null,
        requestId: currentRequestId() ?? null,
        payload: e.payload ?? {},
      },
    });
  }
}

export interface DomainEventInput {
  organizationId: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload?: Prisma.InputJsonValue;
  /** Padrão: único por emissão. Passe uma chave natural para deduplicar o evento. */
  idempotencyKey?: string;
}

/** Outbox (FR-EVT-001): evento gravado na mesma transação; o worker publica e marca published_at. */
@Injectable()
export class OutboxService {
  emit(tx: Tx, e: DomainEventInput) {
    return tx.domainEvent.create({
      data: {
        organizationId: e.organizationId,
        eventType: e.eventType,
        aggregateType: e.aggregateType,
        aggregateId: e.aggregateId,
        payload: e.payload ?? {},
        idempotencyKey: e.idempotencyKey ?? `${e.eventType}:${e.aggregateId}:${randomUUID()}`,
      },
    });
  }
}

@Global()
@Module({ providers: [AuditService, OutboxService], exports: [AuditService, OutboxService] })
export class AuditModule {}
