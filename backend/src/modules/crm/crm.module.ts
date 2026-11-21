import { Body, Controller, Get, HttpCode, Inject, Injectable, Module, Param, Patch, Post, Query } from '@nestjs/common';
import type { LeadStatus, Opportunity, OpportunityStage } from '@fareja/database';
import { z } from 'zod';

import { AppError, notFound } from '../../common/errors';
import { CursorQuery, UuidParam, zp } from '../../common/http';
import { Idempotent } from '../../common/idempotency';
import { PRISMA, type Db, type Tx } from '../../infra/infra.module';
import { AuditService } from '../audit/audit.module';
import { type Actor, CurrentActor } from '../auth/auth.decorators';
import { LeadsModule } from '../leads/leads.module';
import { LeadsService } from '../leads/leads.service';
import { buildTimeline, lastContact, pickNextAction } from './timeline';

const STAGES = ['INTERESTED', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST'] as const;

/** Estágios do kanban (OpportunityStage, proposta do database/README). */
const STAGE_MOVES: Record<OpportunityStage, readonly OpportunityStage[]> = {
  INTERESTED: ['PROPOSAL', 'LOST'],
  PROPOSAL: ['NEGOTIATION', 'WON', 'LOST'],
  NEGOTIATION: ['PROPOSAL', 'WON', 'LOST'],
  WON: [],
  LOST: [],
};
/** Alinhamento com LeadStatus: INTERESTED→INTERESTED, PROPOSAL e NEGOTIATION→PROPOSAL, WON→WON, LOST→LOST. */
export const LEAD_STATUS_FOR_STAGE: Record<OpportunityStage, LeadStatus> = {
  INTERESTED: 'INTERESTED',
  PROPOSAL: 'PROPOSAL',
  NEGOTIATION: 'PROPOSAL',
  WON: 'WON',
  LOST: 'LOST',
};
export const canMoveStage = (from: OpportunityStage, to: OpportunityStage) => STAGE_MOVES[from].includes(to);

const money = z
  .union([z.number(), z.string().regex(/^\d+(\.\d{1,2})?$/)])
  .transform(Number)
  .pipe(z.number().min(0).max(1e10));
const currency = z.string().regex(/^[A-Z]{3}$/);

// ADR-04 (complemento 2): título nunca vem do conteúdo da Google; ausente → genérico.
const CreateBody = z.object({
  lead_id: z.uuid(),
  title: z.string().trim().min(1).max(200).default('Oportunidade'),
  expected_value: money.optional(),
  currency: currency.optional(),
});
const StageBody = z.object({
  to: z.enum(STAGES),
  reason: z.string().trim().max(500).optional(),
  lost_reason: z
    .enum(['PROPOSAL_REJECTED', 'NO_INTEREST', 'NO_RESPONSE', 'NOT_A_FIT', 'DUPLICATE', 'OTHER'])
    .optional(),
});
const ActivityBody = z.object({
  type: z.enum(['CALL', 'MEETING', 'EMAIL', 'TASK', 'OTHER']),
  occurred_at: z.iso.datetime().optional(),
  due_at: z.iso.datetime().optional(),
  completed_at: z.iso.datetime().optional(),
  description: z.string().trim().max(5000).optional(),
});
/** FR-CRM-003: valor sempre digitado por humano; nenhum campo vem da IA. */
const ProposalBody = z.object({
  title: z.string().trim().min(1).max(200).default('Proposta'),
  amount: money,
  currency: currency.default('BRL'),
  items: z
    .array(z.object({ description: z.string().trim().min(1).max(500), amount: money.optional() }))
    .max(50)
    .default([]),
  valid_until: z.iso.datetime().optional(),
  status: z.enum(['DRAFT', 'SENT']).default('DRAFT'),
});
const CompleteBody = z.object({ completed: z.literal(true) });
const ListQuery = CursorQuery.extend({ stage: z.enum(STAGES).optional() });

const oppView = (o: Opportunity) => ({
  id: o.id,
  lead_id: o.leadId,
  title: o.title,
  stage: o.stage,
  expected_value: o.expectedValue === null ? null : Number(o.expectedValue),
  currency: o.currency,
  owner_user_id: o.ownerUserId,
  closed_at: o.closedAt?.toISOString() ?? null,
  created_at: o.createdAt.toISOString(),
  updated_at: o.updatedAt.toISOString(),
});

@Injectable()
export class CrmService {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    private readonly leads: LeadsService,
    private readonly audit: AuditService,
  ) {}

  private async opportunity(organizationId: string, id: string) {
    const o = await this.db.opportunity.findFirst({ where: { id, organizationId } });
    if (!o) throw notFound('Oportunidade');
    return o;
  }

  async list(actor: Actor, q: z.infer<typeof ListQuery>) {
    const where = { organizationId: actor.organizationId, ...(q.stage ? { stage: q.stage } : {}) };
    const [rows, groups] = await Promise.all([
      this.db.opportunity.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
        take: q.limit + 1,
      }),
      this.db.opportunity.groupBy({
        by: ['stage'],
        where: { organizationId: actor.organizationId },
        _count: { _all: true },
      }),
    ]);
    const page = rows.slice(0, q.limit);
    // Último contato e próxima ação da página: duas consultas em lote, não uma por oportunidade.
    const [convs, tasks] = await Promise.all([
      this.db.conversation.findMany({
        where: { organizationId: actor.organizationId, leadId: { in: page.map((o) => o.leadId) } },
        select: { leadId: true, lastInboundAt: true, lastOutboundAt: true },
      }),
      this.db.activity.findMany({
        where: {
          organizationId: actor.organizationId,
          opportunityId: { in: page.map((o) => o.id) },
          type: 'TASK',
          completedAt: null,
          dueAt: { not: null },
        },
      }),
    ]);
    const items = page.map((o) => ({
      ...oppView(o),
      last_contact_at: lastContact(convs.filter((c) => c.leadId === o.leadId)),
      next_action: pickNextAction(tasks.filter((t) => t.opportunityId === o.id)),
    }));
    const counts = Object.fromEntries(STAGES.map((s) => [s, groups.find((g) => g.stage === s)?._count._all ?? 0]));
    return { items, counts, next_cursor: rows.length > q.limit ? (items.at(-1)?.id ?? null) : null };
  }

  /** Histórico do lead (FR-CRM-002): atividades e propostas das oportunidades, notas e mudanças de etapa. */
  async timeline(actor: Actor, leadId: string) {
    const organizationId = actor.organizationId;
    const lead = await this.db.lead.findFirst({ where: { id: leadId, organizationId }, select: { id: true } });
    if (!lead) throw notFound('Lead');
    const oppIds = (
      await this.db.opportunity.findMany({ where: { organizationId, leadId }, select: { id: true } })
    ).map((o) => o.id);
    // Mostra os 50 mais novos; cada fonte traz 1 a mais para saber se ficou algo de fora (`truncated`).
    const LIMIT = 50;
    const recent = { orderBy: { createdAt: 'desc' as const }, take: LIMIT + 1 };
    const [activities, notes, history, proposals, convs] = await Promise.all([
      this.db.activity.findMany({
        where: { organizationId, opportunityId: { in: oppIds } },
        orderBy: { occurredAt: 'desc' },
        take: 100,
      }),
      this.db.note.findMany({
        where: { organizationId, OR: [{ leadId }, { opportunityId: { in: oppIds } }] },
        ...recent,
      }),
      this.db.stageHistory.findMany({ where: { organizationId, leadId }, ...recent }),
      this.db.proposal.findMany({ where: { organizationId, opportunityId: { in: oppIds } }, ...recent }),
      this.db.conversation.findMany({
        where: { organizationId, leadId },
        select: { lastInboundAt: true, lastOutboundAt: true },
      }),
    ]);
    const userIds = [
      ...new Set(
        [
          ...activities.map((a) => a.authorUserId),
          ...notes.map((n) => n.authorUserId),
          ...history.map((h) => h.actorUserId),
          ...proposals.map((p) => p.createdByUserId),
        ].filter((id): id is string => !!id),
      ),
    ];
    const users = await this.db.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, displayName: true },
    });
    return {
      lead_id: leadId,
      last_contact_at: lastContact(convs),
      next_action: pickNextAction(activities),
      items: buildTimeline(
        { activities, notes, history, proposals },
        new Map(users.map((u) => [u.id, u.displayName])),
        LIMIT,
      ),
      // shortcut: sem cursor; o histórico mais antigo que os 50 itens só aparece como aviso na tela.
      truncated: activities.length + notes.length + history.length + proposals.length > LIMIT,
    };
  }

  /** Concluir uma atividade (ex.: a próxima ação foi feita). Idempotente. */
  async completeActivity(actor: Actor, opportunityId: string, activityId: string) {
    const a = await this.db.activity.findFirst({
      where: { id: activityId, opportunityId, organizationId: actor.organizationId },
    });
    if (!a) throw notFound('Atividade');
    const done = a.completedAt ?? new Date();
    if (!a.completedAt) await this.db.activity.update({ where: { id: a.id }, data: { completedAt: done } });
    return { id: a.id, opportunity_id: a.opportunityId, completed_at: done.toISOString() };
  }

  /**
   * Abre oportunidade para lead REPLIED (avança para INTERESTED pela FSM) ou INTERESTED. Cliente (lead WON):
   * oportunidade nova por humano sales+ (pós-venda, B3); o lead continua WON, fora do funil.
   */
  async create(actor: Actor, b: z.infer<typeof CreateBody>) {
    return this.db.$transaction(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { id: b.lead_id, organizationId: actor.organizationId } });
      if (!lead) throw notFound('Lead');
      if (lead.status !== 'REPLIED' && lead.status !== 'INTERESTED' && lead.status !== 'WON') {
        throw new AppError(
          409,
          'OPPORTUNITY_LEAD_STATUS_INVALID',
          `Oportunidade exige lead REPLIED, INTERESTED ou WON (atual: ${lead.status}).`,
        );
      }
      if (lead.status === 'REPLIED') {
        await this.leads.transition(
          {
            organizationId: actor.organizationId,
            leadId: lead.id,
            to: 'INTERESTED',
            actor: { kind: 'USER', role: actor.role, userId: actor.userId },
            reason: 'oportunidade aberta',
          },
          tx,
        );
      }
      const o = await tx.opportunity.create({
        data: {
          organizationId: actor.organizationId,
          leadId: lead.id,
          ownerUserId: actor.userId,
          title: b.title,
          expectedValue: b.expected_value ?? null,
          currency: b.currency ?? (b.expected_value !== undefined ? 'BRL' : null),
        },
      });
      await tx.stageHistory.create({
        data: {
          organizationId: o.organizationId,
          leadId: lead.id,
          opportunityId: o.id,
          kind: 'OPPORTUNITY_STAGE',
          toValue: o.stage,
          actorUserId: actor.userId,
        },
      });
      await this.audit.record(tx, {
        organizationId: o.organizationId,
        actorUserId: actor.userId,
        action: 'opportunity.created',
        targetType: 'opportunity',
        targetId: o.id,
        payload: { lead_id: lead.id, for_client: lead.status === 'WON' },
      });
      return oppView(o);
    });
  }

  /** `outer`: roda na transação de quem chama (ex.: proposta recusada/aceita move o card no mesmo commit). */
  async moveStage(actor: Actor, id: string, b: z.infer<typeof StageBody>, outer?: Tx) {
    const run = <T>(fn: (tx: Tx) => Promise<T>) => (outer ? fn(outer) : this.db.$transaction(fn));
    return run(async (tx) => {
      await tx.$queryRaw`SELECT id FROM crm.opportunities WHERE id = ${id}::uuid AND organization_id = ${actor.organizationId}::uuid FOR UPDATE`;
      const o = await tx.opportunity.findFirst({
        where: { id, organizationId: actor.organizationId },
        include: { lead: true },
      });
      if (!o) throw notFound('Oportunidade');
      if (!canMoveStage(o.stage, b.to)) {
        throw new AppError(409, 'OPPORTUNITY_STAGE_INVALID', `Movimento ${o.stage} → ${b.to} não permitido.`);
      }
      if (b.to === 'LOST' && !b.reason)
        throw new AppError(409, 'OPPORTUNITY_STAGE_INVALID', 'Motivo obrigatório para LOST.');
      const target = LEAD_STATUS_FOR_STAGE[b.to];
      // LOST de uma oportunidade só perde o lead se não sobrar outra aberta.
      const otherOpen =
        b.to === 'LOST' &&
        (await tx.opportunity.count({
          where: {
            organizationId: actor.organizationId,
            leadId: o.leadId,
            id: { not: o.id },
            stage: { notIn: ['WON', 'LOST'] },
          },
        })) > 0;
      // Cliente (lead WON) não volta ao funil: estágios de outras oportunidades não mexem no lead.
      if (o.lead.status !== target && !otherOpen && o.lead.status !== 'WON') {
        await this.leads.transition(
          {
            organizationId: actor.organizationId,
            leadId: o.leadId,
            to: target,
            actor: { kind: 'USER', role: actor.role, userId: actor.userId },
            reason: b.reason ?? `oportunidade → ${b.to}`,
            lostReason: b.lost_reason ?? null,
          },
          tx,
        );
      }
      const updated = await tx.opportunity.update({
        where: { id: o.id },
        data: { stage: b.to, closedAt: b.to === 'WON' || b.to === 'LOST' ? new Date() : null },
      });
      await tx.stageHistory.create({
        data: {
          organizationId: o.organizationId,
          leadId: o.leadId,
          opportunityId: o.id,
          kind: 'OPPORTUNITY_STAGE',
          fromValue: o.stage,
          toValue: b.to,
          actorUserId: actor.userId,
          reason: b.reason ?? null,
        },
      });
      await this.audit.record(tx, {
        organizationId: o.organizationId,
        actorUserId: actor.userId,
        action: 'opportunity.stage_changed',
        targetType: 'opportunity',
        targetId: o.id,
        payload: { from: o.stage, to: b.to },
      });
      return oppView(updated);
    });
  }

  async addActivity(actor: Actor, id: string, b: z.infer<typeof ActivityBody>) {
    const o = await this.opportunity(actor.organizationId, id);
    const a = await this.db.activity.create({
      data: {
        organizationId: actor.organizationId,
        opportunityId: o.id,
        type: b.type,
        authorUserId: actor.userId,
        occurredAt: b.occurred_at ? new Date(b.occurred_at) : new Date(),
        dueAt: b.due_at ? new Date(b.due_at) : null,
        completedAt: b.completed_at ? new Date(b.completed_at) : null,
        description: b.description ?? null,
      },
    });
    return {
      id: a.id,
      opportunity_id: a.opportunityId,
      type: a.type,
      author_user_id: a.authorUserId,
      occurred_at: a.occurredAt.toISOString(),
      due_at: a.dueAt?.toISOString() ?? null,
      completed_at: a.completedAt?.toISOString() ?? null,
      description: a.description,
      created_at: a.createdAt.toISOString(),
    };
  }

  async createProposal(actor: Actor, id: string, b: z.infer<typeof ProposalBody>) {
    const o = await this.opportunity(actor.organizationId, id);
    return this.db.$transaction(async (tx) => {
      const p = await tx.proposal.create({
        data: {
          organizationId: actor.organizationId,
          opportunityId: o.id,
          title: b.title,
          amount: b.amount,
          currency: b.currency,
          items: b.items,
          validUntil: b.valid_until ? new Date(b.valid_until) : null,
          status: b.status,
          createdByUserId: actor.userId,
        },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'proposal.created',
        targetType: 'proposal',
        targetId: p.id,
        payload: { opportunity_id: o.id, status: p.status },
      });
      return {
        id: p.id,
        opportunity_id: p.opportunityId,
        title: p.title,
        amount: Number(p.amount),
        currency: p.currency,
        items: p.items,
        valid_until: p.validUntil?.toISOString() ?? null,
        status: p.status,
        created_by_user_id: p.createdByUserId,
        created_at: p.createdAt.toISOString(),
      };
    });
  }
}

@Controller('opportunities')
export class CrmController {
  constructor(private readonly crm: CrmService) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Query(zp(ListQuery)) q: z.infer<typeof ListQuery>) {
    return this.crm.list(actor, q);
  }
  @Post()
  @Idempotent()
  create(@CurrentActor() actor: Actor, @Body(zp(CreateBody)) b: z.infer<typeof CreateBody>) {
    return this.crm.create(actor, b);
  }
  @Patch(':opportunityId/stage')
  @HttpCode(200)
  move(
    @CurrentActor() actor: Actor,
    @Param('opportunityId', UuidParam) id: string,
    @Body(zp(StageBody)) b: z.infer<typeof StageBody>,
  ) {
    return this.crm.moveStage(actor, id, b);
  }
  @Post(':opportunityId/activities')
  activity(
    @CurrentActor() actor: Actor,
    @Param('opportunityId', UuidParam) id: string,
    @Body(zp(ActivityBody)) b: z.infer<typeof ActivityBody>,
  ) {
    return this.crm.addActivity(actor, id, b);
  }
  @Patch(':opportunityId/activities/:activityId')
  @HttpCode(200)
  completeActivity(
    @CurrentActor() actor: Actor,
    @Param('opportunityId', UuidParam) id: string,
    @Param('activityId', UuidParam) activityId: string,
    @Body(zp(CompleteBody)) _b: z.infer<typeof CompleteBody>,
  ) {
    return this.crm.completeActivity(actor, id, activityId);
  }
  @Post(':opportunityId/proposals')
  proposal(
    @CurrentActor() actor: Actor,
    @Param('opportunityId', UuidParam) id: string,
    @Body(zp(ProposalBody)) b: z.infer<typeof ProposalBody>,
  ) {
    return this.crm.createProposal(actor, id, b);
  }
}

/** Rotas do CRM que partem do lead (o lead pode ainda não ter oportunidade). */
@Controller('leads')
export class CrmLeadsController {
  constructor(private readonly crm: CrmService) {}

  @Get(':leadId/timeline')
  timeline(@CurrentActor() actor: Actor, @Param('leadId', UuidParam) leadId: string) {
    return this.crm.timeline(actor, leadId);
  }
}

@Module({
  imports: [LeadsModule],
  controllers: [CrmController, CrmLeadsController],
  providers: [CrmService],
  exports: [CrmService],
})
export class CrmModule {}
