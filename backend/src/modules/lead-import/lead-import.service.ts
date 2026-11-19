import { createHash } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@fareja/database';

import { AppError, conflict, unprocessable } from '../../common/errors';
import { logger } from '../../common/logger';
import { PRISMA, type Db, type Tx } from '../../infra/infra.module';
import { AuditService } from '../audit/audit.module';
import type { Actor } from '../auth/auth.decorators';
import { LeadsService } from '../leads/leads.service';
import { exclusionFor, resolveIdentity, scoreV1 } from '../prospecting/prospecting.rules';
import { CsvError, IMPORT_FIELDS, type Mapping, type ParsedCsv, readCsv, SAMPLE_ROWS, suggestMapping } from './csv';
import { type ImportRow, importNote, inFileKeys, type InvalidReason, rowToImport } from './lead-import.rules';

export const CSV_SOURCE = 'csv_import';
/** Lote interrompido (erro ou processo morto) pode ser retomado depois deste prazo. */
const STALE_MS = 15 * 60_000;

export interface ImportInput {
  bytes: Uint8Array | string;
  hasHeader?: boolean;
}

type Outcome = 'duplicate' | 'review' | 'suppressed' | 'invalid';
export interface ReportRow {
  line: number;
  outcome: Outcome;
  reason: InvalidReason | string;
  /** Lead já existente (duplicata/revisão). */
  existing_lead_id?: string | null;
  /** Primeira linha do arquivo com a mesma empresa. */
  first_line?: number;
}
export interface ImportReport {
  import_id: string;
  replayed: boolean;
  total_rows: number;
  counts: { created: number; duplicates: number; review: number; suppressed: number; invalid: number };
  rows: ReportRow[];
}

const lock = (tx: Tx, key: string) =>
  tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;

const MATCH_INCLUDE = (importId: string) =>
  ({
    lead: { select: { id: true, status: true, lostReason: true } },
    leadSources: { where: { leadImportId: importId }, select: { id: true }, take: 1 },
  }) satisfies Prisma.CompanyInclude;
type Matched = Prisma.CompanyGetPayload<{ include: ReturnType<typeof MATCH_INCLUDE> }>;

/**
 * Importação de leads por CSV (FR-LEAD-006). Dados do próprio usuário (fonte `csv_import`): sem prazo de
 * retenção da Places e sem permissão de contato — o lead entra NEW e o contato segue exigindo
 * CONTACT_ALLOWED + permissão registrada. O arquivo nunca é gravado; o lote guarda só impressão digital e
 * relatório sem dado pessoal.
 */
@Injectable()
export class LeadImportService {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    private readonly leads: LeadsService,
    private readonly audit: AuditService,
  ) {}

  private parse(input: ImportInput): ParsedCsv {
    try {
      return readCsv(input.bytes, input.hasHeader);
    } catch (err) {
      if (err instanceof CsvError) throw new AppError(err.code === 'CSV_TOO_LARGE' ? 413 : 422, err.code, err.message);
      throw err;
    }
  }

  /** Nada é gravado: colunas, amostra e mapeamento sugerido. */
  preview(input: ImportInput) {
    const csv = this.parse(input);
    return {
      encoding: csv.encoding,
      delimiter: csv.delimiter === '\t' ? 'tab' : csv.delimiter,
      has_header: csv.hasHeader,
      columns: csv.columns.map((name, index) => ({ index, name })),
      sample_rows: csv.rows.slice(0, SAMPLE_ROWS).map((r) => ({ line: r.line, cells: r.cells })),
      total_rows: csv.rows.length,
      suggested_mapping: csv.hasHeader ? suggestMapping(csv.columns) : suggestMapping([]),
    };
  }

  async import(actor: Actor, input: ImportInput, mapping: Mapping, defaultSegment: string | null) {
    const csv = this.parse(input);
    const width = csv.columns.length;
    for (const f of IMPORT_FIELDS) {
      const i = mapping[f];
      if (i != null && i >= width) throw unprocessable('MAPPING_INVALID', `Coluna ${i} não existe no arquivo.`);
    }
    if (mapping.name == null) throw unprocessable('MAPPING_NAME_REQUIRED', 'Mapeie a coluna do nome da empresa.');

    const fingerprint = createHash('sha256')
      .update(typeof input.bytes === 'string' ? Buffer.from(input.bytes, 'utf8') : input.bytes)
      .update(JSON.stringify([IMPORT_FIELDS.map((f) => mapping[f] ?? null), csv.hasHeader, defaultSegment]))
      .digest('hex');
    const batch = await this.openBatch(actor, fingerprint, csv.rows.length);
    if ('report' in batch) return batch.report;
    const importId = batch.id;

    const counts = { created: 0, duplicates: 0, review: 0, suppressed: 0, invalid: 0 };
    const rows: ReportRow[] = [];
    const push = (r: ReportRow) => {
      rows.push(r);
      counts[r.outcome === 'duplicate' ? 'duplicates' : r.outcome]++;
    };

    const parsed = csv.rows.map((r) => rowToImport(r, mapping));
    const valid = parsed.flatMap((p) => (p.ok ? [p.row] : []));
    const suppressedContacts = await this.suppressedContacts(
      actor.organizationId,
      valid.flatMap((r) => [r.phone, r.email].filter((v): v is string => Boolean(v))),
      valid.flatMap((r) => (r.phone ? [r.phone] : [])),
    );
    const seen = new Map<string, number>();
    let line = 0;
    try {
      for (const p of parsed) {
        if (!p.ok) {
          push({ line: p.line, outcome: 'invalid', reason: p.reason });
          continue;
        }
        const r = p.row;
        line = r.line;
        const keys = inFileKeys(r);
        const first = keys.map((k) => seen.get(k)).find((v) => v !== undefined);
        if (first !== undefined) {
          push({ line: r.line, outcome: 'duplicate', reason: 'DUPLICATE_IN_FILE', first_line: first });
          continue;
        }
        for (const k of keys) seen.set(k, r.line);
        if ((r.phone && suppressedContacts.has(r.phone)) || (r.email && suppressedContacts.has(r.email))) {
          push({ line: r.line, outcome: 'suppressed', reason: 'SUPPRESSED_CONTACT' });
          continue;
        }
        const res = await this.importRow(actor, importId, r, defaultSegment);
        if (res === 'created') counts.created++;
        else push(res);
      }
    } catch (err) {
      // Sem dado da linha no log: só lote e número da linha.
      logger.event('error', 'lead_import_failed', { importId, line, error: err as Error });
      await this.db.leadImport.update({ where: { id: importId }, data: { report: { failed: true } } });
      throw err;
    }

    const report: ImportReport = { import_id: importId, replayed: false, total_rows: csv.rows.length, counts, rows };
    await this.db.$transaction(async (tx) => {
      await tx.leadImport.update({
        where: { id: importId },
        data: { report: report as unknown as Prisma.InputJsonValue, completedAt: new Date() },
      });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'leads.import.completed',
        targetType: 'lead_import',
        targetId: importId,
        payload: { total_rows: csv.rows.length, ...counts },
      });
    });
    return report;
  }

  /**
   * Lote por impressão digital (arquivo + mapeamento + segmento): o mesmo envio devolve o relatório já
   * gravado; em andamento → 409; interrompido (falha ou > 15 min) → retomado com o mesmo id.
   */
  private async openBatch(
    actor: Actor,
    fingerprint: string,
    rowCount: number,
  ): Promise<{ id: string } | { report: ImportReport }> {
    const { count } = await this.db.leadImport.createMany({
      data: [{ organizationId: actor.organizationId, createdByUserId: actor.userId, fingerprint, rowCount }],
      skipDuplicates: true,
    });
    const batch = await this.db.leadImport.findUniqueOrThrow({
      where: { organizationId_fingerprint: { organizationId: actor.organizationId, fingerprint } },
    });
    if (count === 1) return { id: batch.id };
    if (batch.completedAt) return { report: { ...(batch.report as unknown as ImportReport), replayed: true } };
    const failed = (batch.report as { failed?: boolean } | null)?.failed === true;
    if (!failed && Date.now() - batch.createdAt.getTime() < STALE_MS)
      throw conflict('IMPORT_IN_PROGRESS', 'Este arquivo já está sendo importado.');
    // Retomada: reserva de novo (corrida entre duas retomadas → uma só passa).
    const { count: taken } = await this.db.leadImport.updateMany({
      where: { id: batch.id, completedAt: null, createdAt: batch.createdAt },
      data: { createdAt: new Date(), report: Prisma.DbNull },
    });
    if (taken === 0) throw conflict('IMPORT_IN_PROGRESS', 'Este arquivo já está sendo importado.');
    return { id: batch.id };
  }

  /**
   * Contatos que não podem virar lead: supressão ativa do contato (telefone E.164 ou e-mail, qualquer canal)
   * e telefone de empresa já marcada como não contatar (supressão da empresa/lead, lead OPTED_OUT ou
   * DO_NOT_CONTACT) — o opt-out pelo CRM grava a supressão na empresa, sem o número.
   */
  private async suppressedContacts(organizationId: string, contacts: string[], phones: string[]) {
    const hit = new Set<string>();
    const chunks = <T>(xs: T[]) =>
      Array.from({ length: Math.ceil(xs.length / 1000) }, (_, i) => xs.slice(i * 1000, i * 1000 + 1000));
    for (const chunk of chunks([...new Set(contacts)])) {
      const rows = await this.db.contactSuppression.findMany({
        where: { organizationId, revokedAt: null, normalizedContact: { in: chunk } },
        select: { normalizedContact: true },
      });
      for (const r of rows) if (r.normalizedContact) hit.add(r.normalizedContact);
    }
    const active = { some: { revokedAt: null } };
    for (const chunk of chunks([...new Set(phones)])) {
      const rows = await this.db.company.findMany({
        where: {
          organizationId,
          normalizedPhone: { in: chunk },
          OR: [
            { prospectingStatus: 'DO_NOT_CONTACT' },
            { suppressions: active },
            { lead: { status: 'OPTED_OUT' } },
            { lead: { suppressions: active } },
          ],
        },
        select: { normalizedPhone: true },
      });
      for (const r of rows) if (r.normalizedPhone) hit.add(r.normalizedPhone);
    }
    return hit;
  }

  private async companySuppressed(tx: Tx, organizationId: string, c: Matched) {
    const or: Prisma.ContactSuppressionWhereInput[] = [{ companyId: c.id }];
    if (c.lead) or.push({ leadId: c.lead.id });
    if (c.normalizedPhone) or.push({ normalizedContact: c.normalizedPhone });
    return Boolean(
      await tx.contactSuppression.findFirst({
        where: { organizationId, revokedAt: null, OR: or },
        select: { id: true },
      }),
    );
  }

  /**
   * Uma linha válida, em transação curta com os mesmos locks da prospecção. Regra global (FR-LEAD-005):
   * place_id/CNPJ (alta) = mesma empresa; domínio+telefone (média) e nome+endereço (baixa) nunca unificam —
   * a linha vai para "revisão" sem gravar nada, com o lead suspeito no relatório.
   */
  private importRow(actor: Actor, importId: string, r: ImportRow, segment: string | null) {
    const org = actor.organizationId;
    return this.db.$transaction(async (tx): Promise<'created' | ReportRow> => {
      if (r.placeId) await lock(tx, `place:${org}:${r.placeId}`);
      if (r.cnpj) await lock(tx, `cnpj:${org}:${r.cnpj}`);
      if (r.nak) await lock(tx, `nak:${org}:${r.nak}`);
      const include = MATCH_INCLUDE(importId);
      const byPlaceId = r.placeId
        ? await tx.company.findUnique({
            where: { organizationId_placeId: { organizationId: org, placeId: r.placeId } },
            include,
          })
        : null;
      const byCnpj = r.cnpj
        ? await tx.company.findUnique({
            where: { organizationId_cnpj: { organizationId: org, cnpj: r.cnpj } },
            include,
          })
        : null;
      const byDomainPhone =
        r.domain && r.phone
          ? await tx.company.findFirst({
              where: { organizationId: org, normalizedDomain: r.domain, normalizedPhone: r.phone },
              include,
              orderBy: { createdAt: 'asc' },
            })
          : null;
      const suspects = r.nak
        ? await tx.company.findMany({
            where: { organizationId: org, normalizedNameAddressKey: r.nak },
            include,
            orderBy: { createdAt: 'asc' },
            take: 20,
          })
        : [];
      const byNameAddress = suspects.find((s) => s.lead || s.prospectingStatus !== 'NEW') ?? suspects[0] ?? null;
      const id = resolveIdentity<Matched>({ byPlaceId, byCnpj, byDomainPhone, byNameAddress });
      const m = id.matched;

      // Retomada de lote interrompido: a empresa já veio desta mesma importação.
      if (m && m.leadSources.length > 0) return 'created';
      if (!m && !r.nak && r.phone) {
        // Linha sem chave de identidade (só nome + telefone): procura no próprio lote.
        const same = await tx.company.findFirst({
          where: {
            organizationId: org,
            normalizedPhone: r.phone,
            displayName: r.name,
            leadSources: { some: { leadImportId: importId } },
          },
          select: { id: true },
        });
        if (same) return 'created';
      }
      if (m && (await this.companySuppressed(tx, org, m)))
        return {
          line: r.line,
          outcome: 'suppressed',
          reason: 'SUPPRESSED_COMPANY',
          existing_lead_id: m.lead?.id ?? null,
        };
      if (m && !id.sameCompany)
        return { line: r.line, outcome: 'review', reason: `MATCH_${id.method}`, existing_lead_id: m.lead?.id ?? null };
      if (m) {
        const exclusion = exclusionFor({ prospectingStatus: m.prospectingStatus, lead: m.lead, suppressed: false });
        if (exclusion)
          return { line: r.line, outcome: 'duplicate', reason: exclusion, existing_lead_id: m.lead?.id ?? null };
      }

      // Empresa nova (dado do usuário: sem expires_at, fora da retenção da Places) ou a já existente sem lead.
      const companyId = m?.id ?? (await this.createCompany(tx, org, r, segment));
      const { lead } = await this.leads.createFromCompany(
        { organizationId: org, companyId, actorUserId: actor.userId, tags: segment ? [segment] : [] },
        tx,
      );
      if (!m) {
        // Nome trazido pelo próprio usuário vira a identidade do lead (não é nome da Google).
        await tx.lead.update({
          where: { id: lead.id },
          data: { confirmedName: r.name, confirmedNameByUserId: actor.userId, confirmedNameAt: new Date() },
        });
      }
      await tx.leadSource.create({
        data: {
          organizationId: org,
          companyId,
          leadImportId: importId,
          source: CSV_SOURCE,
          placeId: r.placeId,
          fieldsRequested: [],
          fetchedAt: new Date(),
          expiresAt: null,
        },
      });
      const note = importNote(r);
      if (note)
        await tx.note.create({
          data: { organizationId: org, leadId: lead.id, authorUserId: actor.userId, body: note },
        });
      return 'created';
    });
  }

  private async createCompany(tx: Tx, organizationId: string, r: ImportRow, segment: string | null) {
    const s = scoreV1({
      details: null,
      signals: { hasWebsite: r.hasWebsite, websiteIsSocialOnly: r.websiteIsSocialOnly, websiteReachable: null },
    });
    const category = r.category ?? segment;
    const c = await tx.company.create({
      data: {
        organizationId,
        placeId: r.placeId,
        cnpj: r.cnpj,
        normalizedDomain: r.domain,
        normalizedPhone: r.phone,
        normalizedNameAddressKey: r.nak,
        displayName: r.name,
        formattedAddress: r.address,
        types: category ? [category.slice(0, 80)] : [],
        websiteUri: r.websiteUri,
        nationalPhoneNumber: r.phoneRaw?.slice(0, 40) ?? null,
        hasWebsite: r.hasWebsite,
        websiteIsSocialOnly: r.websiteIsSocialOnly,
        hasPhone: Boolean(r.phone),
        score: s.score,
        scoreBreakdown: s.breakdown as unknown as Prisma.InputJsonValue,
        rulesVersion: s.rulesVersion,
      },
      select: { id: true },
    });
    return c.id;
  }
}
