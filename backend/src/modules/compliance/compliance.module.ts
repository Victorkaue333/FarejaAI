import { Body, Controller, Get, Global, Inject, Injectable, Module, Post, Query, Res } from '@nestjs/common';
import type { Channel, ConversationState, ContactSuppression } from '@fareja/database';
import type { Response } from 'express';
import { z } from 'zod';

import { notFound, unprocessable } from '../../common/errors';
import { CursorQuery, zp } from '../../common/http';
import { PRISMA, type Db, type Tx } from '../../infra/infra.module';
import { AuditService } from '../audit/audit.module';
import { type Actor, CurrentActor } from '../auth/auth.decorators';
import { evaluateContactPolicy, type PolicyResult } from './contact-policy';
import { hasValidPermission, isSuppressed, normalizeContact } from './suppression';

const CHANNELS = ['SIMULATED', 'WHATSAPP', 'EMAIL', 'PHONE'] as const;

export interface ContactRequest {
  organizationId: string;
  leadId: string;
  channel: Channel;
  contactAddress?: string | null;
  kind: 'AUTOMATIC' | 'HUMAN';
  conversationState?: ConversationState;
}

/** Porta única da política de contato: todo caminho de envio (humano, automático, gateway) passa aqui. */
@Injectable()
export class ContactPolicyService {
  constructor(@Inject(PRISMA) private readonly db: Db) {}

  async canContact(r: ContactRequest, tx: Tx = this.db): Promise<PolicyResult> {
    const lead = await tx.lead.findFirst({ where: { id: r.leadId, organizationId: r.organizationId } });
    if (!lead) return { allowed: false, code: 'LEAD_NOT_CONTACTABLE', detail: 'Lead não encontrado.' };
    const [suppressed, permission] = await Promise.all([
      isSuppressed(tx, r.organizationId, {
        companyId: lead.companyId,
        leadId: lead.id,
        channel: r.channel,
        contact: r.contactAddress,
      }),
      hasValidPermission(tx, r.organizationId, lead.id, r.channel),
    ]);
    return evaluateContactPolicy({
      kind: r.kind,
      channel: r.channel,
      leadStatus: lead.status,
      suppressed,
      hasValidPermission: permission,
      conversationState: r.conversationState,
    });
  }
}

const PermissionBody = z.object({
  lead_id: z.uuid(),
  channel: z.enum(CHANNELS),
  contact: z.string().trim().min(3).max(320),
  legal_basis: z.enum(['CONSENT', 'LEGITIMATE_INTEREST', 'CONTRACT']),
  evidence: z.string().trim().min(3).max(2000),
  evidence_type: z.string().trim().max(80).optional(),
  valid_until: z.iso.datetime().optional(),
  /** Revogar = novo registro REVOKED (tabela append-only). */
  status: z.enum(['GRANTED', 'REVOKED']).default('GRANTED'),
});
const SuppressionBody = z
  .object({
    lead_id: z.uuid().optional(),
    company_id: z.uuid().optional(),
    channel: z.enum(CHANNELS).optional(),
    contact: z.string().trim().min(3).max(320).optional(),
    reason: z.string().trim().max(500).optional(),
    source: z.enum(['CONTACT_REQUEST', 'USER_ACTION']).default('USER_ACTION'),
  })
  .refine(
    (b) => (b.channel && b.contact) || b.lead_id || b.company_id,
    'informe channel+contact, lead_id ou company_id',
  )
  .refine((b) => Boolean(b.channel) === Boolean(b.contact), 'channel e contact andam juntos');

const suppressionView = (s: ContactSuppression) => ({
  id: s.id,
  channel: s.channel,
  normalized_contact: s.normalizedContact,
  company_id: s.companyId,
  lead_id: s.leadId,
  source: s.source,
  reason: s.reason,
  created_by_user_id: s.createdByUserId,
  revoked_at: s.revokedAt?.toISOString() ?? null,
  created_at: s.createdAt.toISOString(),
});

@Controller('compliance')
export class ComplianceController {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  /** FR-COMP-001: autorização com evidência e base legal. */
  @Post('permissions')
  async recordPermission(@CurrentActor() actor: Actor, @Body(zp(PermissionBody)) b: z.infer<typeof PermissionBody>) {
    return this.db.$transaction(async (tx) => {
      const lead = await tx.lead.findFirst({ where: { id: b.lead_id, organizationId: actor.organizationId } });
      if (!lead) throw notFound('Lead');
      const p = await tx.contactPermission.create({
        data: {
          organizationId: actor.organizationId,
          leadId: lead.id,
          channel: b.channel,
          normalizedContact: normalizeContact(b.channel, b.contact),
          status: b.status,
          legalBasis: b.legal_basis,
          evidence: b.evidence,
          evidenceType: b.evidence_type ?? null,
          recordedByUserId: actor.userId,
          validUntil: b.valid_until ? new Date(b.valid_until) : null,
        },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: b.status === 'GRANTED' ? 'contact_permission.granted' : 'contact_permission.revoked',
        targetType: 'contact_permission',
        targetId: p.id,
        payload: { lead_id: lead.id, channel: b.channel, legal_basis: b.legal_basis },
      });
      return {
        id: p.id,
        lead_id: p.leadId,
        channel: p.channel,
        normalized_contact: p.normalizedContact,
        status: p.status,
        legal_basis: p.legalBasis,
        evidence_type: p.evidenceType,
        valid_until: p.validUntil?.toISOString() ?? null,
        created_at: p.createdAt.toISOString(),
      };
    });
  }

  @Get('suppressions')
  async listSuppressions(@CurrentActor() actor: Actor, @Query(zp(CursorQuery)) q: z.infer<typeof CursorQuery>) {
    const rows = await this.db.contactSuppression.findMany({
      where: { organizationId: actor.organizationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      take: q.limit + 1,
    });
    const items = rows.slice(0, q.limit);
    return {
      items: items.map(suppressionView),
      next_cursor: rows.length > q.limit ? (items.at(-1)?.id ?? null) : null,
    };
  }

  /** FR-COMP-002: opt-out permanente; não existe DELETE. Supressão já ativa → 200 com a existente. */
  @Post('suppressions')
  async createSuppression(
    @CurrentActor() actor: Actor,
    @Body(zp(SuppressionBody)) b: z.infer<typeof SuppressionBody>,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.db.$transaction(async (tx) => {
      let companyId = b.company_id ?? null;
      let leadId: string | null = null;
      if (b.lead_id) {
        const lead = await tx.lead.findFirst({ where: { id: b.lead_id, organizationId: actor.organizationId } });
        if (!lead) throw notFound('Lead');
        if (companyId && companyId !== lead.companyId)
          throw unprocessable('VALIDATION_FAILED', 'lead_id e company_id divergentes.');
        companyId = lead.companyId;
        leadId = lead.id;
      } else if (
        companyId &&
        !(await tx.company.findFirst({ where: { id: companyId, organizationId: actor.organizationId } }))
      ) {
        throw notFound('Empresa');
      }
      const contact = b.channel && b.contact ? normalizeContact(b.channel, b.contact) : null;
      const existing = await tx.contactSuppression.findFirst({
        where: {
          organizationId: actor.organizationId,
          revokedAt: null,
          ...(contact ? { channel: b.channel, normalizedContact: contact } : { companyId, normalizedContact: null }),
        },
      });
      if (existing) {
        res.status(200);
        return suppressionView(existing);
      }
      const s = await tx.contactSuppression.create({
        data: {
          organizationId: actor.organizationId,
          channel: b.channel ?? null,
          normalizedContact: contact,
          companyId,
          leadId,
          source: b.source,
          reason: b.reason ?? null,
          createdByUserId: actor.userId,
        },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'contact_suppression.created',
        targetType: 'contact_suppression',
        targetId: s.id,
        payload: {
          company_id: companyId,
          lead_id: leadId,
          channel: b.channel ?? null,
          scope: contact ? 'contact' : 'company',
        },
      });
      return suppressionView(s);
    });
  }
}

@Global()
@Module({ controllers: [ComplianceController], providers: [ContactPolicyService], exports: [ContactPolicyService] })
export class ComplianceModule {}
