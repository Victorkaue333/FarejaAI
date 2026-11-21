import {
  Controller,
  Get,
  Global,
  HttpCode,
  Inject,
  Injectable,
  Module,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import type { MembershipRole, NotificationType, Prisma } from '@fareja/database';
import { z } from 'zod';

import { notFound } from '../../common/errors';
import { CursorQuery, UuidParam, zp } from '../../common/http';
import { PRISMA, type Db, type Tx } from '../../infra/infra.module';
import { type Actor, CurrentActor, MinRole } from '../auth/auth.decorators';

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

  /** Marca como lida só a notificação do próprio usuário; repetir não muda read_at (idempotente). */
  @MinRole('viewer')
  @Patch(':notificationId/read')
  async read(@CurrentActor() actor: Actor, @Param('notificationId', UuidParam) id: string) {
    const mine = { id, organizationId: actor.organizationId, userId: actor.userId };
    await this.db.notification.updateMany({ where: { ...mine, readAt: null }, data: { readAt: new Date() } });
    const n = await this.db.notification.findFirst({ where: mine, select: { id: true, readAt: true } });
    if (!n) throw notFound('Notificação');
    return { id: n.id, read_at: n.readAt?.toISOString() ?? null };
  }

  @MinRole('viewer')
  @Post('read-all')
  @HttpCode(200)
  async readAll(@CurrentActor() actor: Actor) {
    const { count } = await this.db.notification.updateMany({
      where: { organizationId: actor.organizationId, userId: actor.userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: count };
  }
}

@Global()
@Module({ controllers: [NotificationsController], providers: [NotificationsService], exports: [NotificationsService] })
export class NotificationsModule {}
