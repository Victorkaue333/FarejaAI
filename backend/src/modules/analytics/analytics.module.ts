import { Controller, Get, Inject, Module, Query } from '@nestjs/common';
import { Prisma } from '@fareja/database';
import { z } from 'zod';

import { CursorQuery, zp } from '../../common/http';
import { PRISMA, type Db } from '../../infra/infra.module';
import { LEAD_STATUSES } from '../ai-gateway/ai-schemas';
import { type Actor, CurrentActor } from '../auth/auth.decorators';
import { describeAuditEvent, feedWhere } from './activity-feed';
import { type PeriodParams, PeriodQuery, type PeriodRange, resolvePeriod } from './period';

const DAY = 86_400_000;
const FeedQuery = CursorQuery.extend({ limit: z.coerce.number().int().min(1).max(30).default(10) });

/** Etapas consecutivas do funil (FSM de LeadStatus, docs/contracts/README.md#leadstatus). */
export const FUNNEL = [
  'NEW',
  'RESEARCHED',
  'QUALIFIED',
  'CONTACT_ALLOWED',
  'CONTACTED',
  'REPLIED',
  'INTERESTED',
  'PROPOSAL',
  'WON',
] as const;
const OPPORTUNITY_STAGES = ['INTERESTED', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST'] as const;

/**
 * Limites do período em timestamptz: meia-noite de São Paulo do primeiro dia até a meia-noite seguinte ao
 * último. Todos os agrupamentos por dia usam o mesmo fuso (FR-ANALYTICS-001).
 */
const bounds = (p: PeriodRange) => Prisma.sql`
  bounds AS (
    SELECT (${p.from}::date)::timestamp AT TIME ZONE 'America/Sao_Paulo' AS start_at,
           (${p.to}::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo' AS end_at
  )`;

/** FR-ANALYTICS-001: contagens calculadas agora a partir das linhas reais da organização (nada estimado). */
@Controller('analytics')
export class AnalyticsController {
  constructor(@Inject(PRISMA) private readonly db: Db) {}

  @Get('summary')
  async summary(@CurrentActor() actor: Actor) {
    const organizationId = actor.organizationId;
    const since = new Date(Date.now() - 30 * DAY);
    const [leads, opps, convs, handoffsOpen, msgs, won, suppressions, aiRuns] = await Promise.all([
      this.db.lead.groupBy({ by: ['status'], where: { organizationId }, _count: { _all: true } }),
      this.db.opportunity.groupBy({ by: ['stage'], where: { organizationId }, _count: { _all: true } }),
      this.db.conversation.groupBy({ by: ['state'], where: { organizationId }, _count: { _all: true } }),
      this.db.handoff.count({ where: { organizationId, state: { in: ['PENDING', 'ACCEPTED'] } } }),
      this.db.message.groupBy({
        by: ['direction'],
        where: { organizationId, createdAt: { gte: since } },
        _count: { _all: true },
      }),
      this.db.opportunity.aggregate({ where: { organizationId, stage: 'WON' }, _sum: { expectedValue: true } }),
      this.db.contactSuppression.count({ where: { organizationId, revokedAt: null } }),
      this.db.aiRun.groupBy({
        by: ['status'],
        where: { organizationId, createdAt: { gte: since } },
        _count: { _all: true },
      }),
    ]);
    const by = <K extends string>(rows: ({ _count: { _all: number } } & Record<string, unknown>)[], key: K) =>
      Object.fromEntries(rows.map((r) => [String(r[key]), r._count._all]));
    return {
      generated_at: new Date().toISOString(),
      window_days: 30,
      leads_by_status: by(leads, 'status'),
      opportunities_by_stage: by(opps, 'stage'),
      conversations_by_state: by(convs, 'state'),
      open_handoffs: handoffsOpen,
      messages_last_30d: by(msgs, 'direction'),
      // Soma dos valores informados por humanos nas oportunidades ganhas (moeda não normalizada).
      won_expected_value: won._sum.expectedValue === null ? 0 : Number(won._sum.expectedValue),
      active_suppressions: suppressions,
      ai_runs_last_30d: by(aiRuns, 'status'),
    };
  }

  /**
   * Séries diárias com dias zerados: leads criados, conversas iniciadas e negócios ganhos (oportunidade em
   * WON pela data de closed_at; valor = soma do expected_value informado por humano, moeda não normalizada).
   */
  @Get('timeseries')
  async timeseries(@CurrentActor() actor: Actor, @Query(zp(PeriodQuery)) q: PeriodParams) {
    const p = resolvePeriod(q);
    const org = actor.organizationId;
    const rows = await this.db.$queryRaw<
      { date: string; leads: number; conversations: number; won: number; won_value: number }[]
    >`
      WITH ${bounds(p)},
      days AS (
        SELECT d::date AS day
        FROM generate_series((${p.from}::date)::timestamp, (${p.to}::date)::timestamp, interval '1 day') AS d
      ),
      l AS (
        SELECT (x.created_at AT TIME ZONE 'America/Sao_Paulo')::date AS day, count(*)::int AS n
        FROM prospecting.leads x, bounds b
        WHERE x.organization_id = ${org}::uuid AND x.created_at >= b.start_at AND x.created_at < b.end_at
        GROUP BY 1
      ),
      c AS (
        SELECT (x.created_at AT TIME ZONE 'America/Sao_Paulo')::date AS day, count(*)::int AS n
        FROM messaging.conversations x, bounds b
        WHERE x.organization_id = ${org}::uuid AND x.created_at >= b.start_at AND x.created_at < b.end_at
        GROUP BY 1
      ),
      w AS (
        SELECT (x.closed_at AT TIME ZONE 'America/Sao_Paulo')::date AS day, count(*)::int AS n,
               coalesce(sum(x.expected_value), 0)::float8 AS v
        FROM crm.opportunities x, bounds b
        WHERE x.organization_id = ${org}::uuid AND x.stage = 'WON'
          AND x.closed_at >= b.start_at AND x.closed_at < b.end_at
        GROUP BY 1
      )
      SELECT to_char(days.day, 'YYYY-MM-DD') AS date,
             coalesce(l.n, 0) AS leads, coalesce(c.n, 0) AS conversations,
             coalesce(w.n, 0) AS won, coalesce(w.v, 0) AS won_value
      FROM days
      LEFT JOIN l USING (day) LEFT JOIN c USING (day) LEFT JOIN w USING (day)
      ORDER BY days.day`;
    return {
      period: p,
      series: {
        leads_created: rows.map((r) => ({ date: r.date, count: r.leads })),
        conversations_started: rows.map((r) => ({ date: r.date, count: r.conversations })),
        deals_won: rows.map((r) => ({ date: r.date, count: r.won, value: r.won_value })),
      },
    };
  }

  /**
   * current_stock: foto atual por LeadStatus (não depende do período). conversions: em crm.stage_history
   * (só LEAD_STATUS), leads que entraram em `from` no período e, desses, quantos chegaram a `to` depois da
   * entrada, também no período. Taxa null sem entradas — nunca derivada do estoque atual.
   */
  @Get('funnel')
  async funnel(@CurrentActor() actor: Actor, @Query(zp(PeriodQuery)) q: PeriodParams) {
    const p = resolvePeriod(q);
    const steps = Prisma.join(
      FUNNEL.slice(0, -1).map((from, i) => Prisma.sql`(${i}::int, ${from}::text, ${FUNNEL[i + 1]}::text)`),
    );
    const [current_stock, rows] = await Promise.all([
      this.stock(actor.organizationId),
      this.db.$queryRaw<{ from_status: string; to_status: string; entered: number; advanced: number }[]>`
        WITH ${bounds(p)},
        steps (ord, from_s, to_s) AS (VALUES ${steps}),
        h AS (
          SELECT sh.lead_id, sh.to_value, sh.created_at
          FROM crm.stage_history sh, bounds b
          WHERE sh.organization_id = ${actor.organizationId}::uuid AND sh.kind = 'LEAD_STATUS'
            AND sh.created_at >= b.start_at AND sh.created_at < b.end_at
        ),
        entered AS (
          SELECT s.ord, h.lead_id, min(h.created_at) AS at
          FROM steps s JOIN h ON h.to_value = s.from_s
          GROUP BY s.ord, h.lead_id
        )
        SELECT s.from_s AS from_status, s.to_s AS to_status,
               count(e.lead_id)::int AS entered,
               (count(e.lead_id) FILTER (WHERE EXISTS (
                 SELECT 1 FROM h h2 WHERE h2.lead_id = e.lead_id AND h2.to_value = s.to_s AND h2.created_at >= e.at
               )))::int AS advanced
        FROM steps s LEFT JOIN entered e ON e.ord = s.ord
        GROUP BY s.ord, s.from_s, s.to_s
        ORDER BY s.ord`,
    ]);
    return {
      period: p,
      current_stock,
      conversions: rows.map((r) => ({ ...r, rate: r.entered === 0 ? null : r.advanced / r.entered })),
    };
  }

  /**
   * leads_by_status: estoque atual. opportunities_by_niche: oportunidades criadas no período, por nicho =
   * segmento da busca que importou o lead (dado próprio, não vence) ou, sem ele, o primeiro tipo específico
   * da Google enquanto o conteúdo está no prazo; vencido/ausente → null. proposal_value_by_stage: última
   * proposta não recusada de cada oportunidade, registrada no período, somada por etapa atual e moeda.
   */
  @Get('breakdowns')
  async breakdowns(@CurrentActor() actor: Actor, @Query(zp(PeriodQuery)) q: PeriodParams) {
    const p = resolvePeriod(q);
    const org = actor.organizationId;
    const [leads_by_status, niches, proposals] = await Promise.all([
      this.stock(org),
      this.db.$queryRaw<{ niche: string | null; count: number }[]>`
        WITH ${bounds(p)}
        SELECT coalesce(
                 nullif(btrim(sr.segment), ''),
                 CASE WHEN co.expires_at IS NULL OR co.expires_at > now() OR co.place_id LIKE 'osm:%' THEN (
                   SELECT t FROM unnest(co.types) AS t WHERE t NOT IN ('point_of_interest', 'establishment') LIMIT 1
                 ) END
               ) AS niche,
               count(*)::int AS count
        FROM crm.opportunities o
        CROSS JOIN bounds b
        JOIN prospecting.leads l ON l.id = o.lead_id
        JOIN prospecting.companies co ON co.id = l.company_id
        LEFT JOIN prospecting.search_runs sr ON sr.id = l.imported_from_run_id
        WHERE o.organization_id = ${org}::uuid AND o.created_at >= b.start_at AND o.created_at < b.end_at
        GROUP BY 1
        ORDER BY count DESC, niche NULLS LAST`,
      this.db.$queryRaw<{ stage: string; amount: number; currency: string }[]>`
        WITH ${bounds(p)},
        latest AS (
          SELECT DISTINCT ON (pr.opportunity_id) pr.opportunity_id, pr.amount, pr.currency
          FROM crm.proposals pr, bounds b
          WHERE pr.organization_id = ${org}::uuid AND pr.status <> 'REJECTED'
            AND pr.created_at >= b.start_at AND pr.created_at < b.end_at
          ORDER BY pr.opportunity_id, pr.created_at DESC, pr.id DESC
        )
        SELECT o.stage::text AS stage, sum(latest.amount)::float8 AS amount, latest.currency::text AS currency
        FROM latest JOIN crm.opportunities o ON o.id = latest.opportunity_id
        GROUP BY o.stage, latest.currency`,
    ]);
    const order = (s: string) => OPPORTUNITY_STAGES.indexOf(s as (typeof OPPORTUNITY_STAGES)[number]);
    return {
      period: p,
      leads_by_status,
      opportunities_by_niche: niches,
      proposal_value_by_stage: proposals.sort(
        (a, b) => order(a.stage) - order(b.stage) || a.currency.localeCompare(b.currency),
      ),
    };
  }

  /** Atividades recentes da organização (audit_log traduzido em frases; ver activity-feed.ts). */
  @Get('activities')
  async activities(@CurrentActor() actor: Actor, @Query(zp(FeedQuery)) q: z.infer<typeof FeedQuery>) {
    const rows = await this.db.auditLog.findMany({
      where: feedWhere(actor.organizationId),
      include: { actor: { select: { displayName: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      take: q.limit + 1,
    });
    const page = rows.slice(0, q.limit);
    const items = page.flatMap((r) => {
      const d = describeAuditEvent(
        r.action,
        (r.payload ?? {}) as Record<string, unknown>,
        r.actor?.displayName ?? null,
      );
      return d ? [{ id: r.id, ...d, created_at: r.createdAt.toISOString() }] : [];
    });
    return { items, next_cursor: rows.length > q.limit ? (page.at(-1)?.id ?? null) : null };
  }

  /** Estoque atual por LeadStatus, todos os status na ordem da FSM (zerados quando vazios). */
  private async stock(organizationId: string) {
    const rows = await this.db.lead.groupBy({ by: ['status'], where: { organizationId }, _count: { _all: true } });
    return LEAD_STATUSES.map((status) => ({
      status,
      count: rows.find((r) => r.status === status)?._count._all ?? 0,
    }));
  }
}

@Module({ controllers: [AnalyticsController] })
export class AnalyticsModule {}
