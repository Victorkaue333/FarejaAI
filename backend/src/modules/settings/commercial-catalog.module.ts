import { Body, Controller, Get, Inject, Injectable, Module, Put } from '@nestjs/common';
import type { Prisma } from '@fareja/database';

import { conflict, notFound } from '../../common/errors';
import { zp } from '../../common/http';
import { logger } from '../../common/logger';
import { PRISMA, type Db } from '../../infra/infra.module';
import { AuditService } from '../audit/audit.module';
import { type Actor, CurrentActor, MinRole } from '../auth/auth.decorators';
import {
  type CommercialCatalogV2,
  CommercialCatalogV2Z,
  CommercialCatalogZ,
} from '../conversations/commercial-guardrails';

/**
 * Catálogo comercial da organização (FR-ADMIN-001, Fase 1.4): serviços, preços, prazos e condições autorizadas
 * que a IA e o validador comercial usam. Formato único: docs/contracts/schemas/CommercialCatalog.schema.json.
 * Fica em core.app_settings.service_catalog (Json existente); `revision` sobe a cada PUT e, se enviada, precisa
 * ser a atual (CATALOG_REVISION_CONFLICT).
 */
const view = (raw: unknown): CommercialCatalogV2 & { revision: number } => {
  const r = CommercialCatalogZ.safeParse(raw ?? []);
  // Inválido no banco (gravado fora desta rota): devolve vazio, que é como o validador o trata (falha fechada).
  if (!r.success) return { version: 2, revision: 0, services: [] };
  return { ...r.data, revision: 'revision' in r.data ? (r.data.revision ?? 0) : 0 };
};

@Injectable()
export class CommercialCatalogService {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  async get(actor: Actor) {
    const s = await this.db.appSettings.findUnique({ where: { organizationId: actor.organizationId } });
    if (!s) throw notFound('Configurações');
    return view(s.serviceCatalog);
  }

  async put(actor: Actor, body: CommercialCatalogV2) {
    return this.db.$transaction(async (tx) => {
      // Trava a linha: dois PUTs simultâneos nunca gravam a mesma revisão.
      await tx.$queryRaw`SELECT 1 FROM core.app_settings WHERE organization_id = ${actor.organizationId}::uuid FOR UPDATE`;
      const s = await tx.appSettings.findUnique({ where: { organizationId: actor.organizationId } });
      if (!s) throw notFound('Configurações');
      const before = view(s.serviceCatalog);
      if (!CommercialCatalogZ.safeParse(s.serviceCatalog ?? []).success)
        logger.event('warn', 'commercial_catalog_invalid_replaced', { organizationId: actor.organizationId });
      const { revision: expected, ...rest } = body;
      // Sem `revision` (seed, assistente do Agente IA) grava por cima; com ela, outra aba que salvou antes → 409.
      if (expected !== undefined && expected !== before.revision)
        throw conflict(
          'CATALOG_REVISION_CONFLICT',
          `O catálogo está na revisão ${before.revision}; recarregue antes de salvar.`,
        );
      const stored = { ...rest, version: 2 as const, revision: before.revision + 1 };
      await tx.appSettings.update({
        where: { organizationId: actor.organizationId },
        data: { serviceCatalog: stored as Prisma.InputJsonValue },
      });
      // Sem conteúdo livre (nomes, preços, condições): só contagens e a revisão.
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'commercial_catalog.updated',
        targetType: 'app_settings',
        targetId: s.id,
        payload: {
          revision: stored.revision,
          services: stored.services.length,
          discount_policy: Boolean(stored.discount_policy),
          free_offers: stored.free_offers?.length ?? 0,
        },
      });
      return stored;
    });
  }
}

@Controller('settings/commercial-catalog')
export class CommercialCatalogController {
  constructor(private readonly catalog: CommercialCatalogService) {}

  @Get()
  get(@CurrentActor() actor: Actor) {
    return this.catalog.get(actor);
  }

  @MinRole('admin')
  @Put()
  put(@CurrentActor() actor: Actor, @Body(zp(CommercialCatalogV2Z)) body: CommercialCatalogV2) {
    return this.catalog.put(actor, body);
  }
}

@Module({ controllers: [CommercialCatalogController], providers: [CommercialCatalogService] })
export class CommercialCatalogModule {}
