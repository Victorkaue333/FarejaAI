import { Body, Controller, HttpCode, Module, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';

import { AppError } from '../../common/errors';
import { zp } from '../../common/http';
import { Idempotent } from '../../common/idempotency';
import { type Actor, CurrentActor } from '../auth/auth.decorators';
import { LeadsModule } from '../leads/leads.module';
import { IMPORT_FIELDS, MAX_BYTES } from './csv';
import { type ImportInput, LeadImportService } from './lead-import.service';

/** Arquivo do multer em memória (sem @types/multer): nunca vai para disco. */
interface UploadedCsv {
  buffer: Buffer;
}

// multipart: arquivo em `file` OU texto colado em `text` (mesmo limite de 2 MB).
const UPLOAD = FileInterceptor('file', { limits: { fileSize: MAX_BYTES, fieldSize: MAX_BYTES, files: 1, fields: 10 } });

const boolField = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true')
  .optional();
const PreviewBody = z.object({ text: z.string().optional(), has_header: boolField });
const MappingJson = z
  .string()
  .transform((s, ctx) => {
    try {
      return JSON.parse(s) as unknown;
    } catch {
      ctx.addIssue({ code: 'custom', message: 'mapping deve ser JSON' });
      return z.NEVER;
    }
  })
  .pipe(
    z.strictObject(Object.fromEntries(IMPORT_FIELDS.map((f) => [f, z.number().int().min(0).nullable().optional()]))),
  );
const ImportBody = PreviewBody.extend({
  mapping: MappingJson,
  default_segment: z.string().trim().min(1).max(40).optional(),
});

function source(file: UploadedCsv | undefined, text: string | undefined, hasHeader?: boolean): ImportInput {
  if (file?.buffer.byteLength) return { bytes: new Uint8Array(file.buffer), hasHeader };
  if (text?.trim()) return { bytes: text, hasHeader };
  throw new AppError(422, 'CSV_EMPTY', 'Envie o arquivo (file) ou cole o conteúdo (text).');
}

@Controller('leads/imports')
export class LeadImportController {
  constructor(private readonly service: LeadImportService) {}

  /** Lê o CSV e sugere o mapeamento; nada é gravado. sales+ (POST). */
  @Post('preview')
  @HttpCode(200)
  @UseInterceptors(UPLOAD)
  preview(@UploadedFile() file: UploadedCsv | undefined, @Body(zp(PreviewBody)) body: z.infer<typeof PreviewBody>) {
    return this.service.preview(source(file, body.text, body.has_header));
  }

  // Ordem: o upload roda antes da idempotência, que inclui o arquivo no hash do corpo.
  @Post()
  @HttpCode(200)
  @Idempotent()
  @UseInterceptors(UPLOAD)
  import(
    @CurrentActor() actor: Actor,
    @UploadedFile() file: UploadedCsv | undefined,
    @Body(zp(ImportBody)) body: z.infer<typeof ImportBody>,
  ) {
    return this.service.import(
      actor,
      source(file, body.text, body.has_header),
      body.mapping,
      body.default_segment ?? null,
    );
  }
}

@Module({ imports: [LeadsModule], controllers: [LeadImportController], providers: [LeadImportService] })
export class LeadImportModule {}
