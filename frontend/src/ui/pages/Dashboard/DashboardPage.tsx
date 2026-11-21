'use client';

import { IdentityHint } from '@/components/app/identity-hint';
import Link from 'next/link';
import { Suspense, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowRight,
  BarChart3,
  ChevronRight,
  CircleDollarSign,
  FileText,
  Filter,
  Flame,
  Handshake,
  KanbanSquare,
  Megaphone,
  MessagesSquare,
  Store,
  Target,
  Users,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { BarList } from '@/components/app/charts/bar-list';
import { FunnelChart } from '@/components/app/charts/funnel-chart';
import { TimeSeriesChart, type TimePoint } from '@/components/app/charts/time-series-chart';
import { InitialsAvatar } from '@/components/app/initials-avatar';
import { KpiCard } from '@/components/app/kpi-card';
import { PageHeader } from '@/components/app/page-header';
import { SectionCard } from '@/components/app/section-card';
import { EmptyState, ErrorState, LoadingSkeleton, QueryState } from '@/components/app/states';
import { LeadStatusBadge } from '@/components/app/status-badge';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { crmHref, stageLabels, type StageFilter } from '@/features/crm/lib/crm-params';
import { useOpportunities } from '@/features/crm/hooks/use-crm';
import type { Timeseries } from '@/features/dashboard/api/analytics';
import {
  useAnalyticsSummary,
  useBreakdowns,
  useFunnel,
  useRecentActivities,
  useTimeseries,
} from '@/features/dashboard/hooks/use-dashboard';
import {
  DEFAULT_PERIOD,
  describePeriod,
  parsePeriod,
  type Period,
  periodSearch,
  shortDate,
} from '@/features/dashboard/lib/period';
import type { RecentActivity } from '@/lib/api/provisional';
import { isMock } from '@/lib/env';
import { formatBRL, formatNumber, formatRelative } from '@/lib/format';
import { leadStatusLabel } from '@/lib/labels';
import { PeriodPicker } from '@/features/dashboard/components/period-picker';

const activityIcons: Record<RecentActivity['kind'], LucideIcon> = {
  PROPOSAL: Handshake,
  CONVERSATION: MessagesSquare,
  LEADS_FOUND: Users,
  HOT: Flame,
  GOAL: Target,
  CRM: KanbanSquare,
  CAMPAIGN: Megaphone,
};

const CLOSED = ['WON', 'LOST', 'OPTED_OUT'];
const FUNNEL = [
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

/** Período global na URL (`?period=`); inválido ou ausente → 7 dias. */
function usePeriod(): [Period, (p: Period) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname() ?? '/dashboard';
  const period = parsePeriod(params) ?? DEFAULT_PERIOD;
  return [period, (p) => router.replace(`${pathname}?${periodSearch(p)}`, { scroll: false })];
}

// --- KPIs ---

const kpiGrid = 'grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-5';

/** Um cartão por consulta: erro de uma rota não esconde os outros indicadores. */
function KpiSlot<T>({
  query,
  children,
}: {
  query: {
    data: T | undefined;
    isPending: boolean;
    isError: boolean;
    error: unknown;
    refetch: () => unknown;
  };
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <Skeleton className="h-32 rounded-xl" />;
  if (query.isError || query.data === undefined)
    return (
      <div className="rounded-xl border border-border bg-card">
        <ErrorState error={query.error} onRetry={() => void query.refetch()} className="py-4" />
      </div>
    );
  return <>{children(query.data)}</>;
}

const sum = (points: { count: number; value?: number | null }[], key: 'count' | 'value') =>
  points.reduce((acc, p) => acc + (p[key] ?? 0), 0);

function KpiRow({ period }: { period: Period }) {
  const summary = useAnalyticsSummary();
  const timeseries = useTimeseries(period);
  const fictitious = isMock();
  const stockKpis: [string, LucideIcon, 'primary' | 'info' | 'attention', string][] = [
    ['leads_found', Users, 'primary', '/crm'],
    ['in_conversation', MessagesSquare, 'info', '/conversas?state=open'],
    ['hot', Flame, 'attention', crmHref({ view: 'opportunities', stage: 'open' })],
  ];
  const wonHref = crmHref({ stage: 'WON', period });
  const scope = describePeriod(period);
  return (
    <section aria-label="Indicadores" className={kpiGrid}>
      {stockKpis.map(([key, icon, tone, href]) => (
        <KpiSlot key={key} query={summary}>
          {(data) => {
            const kpi = data.kpis.find((k) => k.key === key);
            return kpi ? (
              <KpiCard
                label={kpi.label}
                value={formatNumber(kpi.value)}
                icon={icon}
                tone={tone}
                scope="agora"
                href={href}
                fictitious={fictitious}
              />
            ) : null;
          }}
        </KpiSlot>
      ))}
      <KpiSlot query={timeseries}>
        {(data) => (
          <KpiCard
            label="Fechados"
            value={formatNumber(sum(data.series.deals_won, 'count'))}
            icon={Handshake}
            scope={scope}
            href={wonHref}
            fictitious={fictitious}
          />
        )}
      </KpiSlot>
      <KpiSlot query={timeseries}>
        {(data) => (
          <KpiCard
            label="Valor ganho"
            value={formatBRL(sum(data.series.deals_won, 'value'))}
            icon={CircleDollarSign}
            tone="highlight"
            scope={scope}
            href={wonHref}
            fictitious={fictitious}
          />
        )}
      </KpiSlot>
    </section>
  );
}

// --- Desempenho ---

const weekday = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', timeZone: 'UTC' });

/** Dias viram pontos; períodos longos (> 31 dias) são somados por semana para as barras caberem. */
export function toPoints(series: Timeseries['series']): TimePoint[] {
  const days = series.leads_created.map((p, i) => ({
    date: p.date,
    leads: p.count,
    conversations: series.conversations_started[i]?.count ?? 0,
    won: series.deals_won[i]?.count ?? 0,
    value: series.deals_won[i]?.value ?? 0,
  }));
  const size = days.length > 31 ? 7 : 1;
  const out: TimePoint[] = [];
  for (let i = 0; i < days.length; i += size) {
    const chunk = days.slice(i, i + size);
    const first = chunk[0]!;
    const last = chunk[chunk.length - 1]!;
    const total = (k: 'leads' | 'conversations' | 'won' | 'value') =>
      chunk.reduce((a, d) => a + d[k], 0);
    out.push({
      label: shortDate(first.date),
      detail:
        size === 1
          ? `${weekday.format(new Date(`${first.date}T00:00:00Z`))} ${shortDate(first.date)}`
          : `${shortDate(first.date)} a ${shortDate(last.date)}`,
      values: {
        leads: total('leads'),
        conversations: total('conversations'),
        won: total('won'),
        won_value: total('value'),
      },
    });
  }
  return out;
}

function Performance({ period }: { period: Period }) {
  const timeseries = useTimeseries(period);
  return (
    <SectionCard
      title="Desempenho no período"
      description={`Eventos por ${period.period === 'custom' ? 'dia ou semana' : 'dia'} · ${describePeriod(period)}`}
      icon={BarChart3}
      className="xl:col-span-7"
    >
      <QueryState
        query={timeseries}
        loading={<Skeleton className="h-[292px] w-full rounded-lg" />}
        isEmpty={(d) =>
          [d.series.leads_created, d.series.conversations_started, d.series.deals_won].every(
            (s) => sum(s, 'count') === 0,
          )
        }
        empty={
          <EmptyState
            className="h-[292px]"
            title="Nenhum evento no período"
            description="Sem leads criados, conversas iniciadas ou negócios ganhos. Escolha outro período."
          />
        }
      >
        {(data) => (
          <>
            <TimeSeriesChart
              title={`Leads criados, conversas iniciadas e negócios ganhos — ${describePeriod(period)}`}
              points={toPoints(data.series)}
              series={[
                {
                  key: 'leads',
                  label: 'Leads criados',
                  fillClass: 'fill-chart-1',
                  strokeClass: 'stroke-chart-1',
                  swatchClass: 'bg-chart-1',
                },
                {
                  key: 'conversations',
                  label: 'Conversas iniciadas',
                  fillClass: 'fill-chart-2',
                  strokeClass: 'stroke-chart-2',
                  swatchClass: 'bg-chart-2',
                },
                {
                  key: 'won',
                  label: 'Negócios ganhos',
                  fillClass: 'fill-chart-3',
                  strokeClass: 'stroke-chart-3',
                  swatchClass: 'bg-chart-3',
                  dashed: true,
                  format: (p) =>
                    p.values.won
                      ? `${formatNumber(p.values.won ?? 0)} · ${formatBRL(p.values.won_value ?? 0)}`
                      : '0',
                },
              ]}
            />
            <p className="mt-2 text-xs text-muted-foreground">
              Cada série conta um evento diferente (não são as mesmas empresas); não some as barras.
              {isMock() && ' Dados fictícios.'}
            </p>
          </>
        )}
      </QueryState>
    </SectionCard>
  );
}

// --- Funil ---

function SalesFunnel({ period }: { period: Period }) {
  const funnel = useFunnel(period);
  return (
    <SectionCard
      title="Funil de vendas"
      description="Etapas do CRM: quantos estão em cada uma agora e quanto avançou no período"
      icon={Filter}
      className="xl:col-span-5"
    >
      <QueryState query={funnel} loading={<LoadingSkeleton rows={9} className="p-0" />}>
        {(data) => {
          const count = (s: string) => data.current_stock.find((r) => r.status === s)?.count ?? 0;
          return (
            <>
              <FunnelChart
                periodLabel={describePeriod(period)}
                stages={FUNNEL.map((s) => ({
                  key: s,
                  label: leadStatusLabel[s],
                  count: count(s),
                  href: crmHref({ status: s }),
                }))}
                steps={FUNNEL.slice(0, -1).map((s) =>
                  data.conversions.find((c) => c.from_status === s),
                )}
              />
              <p className="mt-3 text-xs text-muted-foreground">
                Fora do funil agora:{' '}
                <Link
                  href={crmHref({ status: 'LOST' })}
                  className="text-link underline underline-offset-2"
                >
                  {formatNumber(count('LOST'))} perdidos
                </Link>{' '}
                ·{' '}
                <Link
                  href={crmHref({ view: 'table', status: 'OPTED_OUT' })}
                  className="text-link underline underline-offset-2"
                >
                  {formatNumber(count('OPTED_OUT'))} descadastrados
                </Link>
                {isMock() && ' · Dados fictícios'}
              </p>
            </>
          );
        }}
      </QueryState>
    </SectionCard>
  );
}

// --- Distribuições e metas ---

const stageName: Record<string, string> = {
  INTERESTED: 'Interesse',
  PROPOSAL: 'Proposta',
  NEGOTIATION: 'Negociação',
  WON: 'Ganha',
  LOST: 'Perdida',
};
const money = (amount: number, currency: string) =>
  currency === 'BRL'
    ? formatBRL(amount)
    : new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(amount);

function Breakdowns({ period }: { period: Period }) {
  const breakdowns = useBreakdowns(period);
  const loading = <LoadingSkeleton rows={4} className="p-0" />;
  return (
    <>
      <SectionCard
        title="Oportunidades por nicho"
        description={`Abertas ${describePeriod(period)}`}
        icon={Store}
        className="xl:col-span-4"
      >
        <QueryState
          query={breakdowns}
          loading={loading}
          isEmpty={(d) => d.opportunities_by_niche.length === 0}
          empty={<EmptyState title="Nenhuma oportunidade aberta no período" />}
        >
          {(data) => (
            <>
              <BarList
                label="Oportunidades por nicho"
                items={data.opportunities_by_niche.slice(0, 6).map((r) => ({
                  key: r.niche ?? '__none__',
                  label: r.niche ?? 'Nicho não identificado',
                  muted: r.niche === null,
                  value: r.count,
                  display: formatNumber(r.count),
                }))}
              />
              <p className="mt-3 text-xs text-muted-foreground">
                Nicho = segmento da busca que trouxe o lead; sem ele, a categoria da Google enquanto
                o dado está no prazo.
              </p>
            </>
          )}
        </QueryState>
      </SectionCard>
      <SectionCard
        title="Valor de propostas por etapa"
        description={`Última proposta de cada oportunidade · ${describePeriod(period)}`}
        icon={FileText}
        className="xl:col-span-4"
      >
        <QueryState
          query={breakdowns}
          loading={loading}
          isEmpty={(d) => d.proposal_value_by_stage.length === 0}
          empty={<EmptyState title="Nenhuma proposta registrada no período" />}
        >
          {(data) => (
            <BarList
              label="Valor de propostas por etapa"
              barClass="bg-chart-2"
              items={data.proposal_value_by_stage.map((r) => ({
                key: `${r.stage}-${r.currency}`,
                label: stageName[r.stage] ?? r.stage,
                value: r.amount,
                display: money(r.amount, r.currency),
              }))}
            />
          )}
        </QueryState>
      </SectionCard>
    </>
  );
}

function Goals() {
  const summary = useAnalyticsSummary();
  return (
    <SectionCard
      title="Metas da semana"
      description="Acompanhe suas metas de prospecção"
      icon={Target}
      className="lg:col-span-2 xl:col-span-4"
    >
      <QueryState
        query={summary}
        isEmpty={(d) => d.goals.length === 0}
        empty={<EmptyState title="Nenhuma meta definida" />}
      >
        {(data) => (
          <ul className="flex flex-col gap-4">
            {data.goals.map((goal) => {
              const pct = Math.round((goal.current / Math.max(1, goal.target)) * 100);
              return (
                <li key={goal.key} className="rounded-lg border border-border bg-subtle p-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="font-medium">{goal.label}</p>
                    <span className="tabular text-sm font-medium">{pct}%</span>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {goal.current} de {goal.target} {goal.unit}
                  </p>
                  <Progress
                    value={Math.min(100, pct)}
                    className="mt-2"
                    aria-label={`${goal.label}: ${pct}%`}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </QueryState>
    </SectionCard>
  );
}

// --- Listas ---

function HotOpportunities() {
  const opportunities = useOpportunities();
  return (
    <SectionCard
      title="Oportunidades quentes"
      description="Empresas com maior potencial de fechamento"
      icon={Flame}
      className="xl:col-span-7"
      bodyClassName="px-2 pb-2 pt-3"
      action={
        <Link
          href={crmHref({ view: 'opportunities', stage: 'open' satisfies StageFilter })}
          className="inline-flex items-center gap-1 text-sm font-medium text-link underline underline-offset-4"
        >
          Ver todas{' '}
          <span className="sr-only">as oportunidades {stageLabels.open.toLowerCase()}</span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      }
    >
      <QueryState
        query={opportunities}
        isEmpty={(d) => d.every((o) => CLOSED.includes(o.lead.status))}
        empty={
          <EmptyState
            title="Nenhuma oportunidade aberta"
            description="Envie empresas da Prospecção para o CRM"
          />
        }
      >
        {(data) => (
          <ul>
            {data
              .filter((o) => !CLOSED.includes(o.lead.status))
              .sort(
                (a, b) =>
                  (b.value_amount ?? 0) - (a.value_amount ?? 0) || b.lead.score - a.lead.score,
              )
              .slice(0, 5)
              .map((o) => (
                <li key={o.id}>
                  <Link
                    href={`/crm?lead=${o.lead_id}`}
                    className="flex items-center gap-3 rounded-lg px-3 py-2 transition-colors hover:bg-accent"
                  >
                    <InitialsAvatar name={o.lead.company_name} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{o.lead.company_name}</span>
                      <IdentityHint
                        source={o.lead.identity_source}
                        simulated={o.lead.contact_simulated}
                      />
                      <span className="block truncate text-sm text-muted-foreground">
                        {o.lead.niche}
                      </span>
                    </span>
                    <LeadStatusBadge status={o.lead.status} className="hidden sm:inline-flex" />
                    <span className="tabular w-24 text-right text-sm font-medium">
                      {o.value_amount ? (
                        formatBRL(o.value_amount)
                      ) : (
                        <span className="font-normal text-muted-foreground">sem proposta</span>
                      )}
                    </span>
                    <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                  </Link>
                </li>
              ))}
          </ul>
        )}
      </QueryState>
    </SectionCard>
  );
}

function Activities() {
  const activities = useRecentActivities();
  return (
    <SectionCard
      title="Atividades recentes"
      description="Últimas ações na sua conta"
      icon={Zap}
      className="xl:col-span-5"
      bodyClassName="px-5 pb-3 pt-3"
    >
      <QueryState
        query={activities}
        isEmpty={(d) => d.length === 0}
        empty={<EmptyState title="Sem atividades recentes" />}
      >
        {(data) => (
          <ul className="divide-y divide-border">
            {data.map((a) => {
              const Icon = activityIcons[a.kind];
              return (
                <li key={a.id} className="flex items-start gap-3 py-3">
                  <Icon
                    className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{a.title}</p>
                    <p className="text-sm text-muted-foreground">{a.detail}</p>
                  </div>
                  <time dateTime={a.created_at} className="shrink-0 text-xs text-muted-foreground">
                    {formatRelative(a.created_at)}
                  </time>
                </li>
              );
            })}
          </ul>
        )}
      </QueryState>
    </SectionCard>
  );
}

function DashboardContent() {
  const [period, setPeriod] = usePeriod();
  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Visão geral da sua prospecção, conversas e vendas com a Fareja.AI"
        actions={
          // key: voltar/avançar no navegador recria o seletor com o período da URL
          <PeriodPicker
            key={periodSearch(period)}
            value={period}
            onChange={(p) => setPeriod(p ?? DEFAULT_PERIOD)}
          />
        }
      />
      <KpiRow period={period} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Performance period={period} />
        <SalesFunnel period={period} />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-12">
        <Breakdowns period={period} />
        <Goals />
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <HotOpportunities />
        <Activities />
      </div>
    </>
  );
}

export function DashboardPage() {
  return (
    <Suspense fallback={<LoadingSkeleton rows={8} />}>
      <DashboardContent />
    </Suspense>
  );
}
