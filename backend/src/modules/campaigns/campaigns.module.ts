import { Body, Controller, Get, HttpCode, Module, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';

import { Idempotent } from '../../common/idempotency';
import { UuidParam, zp } from '../../common/http';
import { type Actor, CurrentActor, MinRole } from '../auth/auth.decorators';
import { ConversationsModule } from '../conversations/conversations.module';
import { WhatsAppModule } from '../conversations/whatsapp/whatsapp.module';
import { LeadsModule } from '../leads/leads.module';
import { ApprovalBody, CampaignConfigZ, CampaignsService, LeadPatchBody } from './campaigns.service';

const PauseBody = z.strictObject({ reason: z.string().trim().max(200).optional() }).optional();

/**
 * Campanhas (FR-CAMP-001/002/003; openapi.backend.v1.yaml, tag campaigns). GET: viewer. Criar, prévia, lote do
 * dia, editar rascunho e marcar envio manual: sales. Aprovar (base legal), agendar, pausar e retomar: admin.
 */
@Controller('campaigns')
export class CampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Get()
  list(@CurrentActor() actor: Actor) {
    return this.campaigns.list(actor);
  }

  @Post()
  create(@CurrentActor() actor: Actor, @Body(zp(CampaignConfigZ)) b: z.infer<typeof CampaignConfigZ>) {
    return this.campaigns.create(actor, b);
  }

  /** Prévia da lista do dia por nicho, sem gravar nada. */
  @Post('preview')
  @HttpCode(200)
  preview(@CurrentActor() actor: Actor, @Body(zp(CampaignConfigZ)) b: z.infer<typeof CampaignConfigZ>) {
    return this.campaigns.select(actor.organizationId, b);
  }

  @Get(':campaignId')
  detail(@CurrentActor() actor: Actor, @Param('campaignId', UuidParam) id: string) {
    return this.campaigns.detail(actor, id);
  }

  @Post(':campaignId/drafts')
  @HttpCode(202)
  drafts(@CurrentActor() actor: Actor, @Param('campaignId', UuidParam) id: string) {
    return this.campaigns.requestDrafts(actor, id);
  }

  @Patch(':campaignId/leads/:campaignLeadId')
  patchLead(
    @CurrentActor() actor: Actor,
    @Param('campaignId', UuidParam) id: string,
    @Param('campaignLeadId', UuidParam) rowId: string,
    @Body(zp(LeadPatchBody)) b: z.infer<typeof LeadPatchBody>,
  ) {
    return this.campaigns.patchLead(actor, id, rowId, b);
  }

  @MinRole('admin')
  @Post(':campaignId/approval')
  @HttpCode(200)
  approve(
    @CurrentActor() actor: Actor,
    @Param('campaignId', UuidParam) id: string,
    @Body(zp(ApprovalBody)) b: z.infer<typeof ApprovalBody>,
  ) {
    return this.campaigns.approve(actor, id, b);
  }

  @MinRole('admin')
  @Post(':campaignId/schedule')
  @HttpCode(202)
  @Idempotent()
  schedule(@CurrentActor() actor: Actor, @Param('campaignId', UuidParam) id: string) {
    return this.campaigns.schedule(actor, id);
  }

  @MinRole('admin')
  @Post(':campaignId/pause')
  @HttpCode(200)
  pause(
    @CurrentActor() actor: Actor,
    @Param('campaignId', UuidParam) id: string,
    @Body(zp(PauseBody)) b: z.infer<typeof PauseBody>,
  ) {
    return this.campaigns.setPaused(actor, id, true, b?.reason);
  }

  @MinRole('admin')
  @Post(':campaignId/resume')
  @HttpCode(200)
  resume(@CurrentActor() actor: Actor, @Param('campaignId', UuidParam) id: string) {
    return this.campaigns.setPaused(actor, id, false);
  }

  @Post(':campaignId/leads/:campaignLeadId/manual-sent')
  @HttpCode(200)
  @Idempotent()
  manualSent(
    @CurrentActor() actor: Actor,
    @Param('campaignId', UuidParam) id: string,
    @Param('campaignLeadId', UuidParam) rowId: string,
  ) {
    return this.campaigns.markManualSent(actor, id, rowId);
  }
}

@Module({
  imports: [LeadsModule, ConversationsModule, WhatsAppModule],
  controllers: [CampaignsController],
  providers: [CampaignsService],
  exports: [CampaignsService],
})
export class CampaignsModule {}
