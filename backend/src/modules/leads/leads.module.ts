import { Body, Controller, Get, HttpCode, Module, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';

import { CursorQuery, UuidParam, zp } from '../../common/http';
import { LEAD_STATUSES } from '../ai-gateway/ai-schemas';
import { type Actor, CurrentActor } from '../auth/auth.decorators';
import { LeadsService } from './leads.service';

const ListQuery = CursorQuery.extend({ status: z.enum(LEAD_STATUSES).optional(), tag: z.string().max(40).optional() });
const PatchBody = z
  .strictObject({
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    note: z.string().trim().min(1).max(5000).optional(),
  })
  .refine((b) => b.tags !== undefined || b.note !== undefined, 'informe tags ou note');
/** Nome confirmado por humano (ADR-04, complemento 2); o serviço ainda sanitiza. */
const NameBody = z.strictObject({ name: z.string().trim().min(1).max(120) });
const TransitionBody = z.object({
  to: z.enum(LEAD_STATUSES),
  reason: z.string().trim().max(500).optional(),
  /** Só para LOST; ausente = OTHER (o texto vai em lost_note). */
  lost_reason: z
    .enum(['PROPOSAL_REJECTED', 'NO_INTEREST', 'NO_RESPONSE', 'NOT_A_FIT', 'DUPLICATE', 'OTHER'])
    .optional(),
});

@Controller('leads')
export class LeadsController {
  constructor(private readonly leads: LeadsService) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Query(zp(ListQuery)) q: z.infer<typeof ListQuery>) {
    return this.leads.list(actor, q);
  }

  @Get(':leadId')
  get(@CurrentActor() actor: Actor, @Param('leadId', UuidParam) leadId: string) {
    return this.leads.detail(actor.organizationId, leadId);
  }

  @Patch(':leadId')
  update(
    @CurrentActor() actor: Actor,
    @Param('leadId', UuidParam) leadId: string,
    @Body(zp(PatchBody)) body: z.infer<typeof PatchBody>,
  ) {
    return this.leads.update(actor, leadId, body);
  }

  @Patch(':leadId/name')
  confirmName(
    @CurrentActor() actor: Actor,
    @Param('leadId', UuidParam) leadId: string,
    @Body(zp(NameBody)) body: z.infer<typeof NameBody>,
  ) {
    return this.leads.confirmName(actor, leadId, body.name);
  }

  @Post(':leadId/name/dismiss-review')
  @HttpCode(200)
  dismissNameReview(@CurrentActor() actor: Actor, @Param('leadId', UuidParam) leadId: string) {
    return this.leads.dismissNameReview(actor, leadId);
  }

  @Post(':leadId/transitions')
  @HttpCode(200)
  async transition(
    @CurrentActor() actor: Actor,
    @Param('leadId', UuidParam) leadId: string,
    @Body(zp(TransitionBody)) body: z.infer<typeof TransitionBody>,
  ) {
    const lead = await this.leads.transition({
      organizationId: actor.organizationId,
      leadId,
      to: body.to,
      actor: { kind: 'USER', role: actor.role, userId: actor.userId },
      reason: body.reason ?? null,
      lostReason: body.lost_reason ?? null,
    });
    return { id: lead.id, status: lead.status, lost_reason: lead.lostReason, updated_at: lead.updatedAt.toISOString() };
  }
}

@Module({ controllers: [LeadsController], providers: [LeadsService], exports: [LeadsService] })
export class LeadsModule {}
