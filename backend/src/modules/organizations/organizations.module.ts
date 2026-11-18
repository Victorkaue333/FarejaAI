import { Body, Controller, Get, Inject, Injectable, Module, Post } from '@nestjs/common';
import { z } from 'zod';

import { AppError, conflict } from '../../common/errors';
import { zp } from '../../common/http';
import { PRISMA, type Db } from '../../infra/infra.module';
import { AuditService } from '../audit/audit.module';
import { type Actor, AllowNoOrg, type AuthContext, CurrentActor, CurrentAuth, MinRole } from '../auth/auth.decorators';
import { ensureDefaultTemplates } from '../studio/default-templates';

const CreateOrgBody = z.object({
  name: z.string().trim().min(2).max(120),
  commercial_name: z.string().trim().max(120).optional(),
  timezone: z.string().max(64).optional(),
});
const InviteBody = z.object({
  email: z.email().max(320),
  // owner é único por organização; transferência de propriedade é fluxo próprio (PENDENTE).
  role: z.enum(['admin', 'sales', 'viewer']),
  display_name: z.string().trim().min(1).max(120).optional(),
});

@Injectable()
export class OrganizationsService {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  /** FR-AUTH-002: primeiro acesso; o criador vira owner e a sessão passa a usar a organização. */
  async create(auth: AuthContext, body: z.infer<typeof CreateOrgBody>) {
    if (auth.organizationId) throw conflict('ORGANIZATION_ALREADY_SELECTED', 'A sessão já tem organização ativa.');
    if (await this.db.membership.findFirst({ where: { userId: auth.userId } })) {
      throw conflict('ORGANIZATION_ALREADY_EXISTS', 'Usuário já pertence a uma organização.');
    }
    return this.db.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: {
          name: body.name,
          commercialName: body.commercial_name ?? null,
          ...(body.timezone ? { timezone: body.timezone } : {}),
        },
      });
      await tx.membership.create({ data: { organizationId: org.id, userId: auth.userId, role: 'owner' } });
      await tx.appSettings.create({ data: { organizationId: org.id } });
      await ensureDefaultTemplates(tx, org.id);
      await tx.session.update({ where: { id: auth.sessionId }, data: { organizationId: org.id } });
      await this.audit.record(tx, {
        organizationId: org.id,
        actorUserId: auth.userId,
        action: 'organization.created',
        targetType: 'organization',
        targetId: org.id,
      });
      return { id: org.id, name: org.name, commercial_name: org.commercialName, timezone: org.timezone, role: 'owner' };
    });
  }

  async members(actor: Actor) {
    const rows = await this.db.membership.findMany({
      where: { organizationId: actor.organizationId },
      include: { user: { select: { email: true, displayName: true, passwordHash: true, deactivatedAt: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return {
      items: rows.map((m) => ({
        user_id: m.userId,
        email: m.user.email,
        display_name: m.user.displayName,
        role: m.role,
        // Convidado sem senha ainda não consegue entrar (fluxo de aceite de convite PENDENTE).
        status: m.user.deactivatedAt ? 'deactivated' : m.user.passwordHash ? 'active' : 'invited',
        created_at: m.createdAt.toISOString(),
      })),
    };
  }

  /** FR-AUTH-003: só owner/admin. Cria o usuário sem senha se ainda não existir. */
  async invite(actor: Actor, body: z.infer<typeof InviteBody>) {
    const email = body.email.toLowerCase();
    return this.db.$transaction(async (tx) => {
      const user =
        (await tx.user.findUnique({ where: { email } })) ??
        (await tx.user.create({ data: { email, displayName: body.display_name ?? email.split('@')[0]! } }));
      const exists = await tx.membership.findUnique({
        where: { organizationId_userId: { organizationId: actor.organizationId, userId: user.id } },
      });
      if (exists) throw new AppError(409, 'MEMBER_ALREADY_EXISTS', 'Usuário já é membro da organização.');
      const m = await tx.membership.create({
        data: { organizationId: actor.organizationId, userId: user.id, role: body.role, invitedByUserId: actor.userId },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'member.invited',
        targetType: 'membership',
        targetId: m.id,
        payload: { user_id: user.id, role: body.role },
      });
      return {
        user_id: user.id,
        email,
        role: m.role,
        status: user.passwordHash ? 'active' : 'invited',
        created_at: m.createdAt.toISOString(),
      };
    });
  }
}

@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly orgs: OrganizationsService) {}

  @AllowNoOrg()
  @Post()
  create(@CurrentAuth() auth: AuthContext, @Body(zp(CreateOrgBody)) body: z.infer<typeof CreateOrgBody>) {
    return this.orgs.create(auth, body);
  }

  @Get('current/members')
  members(@CurrentActor() actor: Actor) {
    return this.orgs.members(actor);
  }

  @MinRole('admin')
  @Post('current/members')
  invite(@CurrentActor() actor: Actor, @Body(zp(InviteBody)) body: z.infer<typeof InviteBody>) {
    return this.orgs.invite(actor, body);
  }
}

@Module({ controllers: [OrganizationsController], providers: [OrganizationsService] })
export class OrganizationsModule {}
