import { Body, Controller, Get, Inject, Module, Post, Query } from '@nestjs/common';
import type { ClientSite } from '@fareja/database';
import { z } from 'zod';

import { AppError, notFound } from '../../common/errors';
import { CursorQuery, zp } from '../../common/http';
import { Idempotent } from '../../common/idempotency';
import { PRISMA, type Db } from '../../infra/infra.module';
import { isOsmPlace } from '../../infra/osm/osm-places.client';
import { AuditService } from '../audit/audit.module';
import { type Actor, CurrentActor } from '../auth/auth.decorators';

const CreateBody = z.object({
  opportunity_id: z.uuid(),
  /** id (uuid) ou slug do template da organização. */
  template_id: z.string().trim().min(1).max(120),
  company_name: z.string().trim().min(1).max(200).optional(),
});
const TemplatesQuery = z.object({ niche: z.string().max(80).optional() });

const projectView = (s: ClientSite) => ({
  id: s.id,
  opportunity_id: s.opportunityId,
  template_id: s.templateId,
  company_name: s.companyName,
  status: s.status,
  created_at: s.createdAt.toISOString(),
});

/** FR-STUDIO-002: catálogo de templates próprios e projeto do cliente (editor/exportação são Pós-MVP). */
@Controller('studio')
export class StudioController {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  @Get('templates')
  async templates(@CurrentActor() actor: Actor, @Query(zp(TemplatesQuery)) q: z.infer<typeof TemplatesQuery>) {
    // shortcut: template_catalog não tem coluna de nicho; `niche` filtra por slug/nome até existir (pedido de schema).
    const niche = q.niche?.toLowerCase();
    const rows = await this.db.templateCatalog.findMany({
      where: {
        organizationId: actor.organizationId,
        isActive: true,
        ...(niche ? { OR: [{ slug: { contains: niche } }, { name: { contains: niche, mode: 'insensitive' } }] } : {}),
      },
      orderBy: { name: 'asc' },
    });
    return {
      items: rows.map((t) => ({ id: t.id, slug: t.slug, name: t.name, license: t.license, preview_url: t.previewUrl })),
    };
  }

  @Get('projects')
  async projects(@CurrentActor() actor: Actor, @Query(zp(CursorQuery)) q: z.infer<typeof CursorQuery>) {
    const rows = await this.db.clientSite.findMany({
      where: { organizationId: actor.organizationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      take: q.limit + 1,
    });
    const items = rows.slice(0, q.limit).map(projectView);
    return { items, next_cursor: rows.length > q.limit ? (items.at(-1)?.id ?? null) : null };
  }

  /** Só para oportunidade WON; um projeto por oportunidade (único no banco → 409). */
  @Post('projects')
  @Idempotent()
  async create(@CurrentActor() actor: Actor, @Body(zp(CreateBody)) b: z.infer<typeof CreateBody>) {
    return this.db.$transaction(async (tx) => {
      const opp = await tx.opportunity.findFirst({
        where: { id: b.opportunity_id, organizationId: actor.organizationId },
        include: { lead: { include: { company: { select: { displayName: true, expiresAt: true, placeId: true } } } } },
      });
      if (!opp) throw notFound('Oportunidade');
      if (opp.stage !== 'WON')
        throw new AppError(409, 'OPPORTUNITY_NOT_WON', 'Projeto só para oportunidade ganha (WON).');
      const isUuid = z.uuid().safeParse(b.template_id).success;
      const template = await tx.templateCatalog.findFirst({
        where: {
          organizationId: actor.organizationId,
          isActive: true,
          ...(isUuid ? { id: b.template_id } : { slug: b.template_id }),
        },
      });
      if (!template) throw notFound('Template');
      if (
        await tx.clientSite.findFirst({
          where: { organizationId: actor.organizationId, opportunityId: opp.id },
          select: { id: true },
        })
      ) {
        throw new AppError(409, 'PROJECT_ALREADY_EXISTS', 'A oportunidade já tem projeto de site.');
      }
      const site = await tx.clientSite.create({
        data: {
          organizationId: actor.organizationId,
          opportunityId: opp.id,
          templateId: template.id,
          // Nome da Places só se ainda no prazo (política de retenção); senão o título da oportunidade (dado do CRM).
          companyName:
            b.company_name ??
            (isOsmPlace(opp.lead.company.placeId) ||
            (opp.lead.company.expiresAt && opp.lead.company.expiresAt > new Date())
              ? opp.lead.company.displayName
              : null) ??
            opp.title,
        },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'studio_project.created',
        targetType: 'client_site',
        targetId: site.id,
        payload: { opportunity_id: opp.id, template_id: template.id },
      });
      return projectView(site);
    });
  }
}

@Module({ controllers: [StudioController] })
export class StudioModule {}
