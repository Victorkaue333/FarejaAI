import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Post,
  Put,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { OrganizationBrand } from '@fareja/database';
import { z } from 'zod';

import { AppError, notFound } from '../../common/errors';
import { zp } from '../../common/http';
import { PRISMA, type Db } from '../../infra/infra.module';
import { AuditService } from '../audit/audit.module';
import { type Actor, CurrentActor, MinRole } from '../auth/auth.decorators';
import { type BrandData, renderLogoProbe } from './pdf';

/** Marca e dados de emissão (FR-ADMIN-004): tudo no banco (logo em bytea), nada em nuvem. */
export const LOGO_MAX_BYTES = 1024 * 1024;
export const DEFAULT_COLOR = '#1F6F5C';

const opt = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null)
    .nullable()
    .optional();
/**
 * Concorrência otimista (opcional por compatibilidade): `updated_at` que o cliente leu. Divergiu → 409
 * (outra pessoa salvou antes); `null` = o cliente leu "ainda sem registro".
 */
export const ExpectedUpdatedAtZ = z.iso.datetime({ offset: true }).nullable().optional();
export const isStaleWrite = (current: Date | null | undefined, expected: string | null | undefined) =>
  expected !== undefined &&
  (current?.toISOString() ?? null) !== (expected === null ? null : new Date(expected).toISOString());
export const staleWrite = () =>
  new AppError(
    409,
    'STALE_WRITE',
    'Outra pessoa salvou antes de você: recarregue para ver a versão atual e tente de novo.',
  );

export const BrandBody = z.strictObject({
  expected_updated_at: ExpectedUpdatedAtZ,
  legal_name: opt(200),
  trade_name: opt(120),
  tax_id: z
    .string()
    .transform((v) => v.replace(/\D/g, ''))
    .pipe(z.union([z.literal(''), z.string().regex(/^(\d{11}|\d{14})$/, 'CPF (11) ou CNPJ (14 dígitos)')]))
    .transform((v) => v || null)
    .nullable()
    .optional(),
  city: opt(80),
  state: z
    .union([z.literal(''), z.string().regex(/^[A-Za-z]{2}$/)])
    .transform((v) => (v ? v.toUpperCase() : null))
    .nullable()
    .optional(),
  email: z
    .union([z.literal(''), z.email().max(200)])
    .transform((v) => v || null)
    .nullable()
    .optional(),
  whatsapp: opt(40),
  website: z
    .union([z.literal(''), z.url({ protocol: /^https?$/ }).max(2048)])
    .transform((v) => v || null)
    .nullable()
    .optional(),
  pix_key: opt(140),
  primary_color: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .transform((v) => v.toUpperCase())
    .optional(),
});

/** PNG e JPEG pela assinatura do arquivo (não pelo nome nem pelo Content-Type do cliente). SVG não: pode ter script. */
export function logoMime(buf: Buffer): 'image/png' | 'image/jpeg' | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  return null;
}

const view = (b: OrganizationBrand | null) => ({
  legal_name: b?.legalName ?? null,
  trade_name: b?.tradeName ?? null,
  tax_id: b?.taxId ?? null,
  city: b?.city ?? null,
  state: b?.state ?? null,
  email: b?.email ?? null,
  whatsapp: b?.whatsapp ?? null,
  website: b?.website ?? null,
  pix_key: b?.pixKey ?? null,
  primary_color: b?.primaryColor ?? DEFAULT_COLOR,
  logo_data_url: b?.logo && b.logoMime ? `data:${b.logoMime};base64,${Buffer.from(b.logo).toString('base64')}` : null,
  updated_at: b?.updatedAt.toISOString() ?? null,
});

@Injectable()
export class BrandService {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  async get(actor: Actor) {
    return view(await this.db.organizationBrand.findUnique({ where: { organizationId: actor.organizationId } }));
  }

  /** Marca para o PDF; sem cadastro, o nome comercial (ou o nome) da organização. */
  async data(organizationId: string): Promise<BrandData> {
    const [b, org] = await Promise.all([
      this.db.organizationBrand.findUnique({ where: { organizationId } }),
      this.db.organization.findUnique({ where: { id: organizationId } }),
    ]);
    if (!org) throw notFound('Organização');
    return {
      legal_name: b?.legalName ?? null,
      trade_name: b?.tradeName ?? org.commercialName ?? org.name,
      tax_id: b?.taxId ?? null,
      city: b?.city ?? null,
      state: b?.state ?? null,
      email: b?.email ?? null,
      whatsapp: b?.whatsapp ?? null,
      website: b?.website ?? org.website ?? null,
      pix_key: b?.pixKey ?? null,
      primary_color: b?.primaryColor ?? DEFAULT_COLOR,
      logo: b?.logo && b.logoMime ? { mime: b.logoMime, data: Buffer.from(b.logo) } : null,
    };
  }

  async put(actor: Actor, { expected_updated_at: expected, ...body }: z.infer<typeof BrandBody>) {
    const data = {
      ...(body.legal_name !== undefined && { legalName: body.legal_name }),
      ...(body.trade_name !== undefined && { tradeName: body.trade_name }),
      ...(body.tax_id !== undefined && { taxId: body.tax_id }),
      ...(body.city !== undefined && { city: body.city }),
      ...(body.state !== undefined && { state: body.state }),
      ...(body.email !== undefined && { email: body.email }),
      ...(body.whatsapp !== undefined && { whatsapp: body.whatsapp }),
      ...(body.website !== undefined && { website: body.website }),
      ...(body.pix_key !== undefined && { pixKey: body.pix_key }),
      ...(body.primary_color !== undefined && { primaryColor: body.primary_color }),
      updatedByUserId: actor.userId,
    };
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM core.organization_brands WHERE organization_id = ${actor.organizationId}::uuid FOR UPDATE`;
      const cur = await tx.organizationBrand.findUnique({
        where: { organizationId: actor.organizationId },
        select: { updatedAt: true },
      });
      if (isStaleWrite(cur?.updatedAt, expected)) throw staleWrite();
      const b = await tx.organizationBrand.upsert({
        where: { organizationId: actor.organizationId },
        create: { organizationId: actor.organizationId, ...data },
        update: data,
      });
      // Só os nomes dos campos: CNPJ, e-mail e Pix são dados da empresa, não vão para a trilha.
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'brand.updated',
        targetType: 'organization_brand',
        targetId: b.id,
        payload: { fields: Object.keys(body).sort() },
      });
      return view(b);
    });
  }

  async putLogo(actor: Actor, file: { buffer: Buffer } | undefined) {
    const buf = file?.buffer;
    if (!buf?.length) throw new AppError(422, 'LOGO_REQUIRED', 'Envie o arquivo do logotipo no campo file.');
    if (buf.length > LOGO_MAX_BYTES) throw new AppError(413, 'LOGO_TOO_LARGE', 'O logotipo pode ter até 1 MB.');
    const mime = logoMime(buf);
    if (!mime) throw new AppError(422, 'LOGO_TYPE_INVALID', 'Use PNG ou JPG.');
    // Garante que o PDF consegue desenhar a imagem (arquivo corrompido falha aqui, não na proposta).
    await renderLogoProbe({ mime, data: buf }).catch(() => {
      throw new AppError(422, 'LOGO_INVALID', 'Não foi possível ler a imagem. Exporte de novo em PNG ou JPG.');
    });
    const logo = new Uint8Array(buf);
    return this.db.$transaction(async (tx) => {
      const b = await tx.organizationBrand.upsert({
        where: { organizationId: actor.organizationId },
        create: { organizationId: actor.organizationId, logo, logoMime: mime, updatedByUserId: actor.userId },
        update: { logo, logoMime: mime, updatedByUserId: actor.userId },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'brand.logo_updated',
        targetType: 'organization_brand',
        targetId: b.id,
        payload: { mime, bytes: buf.length },
      });
      return view(b);
    });
  }
}

/** Arquivo do multer em memória (sem @types/multer): nunca vai para disco. */
const LOGO_UPLOAD = FileInterceptor('file', { limits: { fileSize: LOGO_MAX_BYTES + 1, files: 1, fields: 0 } });

@Controller('settings/brand')
export class BrandController {
  constructor(private readonly brand: BrandService) {}

  @Get()
  get(@CurrentActor() actor: Actor) {
    return this.brand.get(actor);
  }

  @MinRole('admin')
  @Put()
  put(@CurrentActor() actor: Actor, @Body(zp(BrandBody)) body: z.infer<typeof BrandBody>) {
    return this.brand.put(actor, body);
  }

  @MinRole('admin')
  @Post('logo')
  @HttpCode(200)
  @UseInterceptors(LOGO_UPLOAD)
  logo(@CurrentActor() actor: Actor, @UploadedFile() file: { buffer: Buffer } | undefined) {
    return this.brand.putLogo(actor, file);
  }
}
