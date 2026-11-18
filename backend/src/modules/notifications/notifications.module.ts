import { Controller, Get, Global, Inject, Injectable, Module, Query } from '@nestjs/common';
import type { MembershipRole, NotificationType, Prisma } from '@fareja/database';
import { z } from 'zod';

import { CursorQuery, zp } from '../../common/http';
import { PRISMA, type Db, type Tx } from '../../infra/infra.module';
import { type Actor, CurrentActor } from '../auth/auth.decorators';

export interface NotifyInput {
  organizationId: string;
  type: NotificationType;
  resourceType?: string;
  resourceId?: string;
  /** Sem PII: ids, enums, motivos. */
  payload?: Prisma.InputJsonValue;
  /** Destinatários explícitos; senão, membros com os papéis indicados. */
  userIds?: string[];
  roles?: MembershipRole[];
}

/** Alertas in-app (FR-NOTIF-001). Gravados na transação do fato que os gera. */
@Injectable()
export class NotificationsService {
  async notify(tx: Tx, n: NotifyInput) {
    const userIds =
      n.userIds && n.userIds.length > 0
        ? n.userIds
        : (
            await tx.membership.findMany({
              where: { organizationId: n.organizationId, role: { in: n.roles ?? ['owner', 'admin', 'sales'] } },
              select: { userId: true },
            })
          ).map((m) => m.userId);
    if (userIds.length === 0) return 0;
    const { count } = await tx.notification.createMany({
      data: [...new Set(userIds)].map((userId) => ({
        organizationId: n.organizationId,
        userId,
        type: n.type,
        resourceType: n.resourceType ?? null,
        resourceId: n.resourceId ?? null,
        payload: n.payload ?? {},
      })),
    });
    return count;
  }
}

const ListQuery = CursorQuery.extend({ unread: z.enum(['true', 'false']).optional() });

@Controller('notifications')
export class NotificationsController {
  constructor(@Inject(PRISMA) private readonly db: Db) {}

  @Get()
  async list(@CurrentActor() actor: Actor, @Query(zp(ListQuery)) q: z.infer<typeof ListQuery>) {
    const rows = await this.db.notification.findMany({
      where: {
        organizationId: actor.organizationId,
        userId: actor.userId,
        ...(q.unread === 'true' ? { readAt: null } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      take: q.limit + 1,
    });
    const items = rows.slice(0, q.limit).map((n) => ({
      id: n.id,
      type: n.type,
      resource_type: n.resourceType,
      resource_id: n.resourceId,
      payload: n.payload,
      read_at: n.readAt?.toISOString() ?? null,
      created_at: n.createdAt.toISOString(),
    }));
    return { items, next_cursor: rows.length > q.limit ? (items.at(-1)?.id ?? null) : null };
  }
}

@Global()
@Module({ controllers: [NotificationsController], providers: [NotificationsService], exports: [NotificationsService] })
export class NotificationsModule {}
