import { createHash } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { Contract, ContractVersion, Prisma, Proposal } from '@fareja/database';
import { z } from 'zod';

import { AppError, conflict, notFound, unprocessable } from '../../common/errors';
import { logger } from '../../common/logger';
import { PRISMA, type Db, type Tx } from '../../infra/infra.module';
import { AuditService, OutboxService } from '../audit/audit.module';
import type { Actor } from '../auth/auth.decorators';
import { parseCommercialCatalog } from '../conversations/commercial-guardrails';
import { canMoveStage, CrmService } from '../crm/crm.module';
import { BrandService, ExpectedUpdatedAtZ, isStaleWrite, staleWrite } from './brand';
import {
  type ContractEditable,
  ContractEditableZ,
  type ContractFields,
  missingForIssue,
  PartyZ,
  revisionsFrom,
} from './contract';
import { extractIncludes } from './includes';
import { formatBRL, installments, isRecurringPrice, parsePriceText, paymentLabel, totals } from './money';
import { nextDocNumber, yearIn } from './numbering';
import { formatDate, type ProposalPdfData, renderContractPdf, renderProposalPdf } from './pdf';
import { checkProposalLines } from './proposal-rules';

// --- corpos ---

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null)
    .nullable()
    .default(null);
const PaymentZ = z.discriminatedUnion('method', [
  z.strictObject({ method: z.literal('A_VISTA') }),
  z.strictObject({ method: z.literal('ENTRADA_SALDO'), entry_percent: z.number().int().min(1).max(99) }),
  z.strictObject({ method: z.literal('PARCELADO'), installments: z.number().int().min(2).max(12) }),
]);
export const BuildProposalBody = z.strictObject({
  opportunity_id: z.uuid(),
  title: z.string().trim().min(1).max(200).optional(),
  /** Dados do cliente digitados/confirmados por humano; nome padrão = nome confirmado do lead (ADR-04, compl. 2). */
  client: z
    .strictObject({ name: optText(120), contact_name: optText(120), phone: optText(40), email: optText(200) })
    .default({ name: null, contact_name: null, phone: null, email: null }),
  lines: z
    .array(
      z.strictObject({
        service_id: z.string().trim().min(1).max(64).nullable().default(null),
        description: z.string().trim().min(1).max(200),
        includes: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
        lead_time_text: optText(120),
        quantity: z.number().int().min(1).max(99).default(1),
        /** Mensalidade fora do total do projeto; item do catálogo segue o texto de preço ("por mês"). */
        recurring: z.boolean().default(false),
        /** Centavos: do catálogo (validado) ou digitado por humano em item livre. */
        unit_price_cents: z.number().int().min(0).max(10_000_000_00),
      }),
    )
    .min(1)
    .max(20),
  discount_percent: z.number().min(0).max(100).multipleOf(0.01).default(0),
  payment: PaymentZ,
  valid_days: z.number().int().min(1).max(90).default(15),
  notes: optText(2000),
});
export const ProposalStatusBody = z.strictObject({ to: z.enum(['SENT', 'ACCEPTED', 'REJECTED']) });
export const ContractPatchBody = ContractEditableZ.extend({
  contractor: PartyZ.partial(),
  client: PartyZ.partial(),
  expected_updated_at: ExpectedUpdatedAtZ,
}).partial();
export const CancelBody = z.strictObject({ reason: z.string().trim().min(3).max(500) });
export const DocumentsQuery = z.object({
  kind: z.enum(['proposal', 'contract']).optional(),
  status: z.enum(['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'ISSUED', 'SIGNED', 'CANCELLED']).optional(),
  lead_id: z.uuid().optional(),
});

type Details = Omit<ProposalPdfData, 'number' | 'issued_at' | 'valid_until' | 'title' | 'lines'> & {
  valid_days: number;
  catalog_revision: number;
  lines: (ProposalPdfData['lines'][number] & { service_id: string | null })[];
};

const PROPOSAL_MOVES: Record<string, readonly string[]> = { DRAFT: ['SENT'], SENT: ['ACCEPTED', 'REJECTED'] };
const SIGNED_MAX_BYTES = 10 * 1024 * 1024;
/** Itens por tipo na lista de Documentos (sem cursor). */
const LIST_MAX = 200;
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const cents = (d: Prisma.Decimal | number) => Math.round(Number(d) * 100);

/** Texto curto para o WhatsApp: resumo + aviso de que o PDF segue anexo (quem envia é a pessoa). */
export function whatsappMessage(number: string, issuer: string, d: Details, validUntil: Date) {
  return [
    `Olá${d.client.contact_name ? `, ${d.client.contact_name}` : ''}! Segue a proposta ${number} da ${issuer} para ${d.client.name}:`,
    ...d.lines.map(
      (l) => `• ${l.description}: ${formatBRL(l.quantity * l.unit_price_cents)}${l.recurring ? '/mês' : ''}`,
    ),
    ...(d.discount_cents ? [`Desconto: -${formatBRL(d.discount_cents)}`] : []),
    `Total: ${formatBRL(d.total_cents)} (${d.payment_label})`,
    ...(d.monthly_cents ? [`Mensalidade: ${formatBRL(d.monthly_cents)}/mês a partir da publicação`] : []),
    `Válida até ${formatDate(validUntil)}.`,
    'O PDF com tudo o que está incluído segue em anexo. Qualquer dúvida, é só me chamar por aqui.',
  ].join('\n');
}

const versionView = (v: Pick<ContractVersion, 'version' | 'pdfSha256' | 'issuedAt' | 'issuedByUserId'>) => ({
  version: v.version,
  pdf_sha256: v.pdfSha256,
  issued_at: v.issuedAt.toISOString(),
  issued_by_user_id: v.issuedByUserId,
});

@Injectable()
export class DocumentsService {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly brand: BrandService,
    private readonly crm: CrmService,
  ) {}

  // --- propostas (FR-CRM-004) ---

  /** Serviços do catálogo com preço lido (ou null = humano digita) e o "inclui" do documento de pacotes. */
  async catalogOptions(actor: Actor) {
    const [s, doc] = await Promise.all([
      this.db.appSettings.findUnique({ where: { organizationId: actor.organizationId } }),
      this.db.knowledgeDocument.findFirst({
        where: { organizationId: actor.organizationId, kind: 'SERVICE' },
        orderBy: [{ createdAt: 'desc' }, { version: 'desc' }],
        select: { body: true, title: true },
      }),
    ]);
    const { catalog } = parseCommercialCatalog(s?.serviceCatalog);
    const services = catalog.services.flatMap((x) => (x.service_id ? [{ ...x, service_id: x.service_id }] : []));
    const includes = doc ? extractIncludes(doc.body, services) : {};
    return {
      services: services.map((x) => ({
        service_id: x.service_id,
        name: x.name,
        price_text: x.price_text ?? null,
        unit_price_cents: parsePriceText(x.price_text),
        recurring: isRecurringPrice(x.price_text),
        lead_time_text: x.lead_time_text ?? null,
        includes: includes[x.service_id] ?? [],
      })),
      discount_policy: catalog.discount_policy ?? null,
      includes_source: doc?.title ?? null,
    };
  }

  private async proposalRow(organizationId: string, id: string) {
    const p = await this.db.proposal.findFirst({
      where: { id, organizationId },
      include: { opportunity: { select: { leadId: true } } },
    });
    if (!p) throw notFound('Proposta');
    return p;
  }

  private proposalView(p: Proposal & { opportunity: { leadId: string } }, issuer: string | null) {
    const d = p.details as Details | null;
    return {
      id: p.id,
      number: p.number,
      opportunity_id: p.opportunityId,
      lead_id: p.opportunity.leadId,
      title: p.title,
      status: p.status,
      amount: Number(p.amount),
      currency: p.currency,
      valid_until: p.validUntil?.toISOString() ?? null,
      sent_at: p.sentAt?.toISOString() ?? null,
      created_at: p.createdAt.toISOString(),
      updated_at: p.updatedAt.toISOString(),
      details: d,
      whatsapp_message:
        d && p.number && p.validUntil && issuer ? whatsappMessage(p.number, issuer, d, p.validUntil) : null,
    };
  }

  async buildProposal(actor: Actor, b: z.infer<typeof BuildProposalBody>) {
    const created = await this.db.$transaction(async (tx) => {
      const o = await tx.opportunity.findFirst({
        where: { id: b.opportunity_id, organizationId: actor.organizationId },
        include: { lead: { select: { confirmedName: true } } },
      });
      if (!o) throw notFound('Oportunidade');
      if (o.stage === 'WON' || o.stage === 'LOST')
        throw conflict('OPPORTUNITY_CLOSED', `Oportunidade ${o.stage}: abra outra para nova proposta.`);
      const s = await tx.appSettings.findUnique({ where: { organizationId: actor.organizationId } });
      const { catalog } = parseCommercialCatalog(s?.serviceCatalog);
      const problem = checkProposalLines(catalog, b.lines, b.discount_percent);
      if (problem) throw unprocessable(problem.code, problem.detail);
      const clientName = b.client.name ?? o.lead.confirmedName;
      if (!clientName)
        throw unprocessable('CLIENT_NAME_REQUIRED', 'Confirme o nome do lead ou digite o nome do cliente na proposta.');

      const lines = b.lines.map((l) => {
        const svc = l.service_id ? catalog.services.find((x) => x.service_id === l.service_id) : undefined;
        return svc ? { ...l, recurring: isRecurringPrice(svc.price_text) } : l;
      });
      const t = totals(lines, b.discount_percent);
      const now = new Date();
      const details: Details = {
        client: { ...b.client, name: clientName },
        lines,
        discount_percent: b.discount_percent,
        discount_condition: b.discount_percent > 0 ? (catalog.discount_policy?.condition ?? null) : null,
        ...t,
        payment: b.payment,
        installments: installments(t.total_cents, b.payment),
        payment_label: paymentLabel(t.total_cents, b.payment),
        valid_days: b.valid_days,
        notes: b.notes,
        catalog_revision: (s?.serviceCatalog as { revision?: number } | null)?.revision ?? 0,
      };
      const number = await nextDocNumber(tx, actor.organizationId, 'PROP', yearIn(now));
      const p = await tx.proposal.create({
        data: {
          organizationId: actor.organizationId,
          opportunityId: o.id,
          number,
          title: b.title ?? `Proposta — ${clientName}`,
          amount: t.total_cents / 100,
          currency: 'BRL',
          items: lines.map((l) => ({
            description: l.description,
            amount: (l.quantity * l.unit_price_cents) / 100,
            recurring: l.recurring,
          })),
          details: details as unknown as Prisma.InputJsonValue,
          validUntil: new Date(now.getTime() + b.valid_days * 86_400_000),
          createdByUserId: actor.userId,
        },
        include: { opportunity: { select: { leadId: true } } },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'proposal.created',
        targetType: 'proposal',
        targetId: p.id,
        payload: { opportunity_id: o.id, number, status: p.status, total_cents: t.total_cents, lines: b.lines.length },
      });
      return { p, stage: o.stage };
    });
    // Fluxo atual do CRM: proposta montada leva a oportunidade (e o lead) para PROPOSAL. A proposta já está
    // gravada: falha aqui (ex.: outra proposta simultânea já moveu o estágio) não desfaz nem falha a resposta.
    if (created.stage === 'INTERESTED')
      await this.crm
        .moveStage(actor, created.p.opportunityId, { to: 'PROPOSAL', reason: `proposta ${created.p.number}` })
        .catch((err: Error) =>
          logger.event('warn', 'proposal_stage_move_skipped', {
            opportunityId: created.p.opportunityId,
            error: err.message,
          }),
        );
    return this.proposalView(created.p, (await this.brand.data(actor.organizationId)).trade_name);
  }

  async getProposal(actor: Actor, id: string) {
    const p = await this.proposalRow(actor.organizationId, id);
    return this.proposalView(p, (await this.brand.data(actor.organizationId)).trade_name);
  }

  /** PDF desenhado na hora a partir do snapshot da proposta e da marca atual. */
  async proposalPdf(actor: Actor, id: string) {
    const p = await this.proposalRow(actor.organizationId, id);
    if (!p.number || !p.details || !p.validUntil)
      throw conflict('PROPOSAL_NOT_BUILT', 'Proposta registrada só com valor: monte a proposta para gerar o PDF.');
    const pdf = await renderProposalPdf(
      {
        ...(p.details as Details),
        number: p.number,
        issued_at: p.createdAt,
        valid_until: p.validUntil,
        title: p.title,
      },
      await this.brand.data(actor.organizationId),
    );
    return { pdf, filename: `${p.number}.pdf` };
  }

  async setProposalStatus(actor: Actor, id: string, to: 'SENT' | 'ACCEPTED' | 'REJECTED') {
    const p = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM crm.proposals WHERE id = ${id}::uuid AND organization_id = ${actor.organizationId}::uuid FOR UPDATE`;
      const cur = await tx.proposal.findFirst({ where: { id, organizationId: actor.organizationId } });
      if (!cur) throw notFound('Proposta');
      if (!PROPOSAL_MOVES[cur.status]?.includes(to))
        throw conflict('PROPOSAL_STATUS_INVALID', `Proposta ${cur.status} não pode ir para ${to}.`);
      const now = new Date();
      if (to === 'ACCEPTED' && cur.validUntil && cur.validUntil < now)
        throw conflict('PROPOSAL_EXPIRED', 'Proposta vencida: monte uma nova antes de registrar o aceite.');
      // Validade conta do envio, não da montagem: rascunho parado não chega ao cliente já vencido.
      const validDays = (cur.details as { valid_days?: number } | null)?.valid_days;
      const updated = await tx.proposal.update({
        where: { id },
        data: {
          status: to,
          ...(to === 'SENT' && {
            sentAt: now,
            ...(validDays ? { validUntil: new Date(now.getTime() + validDays * 86_400_000) } : {}),
          }),
        },
        include: { opportunity: { select: { leadId: true } } },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'proposal.status_changed',
        targetType: 'proposal',
        targetId: id,
        payload: { number: cur.number, from: cur.status, to },
      });
      if (to !== 'SENT') await this.moveOpportunityFor(actor, tx, cur.opportunityId, id, cur.number, to);
      // Alerta ao dono (alerts module): proposta aceita.
      if (to === 'ACCEPTED')
        await this.outbox.emit(tx, {
          organizationId: actor.organizationId,
          eventType: 'proposal.accepted',
          aggregateType: 'proposal',
          aggregateId: id,
          payload: { lead_id: updated.opportunity.leadId, opportunity_id: cur.opportunityId },
          idempotencyKey: `proposal.accepted:${id}`,
        });
      return updated;
    });
    return this.proposalView(p, (await this.brand.data(actor.organizationId)).trade_name);
  }

  /**
   * "A proposta move o card" (pedido do dono, 2026-11-20): ação humana na proposta é a regra determinística.
   * Recusada → oportunidade LOST (PROPOSAL_REJECTED), salvo se houver outra proposta viva na mesma oportunidade;
   * aceita → NEGOTIATION (o fluxo atual não trata aceite como ganho). Mesma transação da proposta: se o movimento
   * falhar, a proposta não muda e o clique pode ser refeito. Lead segue a FSM pelo moveStage do CRM.
   */
  private async moveOpportunityFor(
    actor: Actor,
    tx: Tx,
    opportunityId: string,
    proposalId: string,
    number: string | null,
    to: 'ACCEPTED' | 'REJECTED',
  ) {
    const o = await tx.opportunity.findUnique({ where: { id: opportunityId }, include: { lead: true } });
    if (!o || o.lead.status === 'OPTED_OUT') return;
    const target = to === 'ACCEPTED' ? 'NEGOTIATION' : 'LOST';
    if (!canMoveStage(o.stage, target)) return;
    if (
      to === 'REJECTED' &&
      (await tx.proposal.count({
        where: { opportunityId, id: { not: proposalId }, status: { in: ['DRAFT', 'SENT', 'ACCEPTED'] } },
      })) > 0
    )
      return;
    const label = number ? `proposta ${number}` : 'proposta';
    await this.crm.moveStage(
      actor,
      o.id,
      to === 'ACCEPTED'
        ? { to: 'NEGOTIATION', reason: `${label} aceita` }
        : { to: 'LOST', reason: `${label} recusada pelo cliente`, lost_reason: 'PROPOSAL_REJECTED' },
      tx,
    );
  }

  // --- contratos (FR-CRM-005) ---

  private contractView(c: Omit<Contract, 'signedPdf'>, versions: Parameters<typeof versionView>[0][]) {
    return {
      id: c.id,
      number: c.number,
      proposal_id: c.proposalId,
      opportunity_id: c.opportunityId,
      lead_id: c.leadId,
      status: c.status,
      fields: c.fields as unknown as ContractFields,
      current_version: c.currentVersion,
      versions: versions.map(versionView),
      signed_pdf_sha256: c.signedPdfSha256,
      signed_at: c.signedAt?.toISOString() ?? null,
      cancelled_at: c.cancelledAt?.toISOString() ?? null,
      cancel_reason: c.cancelReason,
      created_at: c.createdAt.toISOString(),
      updated_at: c.updatedAt.toISOString(),
    };
  }

  /** Contrato sem os PDFs (blobs nunca entram em listas nem no JSON). */
  private async contractRow(db: Db | Tx, organizationId: string, id: string) {
    const c = await db.contract.findFirst({
      where: { id, organizationId },
      omit: { signedPdf: true },
      include: {
        versions: {
          select: { version: true, pdfSha256: true, issuedAt: true, issuedByUserId: true },
          orderBy: { version: 'asc' },
        },
      },
    });
    if (!c) throw notFound('Contrato');
    return c;
  }

  private async lockContract(tx: Tx, actor: Actor, id: string) {
    await tx.$queryRaw`SELECT id FROM crm.contracts WHERE id = ${id}::uuid AND organization_id = ${actor.organizationId}::uuid FOR UPDATE`;
    return this.contractRow(tx, actor.organizationId, id);
  }

  async createContract(actor: Actor, proposalId: string) {
    const brand = await this.brand.data(actor.organizationId);
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM crm.proposals WHERE id = ${proposalId}::uuid AND organization_id = ${actor.organizationId}::uuid FOR UPDATE`;
      const p = await tx.proposal.findFirst({
        where: { id: proposalId, organizationId: actor.organizationId },
        include: { opportunity: { select: { leadId: true } } },
      });
      if (!p) throw notFound('Proposta');
      if (p.status !== 'ACCEPTED' || !p.details)
        throw conflict('PROPOSAL_NOT_ACCEPTED', 'O contrato sai de uma proposta montada e aceita.');
      const open = await tx.contract.findFirst({
        where: { proposalId, status: { not: 'CANCELLED' } },
        select: { id: true, number: true },
      });
      if (open) throw conflict('CONTRACT_EXISTS', `A proposta já tem o contrato ${open.number} (${open.id}).`);
      const d = p.details as Details;
      const scope = d.lines.flatMap((l) => (l.includes.length ? l.includes : [l.description]));
      const maintenance = d.lines.find((l) => l.recurring);
      const fields: ContractFields = {
        contractor: {
          name: brand.legal_name ?? brand.trade_name ?? '',
          tax_id: brand.tax_id,
          address: null,
          city: brand.city,
          state: brand.state,
          email: brand.email,
          phone: brand.whatsapp,
          representative: null,
        },
        client: {
          name: d.client.name,
          tax_id: null,
          address: null,
          city: null,
          state: null,
          email: d.client.email,
          phone: d.client.phone,
          representative: d.client.contact_name,
        },
        object: `criação de ${
          d.lines
            .filter((l) => !l.recurring)
            .map((l) => l.description)
            .join(', ') || d.lines[0]!.description
        }`,
        scope,
        lead_time_text: d.lines.find((l) => l.lead_time_text && !l.recurring)?.lead_time_text ?? '',
        revisions: revisionsFrom(scope),
        maintenance_text: maintenance
          ? `${maintenance.description}, ${formatBRL(maintenance.quantity * maintenance.unit_price_cents)} por mês`
          : null,
        forum_city: brand.city ?? '',
        forum_state: brand.state ?? '',
        extra_clauses: null,
        proposal_number: p.number,
        total_cents: d.total_cents,
        payment: d.payment,
        installments: d.installments,
        payment_label: d.payment_label,
        pix_key: brand.pix_key,
      };
      const number = await nextDocNumber(tx, actor.organizationId, 'CONT', yearIn(new Date()));
      const c = await tx.contract.create({
        data: {
          organizationId: actor.organizationId,
          proposalId,
          opportunityId: p.opportunityId,
          leadId: p.opportunity.leadId,
          number,
          fields: fields as unknown as Prisma.InputJsonValue,
          createdByUserId: actor.userId,
        },
        omit: { signedPdf: true },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'contract.created',
        targetType: 'contract',
        targetId: c.id,
        payload: { number, proposal_id: proposalId, status: c.status },
      });
      return this.contractView(c, []);
    });
  }

  async getContract(actor: Actor, id: string) {
    const c = await this.contractRow(this.db, actor.organizationId, id);
    return this.contractView(c, c.versions);
  }

  /** Edita o rascunho. Em contrato EMITIDO, reabre como RASCUNHO: a versão emitida fica guardada e a próxima emissão é nova versão. */
  async updateContract(
    actor: Actor,
    id: string,
    { expected_updated_at: expected, ...patch }: z.infer<typeof ContractPatchBody>,
  ) {
    return this.db.$transaction(async (tx) => {
      const c = await this.lockContract(tx, actor, id);
      if (isStaleWrite(c.updatedAt, expected)) throw staleWrite();
      if (c.status !== 'DRAFT' && c.status !== 'ISSUED')
        throw conflict('CONTRACT_LOCKED', `Contrato ${c.status} não pode ser alterado.`);
      const cur = c.fields as unknown as ContractFields;
      const merged = ContractEditableZ.safeParse({
        ...pickEditable(cur),
        ...patch,
        ...(patch.contractor && { contractor: { ...cur.contractor, ...patch.contractor } }),
        ...(patch.client && { client: { ...cur.client, ...patch.client } }),
      });
      if (!merged.success) throw unprocessable('VALIDATION_FAILED', merged.error.issues[0]?.message);
      const updated = await tx.contract.update({
        where: { id },
        data: { fields: { ...cur, ...merged.data } as unknown as Prisma.InputJsonValue, status: 'DRAFT' },
        omit: { signedPdf: true },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'contract.updated',
        targetType: 'contract',
        targetId: id,
        payload: {
          number: c.number,
          fields: Object.keys(patch).sort(),
          reopened_from: c.status === 'ISSUED' ? c.currentVersion : null,
        },
      });
      return this.contractView(updated, c.versions);
    });
  }

  /** Emite: desenha o PDF, guarda os bytes e o SHA-256 numa versão imutável. */
  async issueContract(actor: Actor, id: string) {
    const brand = await this.brand.data(actor.organizationId);
    // PDF desenhado FORA da transação (pdfmake pode passar do timeout padrão de 5 s); dentro, sob lock, só confere
    // que o rascunho não mudou desde a leitura e grava.
    const read = await this.contractRow(this.db, actor.organizationId, id);
    if (read.status !== 'DRAFT')
      throw conflict('CONTRACT_STATUS_INVALID', `Contrato ${read.status} não pode ser emitido.`);
    const fields = read.fields as unknown as ContractFields;
    const missing = missingForIssue(fields);
    if (missing.length) throw unprocessable('CONTRACT_INCOMPLETE', `Preencha antes de emitir: ${missing.join(', ')}.`);
    const version = read.currentVersion + 1;
    const issuedAt = new Date();
    const pdf = await renderContractPdf({ number: read.number, version, issued_at: issuedAt, fields }, brand);
    const hash = sha256(pdf);
    return this.db.$transaction(async (tx) => {
      const c = await this.lockContract(tx, actor, id);
      if (
        c.status !== 'DRAFT' ||
        c.currentVersion !== read.currentVersion ||
        c.updatedAt.getTime() !== read.updatedAt.getTime()
      )
        throw conflict('CONTRACT_CHANGED', 'O contrato mudou durante a emissão: confira e emita de novo.');
      const v = await tx.contractVersion.create({
        data: {
          organizationId: actor.organizationId,
          contractId: id,
          version,
          fields: fields as unknown as Prisma.InputJsonValue,
          pdf: new Uint8Array(pdf),
          pdfSha256: hash,
          issuedByUserId: actor.userId,
          issuedAt,
        },
        select: { version: true, pdfSha256: true, issuedAt: true, issuedByUserId: true },
      });
      const updated = await tx.contract.update({
        where: { id },
        data: { status: 'ISSUED', currentVersion: version },
        omit: { signedPdf: true },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'contract.issued',
        targetType: 'contract',
        targetId: id,
        payload: { number: c.number, version, pdf_sha256: hash },
      });
      return this.contractView(updated, [...c.versions, v]);
    });
  }

  /** PDF guardado da versão (padrão: a última emitida). Rascunho sem versão → prévia com marca d'água. */
  async contractPdf(actor: Actor, id: string, version?: number) {
    const c = await this.contractRow(this.db, actor.organizationId, id);
    const n = version ?? (c.status === 'DRAFT' ? 0 : c.currentVersion);
    if (n === 0) {
      const pdf = await renderContractPdf(
        { number: c.number, version: 0, issued_at: new Date(), fields: c.fields as unknown as ContractFields },
        await this.brand.data(actor.organizationId),
      );
      return { pdf, filename: `${c.number}-rascunho.pdf` };
    }
    const v = await this.db.contractVersion.findFirst({
      where: { contractId: id, organizationId: actor.organizationId, version: n },
    });
    if (!v) throw notFound('Versão do contrato');
    return { pdf: Buffer.from(v.pdf), filename: `${c.number}-v${n}.pdf` };
  }

  /** Assinado: PDF assinado pelo cliente opcional (guardado com SHA-256). */
  async signContract(actor: Actor, id: string, file: { buffer: Buffer } | undefined) {
    const buf = file?.buffer?.length ? file.buffer : null;
    if (buf && buf.length > SIGNED_MAX_BYTES)
      throw new AppError(413, 'SIGNED_PDF_TOO_LARGE', 'O PDF assinado pode ter até 10 MB.');
    if (buf && buf.subarray(0, 5).toString('latin1') !== '%PDF-')
      throw unprocessable('SIGNED_PDF_INVALID', 'Envie o contrato assinado em PDF.');
    return this.db.$transaction(async (tx) => {
      const c = await this.lockContract(tx, actor, id);
      if (c.status !== 'ISSUED')
        throw conflict('CONTRACT_STATUS_INVALID', `Só contrato emitido vira assinado (atual: ${c.status}).`);
      const hash = buf ? sha256(buf) : null;
      const updated = await tx.contract.update({
        where: { id },
        data: {
          status: 'SIGNED',
          signedAt: new Date(),
          ...(buf && { signedPdf: new Uint8Array(buf), signedPdfSha256: hash }),
        },
        omit: { signedPdf: true },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'contract.signed',
        targetType: 'contract',
        targetId: id,
        payload: { number: c.number, version: c.currentVersion, signed_pdf_sha256: hash },
      });
      return this.contractView(updated, c.versions);
    });
  }

  async signedPdf(actor: Actor, id: string) {
    const c = await this.db.contract.findFirst({
      where: { id, organizationId: actor.organizationId },
      select: { number: true, signedPdf: true },
    });
    if (!c?.signedPdf) throw notFound('PDF assinado');
    return { pdf: Buffer.from(c.signedPdf), filename: `${c.number}-assinado.pdf` };
  }

  /** Cancelar nunca apaga: status CANCELADO com motivo; versões emitidas continuam guardadas. */
  async cancelContract(actor: Actor, id: string, reason: string) {
    return this.db.$transaction(async (tx) => {
      const c = await this.lockContract(tx, actor, id);
      if (c.status === 'CANCELLED') throw conflict('CONTRACT_STATUS_INVALID', 'Contrato já cancelado.');
      const updated = await tx.contract.update({
        where: { id },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason },
        omit: { signedPdf: true },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'contract.cancelled',
        targetType: 'contract',
        targetId: id,
        payload: { number: c.number, from: c.status, version: c.currentVersion },
      });
      return this.contractView(updated, c.versions);
    });
  }

  // --- página Documentos (FR-CRM-006) ---

  // shortcut: até 200 de cada tipo, sem cursor; paginar quando uma organização passar disso.
  async list(actor: Actor, q: z.infer<typeof DocumentsQuery>) {
    const org = actor.organizationId;
    const proposalStatus = ['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED'] as const;
    const contractStatus = ['DRAFT', 'ISSUED', 'SIGNED', 'CANCELLED'] as const;
    const wantP = q.kind !== 'contract' && (!q.status || (proposalStatus as readonly string[]).includes(q.status));
    const wantC = q.kind !== 'proposal' && (!q.status || (contractStatus as readonly string[]).includes(q.status));
    const [allProposals, allContracts] = await Promise.all([
      wantP
        ? this.db.proposal.findMany({
            where: {
              organizationId: org,
              ...(q.status && { status: q.status as (typeof proposalStatus)[number] }),
              ...(q.lead_id && { opportunity: { leadId: q.lead_id } }),
            },
            orderBy: { updatedAt: 'desc' },
            take: LIST_MAX + 1,
            include: { opportunity: { select: { leadId: true } } },
          })
        : [],
      wantC
        ? this.db.contract.findMany({
            where: {
              organizationId: org,
              ...(q.status && { status: q.status as (typeof contractStatus)[number] }),
              ...(q.lead_id && { leadId: q.lead_id }),
            },
            orderBy: { updatedAt: 'desc' },
            take: LIST_MAX + 1,
            omit: { signedPdf: true },
          })
        : [],
    ]);
    // Sem cursor: até LIST_MAX por tipo, e `truncated` avisa que há mais (filtre por status ou lead).
    const truncated = allProposals.length > LIST_MAX || allContracts.length > LIST_MAX;
    const proposals = allProposals.slice(0, LIST_MAX);
    const contracts = allContracts.slice(0, LIST_MAX);
    const items = [
      ...proposals.map((p) => ({
        kind: 'proposal' as const,
        id: p.id,
        number: p.number,
        title: p.title,
        status: p.status,
        client_name: (p.details as Details | null)?.client.name ?? null,
        lead_id: p.opportunity.leadId,
        opportunity_id: p.opportunityId,
        proposal_id: p.id,
        amount_cents: cents(p.amount),
        version: null,
        has_signed_pdf: false,
        created_at: p.createdAt.toISOString(),
        updated_at: p.updatedAt.toISOString(),
      })),
      ...contracts.map((c) => {
        const f = c.fields as unknown as ContractFields;
        return {
          kind: 'contract' as const,
          id: c.id,
          number: c.number,
          title: `Contrato — ${f.client.name}`,
          status: c.status,
          client_name: f.client.name,
          lead_id: c.leadId,
          opportunity_id: c.opportunityId,
          proposal_id: c.proposalId,
          amount_cents: f.total_cents,
          version: c.currentVersion,
          has_signed_pdf: c.signedPdfSha256 !== null,
          created_at: c.createdAt.toISOString(),
          updated_at: c.updatedAt.toISOString(),
        };
      }),
    ].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return { items, truncated };
  }
}

const pickEditable = (f: ContractFields): ContractEditable => ({
  contractor: f.contractor,
  client: f.client,
  object: f.object,
  scope: f.scope,
  lead_time_text: f.lead_time_text,
  revisions: f.revisions,
  maintenance_text: f.maintenance_text,
  forum_city: f.forum_city,
  forum_state: f.forum_state,
  extra_clauses: f.extra_clauses,
});
