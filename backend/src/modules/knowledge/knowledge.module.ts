import { Body, Controller, Get, Inject, Injectable, Module, Post, Query } from '@nestjs/common';
import type { KnowledgeDocument } from '@fareja/database';
import { z } from 'zod';

import { CursorQuery, zp } from '../../common/http';
import { logger } from '../../common/logger';
import { PRISMA, type Db } from '../../infra/infra.module';
import { AiEngineClient } from '../ai-gateway/ai-engine.client';
import { AuditService } from '../audit/audit.module';
import { type Actor, CurrentActor, MinRole } from '../auth/auth.decorators';

/** agent_policies e sales_playbooks são só do sistema (AI Engine responde 422 COLLECTION_RESERVED). */
const COLLECTIONS = [
  'sales_methodology',
  'prospecting_diagnosis',
  'objection_handling',
  'niche_arguments',
  'buying_signals',
  'business_knowledge',
] as const;

export const CreateBody = z.object({
  /** Mesma chave = nova versão do mesmo documento. */
  document_key: z
    .string()
    .regex(/^[a-z0-9][a-z0-9._-]{1,79}$/)
    .optional(),
  kind: z.enum(['PLAYBOOK', 'FAQ', 'SERVICE', 'POLICY']),
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(100_000),
  collection: z.enum(COLLECTIONS).optional(),
});

const docView = (d: KnowledgeDocument) => ({
  id: d.id,
  document_key: d.documentKey,
  version: d.version,
  kind: d.kind,
  title: d.title,
  index_status: d.indexStatus,
  index_version: d.indexVersion,
  author_user_id: d.authorUserId,
  created_at: d.createdAt.toISOString(),
});

const slug = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'documento';

@Injectable()
export class KnowledgeService {
  /** AI Engine tem uma réplica e um índice: escritas de índice em série neste processo. */
  private indexing: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(PRISMA) private readonly db: Db,
    private readonly ai: AiEngineClient,
    private readonly audit: AuditService,
  ) {}

  async list(actor: Actor, q: z.infer<typeof CursorQuery>) {
    const rows = await this.db.knowledgeDocument.findMany({
      where: { organizationId: actor.organizationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      take: q.limit + 1,
    });
    const items = rows.slice(0, q.limit).map(docView);
    return { items, next_cursor: rows.length > q.limit ? (items.at(-1)?.id ?? null) : null };
  }

  /** FR-AI-004: grava a versão (PENDING) e indexa no txtai; falha de indexação fica FAILED, sem perder o documento. */
  async create(actor: Actor, b: z.infer<typeof CreateBody>) {
    const documentKey = b.document_key ?? slug(b.title);
    const doc = await this.db.$transaction(async (tx) => {
      const last = await tx.knowledgeDocument.findFirst({
        where: { organizationId: actor.organizationId, documentKey },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const d = await tx.knowledgeDocument.create({
        data: {
          organizationId: actor.organizationId,
          documentKey,
          version: (last?.version ?? 0) + 1,
          kind: b.kind,
          title: b.title,
          body: b.body,
          authorUserId: actor.userId,
        },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'knowledge_document.created',
        targetType: 'knowledge_document',
        targetId: d.id,
        payload: { document_key: documentKey, version: d.version, kind: d.kind },
      });
      return d;
    });

    return docView(await this.index(doc, b.collection));
  }

  /** Indexa (ou reindexa) uma versão já gravada; falha fica FAILED, o documento continua. */
  async index(doc: KnowledgeDocument, collection?: (typeof COLLECTIONS)[number]) {
    const run = this.indexing.then(() =>
      this.ai.indexDocuments({
        organization_id: doc.organizationId,
        documents: [
          {
            document_id: doc.id,
            version: doc.version,
            kind: doc.kind.toLowerCase(),
            ...(collection ? { collection } : {}),
            text: doc.body,
          },
        ],
      }),
    );
    this.indexing = run.catch(() => undefined);
    return run.then(
      (r) =>
        this.db.knowledgeDocument.update({
          where: { id: doc.id },
          data: { indexStatus: 'INDEXED', indexVersion: r.index_version },
        }),
      (err: Error) => {
        logger.event('warn', 'knowledge_index_failed', { documentId: doc.id, error: err.message });
        return this.db.knowledgeDocument.update({ where: { id: doc.id }, data: { indexStatus: 'FAILED' } });
      },
    );
  }
}

@Controller('knowledge/documents')
export class KnowledgeController {
  constructor(private readonly knowledge: KnowledgeService) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Query(zp(CursorQuery)) q: z.infer<typeof CursorQuery>) {
    return this.knowledge.list(actor, q);
  }

  @MinRole('admin')
  @Post()
  create(@CurrentActor() actor: Actor, @Body(zp(CreateBody)) b: z.infer<typeof CreateBody>) {
    return this.knowledge.create(actor, b);
  }
}

@Module({ controllers: [KnowledgeController], providers: [KnowledgeService], exports: [KnowledgeService] })
export class KnowledgeModule {}
