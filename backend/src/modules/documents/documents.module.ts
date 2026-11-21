import {
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  Param,
  Patch,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';

import { UuidParam, zp } from '../../common/http';
import { Idempotent } from '../../common/idempotency';
import { type Actor, CurrentActor } from '../auth/auth.decorators';
import { CrmModule } from '../crm/crm.module';
import { BrandController, BrandService } from './brand';
import {
  BuildProposalBody,
  CancelBody,
  ContractPatchBody,
  DocumentsQuery,
  DocumentsService,
  ProposalStatusBody,
} from './documents.service';

/**
 * Documentos comerciais: marca (FR-ADMIN-004), proposta em PDF (FR-CRM-004), contrato com versões
 * imutáveis (FR-CRM-005) e página Documentos (FR-CRM-006). Papéis: GET viewer+; demais sales+ (guard global);
 * marca só owner/admin.
 */
const pdf = ({ pdf, filename }: { pdf: Buffer; filename: string }) =>
  new StreamableFile(pdf, { type: 'application/pdf', disposition: `attachment; filename="${filename}"` });

const VersionQuery = z.object({ version: z.coerce.number().int().min(1).optional() });
const SIGNED_UPLOAD = FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 + 1, files: 1, fields: 0 } });

@Controller('proposals')
export class ProposalsController {
  constructor(private readonly docs: DocumentsService) {}

  @Get('catalog-options')
  options(@CurrentActor() actor: Actor) {
    return this.docs.catalogOptions(actor);
  }
  /** Idempotente: repetir depois de perder a resposta não duplica a proposta (nem gasta numeração). */
  @Post()
  @Idempotent()
  build(@CurrentActor() actor: Actor, @Body(zp(BuildProposalBody)) b: z.infer<typeof BuildProposalBody>) {
    return this.docs.buildProposal(actor, b);
  }
  @Get(':proposalId')
  get(@CurrentActor() actor: Actor, @Param('proposalId', UuidParam) id: string) {
    return this.docs.getProposal(actor, id);
  }
  @Get(':proposalId/pdf')
  async pdf(@CurrentActor() actor: Actor, @Param('proposalId', UuidParam) id: string) {
    return pdf(await this.docs.proposalPdf(actor, id));
  }
  @Patch(':proposalId/status')
  status(
    @CurrentActor() actor: Actor,
    @Param('proposalId', UuidParam) id: string,
    @Body(zp(ProposalStatusBody)) b: z.infer<typeof ProposalStatusBody>,
  ) {
    return this.docs.setProposalStatus(actor, id, b.to);
  }
  @Post(':proposalId/contracts')
  contract(@CurrentActor() actor: Actor, @Param('proposalId', UuidParam) id: string) {
    return this.docs.createContract(actor, id);
  }
}

@Controller('contracts')
export class ContractsController {
  constructor(private readonly docs: DocumentsService) {}

  @Get(':contractId')
  get(@CurrentActor() actor: Actor, @Param('contractId', UuidParam) id: string) {
    return this.docs.getContract(actor, id);
  }
  @Patch(':contractId')
  update(
    @CurrentActor() actor: Actor,
    @Param('contractId', UuidParam) id: string,
    @Body(zp(ContractPatchBody)) b: z.infer<typeof ContractPatchBody>,
  ) {
    return this.docs.updateContract(actor, id, b);
  }
  @Post(':contractId/issue')
  @HttpCode(200)
  @Idempotent()
  issue(@CurrentActor() actor: Actor, @Param('contractId', UuidParam) id: string) {
    return this.docs.issueContract(actor, id);
  }
  @Get(':contractId/pdf')
  async pdf(
    @CurrentActor() actor: Actor,
    @Param('contractId', UuidParam) id: string,
    @Query(zp(VersionQuery)) q: z.infer<typeof VersionQuery>,
  ) {
    return pdf(await this.docs.contractPdf(actor, id, q.version));
  }
  @Post(':contractId/sign')
  @HttpCode(200)
  @UseInterceptors(SIGNED_UPLOAD)
  sign(
    @CurrentActor() actor: Actor,
    @Param('contractId', UuidParam) id: string,
    @UploadedFile() file: { buffer: Buffer } | undefined,
  ) {
    return this.docs.signContract(actor, id, file);
  }
  @Get(':contractId/signed-pdf')
  async signed(@CurrentActor() actor: Actor, @Param('contractId', UuidParam) id: string) {
    return pdf(await this.docs.signedPdf(actor, id));
  }
  @Post(':contractId/cancel')
  @HttpCode(200)
  cancel(
    @CurrentActor() actor: Actor,
    @Param('contractId', UuidParam) id: string,
    @Body(zp(CancelBody)) b: z.infer<typeof CancelBody>,
  ) {
    return this.docs.cancelContract(actor, id, b.reason);
  }
}

@Controller('documents')
export class DocumentsController {
  constructor(private readonly docs: DocumentsService) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Query(zp(DocumentsQuery)) q: z.infer<typeof DocumentsQuery>) {
    return this.docs.list(actor, q);
  }
}

@Module({
  imports: [CrmModule],
  controllers: [BrandController, ProposalsController, ContractsController, DocumentsController],
  providers: [BrandService, DocumentsService],
})
export class DocumentsModule {}
