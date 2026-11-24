'use client';

import { IdentityHint } from '@/components/app/identity-hint';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  Briefcase,
  CircleDollarSign,
  Handshake,
  KanbanSquare,
  Search,
  Table2,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { columnHelper, DataTable, type DataTableColumn } from '@/components/app/data-table';
import { InitialsAvatar } from '@/components/app/initials-avatar';
import { KpiCard } from '@/components/app/kpi-card';
import { PageHeader } from '@/components/app/page-header';
import { ScoreBadge } from '@/components/app/score-badge';
import { EmptyState, ErrorState, LoadingSkeleton, TruncatedNote } from '@/components/app/states';
import { LeadStatusBadge, Pill } from '@/components/app/status-badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useLeads, useOpportunities, useTransitionLead } from '@/features/crm/hooks/use-crm';
import {
  type CrmFilters,
  type CrmOpportunity,
  type CrmView,
  crmSearch,
  matchesStage,
  OPPORTUNITY_STAGES,
  opportunityInPeriod,
  opportunityStageOf,
  parseCrmParams,
  type StageFilter,
  stageLabels,
} from '@/features/crm/lib/crm-params';
import { PeriodPicker } from '@/features/dashboard/components/period-picker';
import { describePeriod, inPeriod, periodSearch } from '@/features/dashboard/lib/period';
import { LEAD_STATUSES, type LeadStatus } from '@/lib/api/contracts';
import { describeError } from '@/lib/api/errors';
import type { Lead } from '@/lib/api/provisional';
import { isMock } from '@/lib/env';
import { formatBRL, formatDateTime, formatNumber, formatRelative } from '@/lib/format';
import { leadStatusLabel } from '@/lib/labels';
import { BulkBar, SelectionProvider, SelectLeadCell } from './sections/BulkActions';
import { ImportCsvDialog } from './sections/ImportCsvDialog';
import { Kanban } from './sections/Kanban';
import { LeadDrawer } from './sections/LeadDrawer';
import { MoveMenu } from './sections/MoveMenu';
import { NameReviewBadge } from './sections/NameReview';

const ALL = '__all__';
const OPEN_DEALS: LeadStatus[] = ['INTERESTED', 'PROPOSAL'];
const h = columnHelper<Lead>();
const oh = columnHelper<CrmOpportunity>();
// Abaixo de 640 px os ícones saem: com eles as três abas estouravam o cartão em 375 px.
const viewClass =
  'px-3 max-sm:[&_svg]:hidden data-[state=on]:bg-primary data-[state=on]:text-primary-foreground';

function CRMContent() {
  const router = useRouter();
  const pathname = usePathname() ?? '/crm';
  const params = useSearchParams();
  // Filtros vivem na URL: link do Dashboard, voltar/avançar e recarregar restauram a mesma tela.
  const filters = parseCrmParams(params);
  const { view: mode, status, tag, stage, period, lead: openLeadId } = filters;

  const leads = useLeads();
  const opportunities = useOpportunities();
  const transition = useTransitionLead();
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const selection = {
    selected,
    toggle: (id: string) =>
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
  };

  // Filtros atuais num ref: as colunas memorizadas não guardam filtros velhos e não são recriadas
  // a cada mudança de URL (recriar remontava a linha da tabela e o foco não voltava ao fechar o drawer).
  const filtersRef = useRef(filters);
  useEffect(() => {
    filtersRef.current = filters;
  });
  const setFilters = (patch: Partial<CrmFilters>) => {
    const q = crmSearch({ ...filtersRef.current, ...patch });
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
  };
  const setOpenLead = (id: string | null) => setFilters({ lead: id });
  const setMode = (view: CrmView) =>
    setFilters({ view, stage: view === 'opportunities' ? stage : null });
  const hasFilters = !!(status || tag || stage || period);

  const move = (lead: Lead, to: LeadStatus, reason?: string) => {
    setNotice(null);
    transition.mutate(
      { leadId: lead.id, to, reason },
      {
        onSuccess: () =>
          setNotice({
            kind: 'ok',
            text: `${lead.company_name} movido para ${leadStatusLabel[to]}.`,
          }),
        onError: (error) =>
          setNotice({
            kind: 'error',
            text: `Não foi possível mover ${lead.company_name} para ${leadStatusLabel[to]}: ${describeError(error)}`,
          }),
      },
    );
  };

  const all = useMemo(() => leads.data ?? [], [leads.data]);
  const tags = useMemo(() => [...new Set(all.flatMap((l) => l.tags))].sort(), [all]);
  const matchesLead = (l: Lead, q: string) =>
    (!status || l.status === status) &&
    (!tag || l.tags.includes(tag)) &&
    (!q || l.company_name.toLowerCase().includes(q) || l.niche.toLowerCase().includes(q));
  const query = search.trim().toLowerCase();
  // Filtro em memória: a lista do CRM já vem inteira (fetchAll), algumas centenas de linhas no máximo.
  const visible = all.filter(
    (l) => matchesLead(l, query) && (!period || inPeriod(l.updated_at, period)),
  );

  const opps = useMemo(() => opportunities.data ?? [], [opportunities.data]);
  const visibleOpps = opps.filter(
    (o) => matchesLead(o.lead, query) && matchesStage(o, stage) && opportunityInPeriod(o, period),
  );
  const isOppView = mode === 'opportunities';
  const current = isOppView ? opportunities : leads;
  const shownCount = isOppView ? visibleOpps.length : visible.length;
  const totalCount = isOppView ? opps.length : all.length;
  const openLead = all.find((l) => l.id === openLeadId) ?? null;
  const openOpportunity = opps.find((o) => o.lead_id === openLeadId) ?? null;

  const columns = useMemo<DataTableColumn<Lead>[]>(
    () => [
      h.display({
        id: 'select',
        header: () => <span className="sr-only">Selecionar</span>,
        cell: (info) => <SelectLeadCell lead={info.row.original} />,
      }),
      h.accessor('company_name', {
        header: 'Empresa',
        sortFn: 'text',
        cell: (info) => (
          <button
            type="button"
            onClick={() => setOpenLead(info.row.original.id)}
            className="flex items-center gap-3 text-left"
          >
            <InitialsAvatar name={info.getValue()} className="size-8" />
            <span>
              <span className="block font-medium hover:underline">{info.getValue()}</span>
              <IdentityHint
                source={info.row.original.identity_source}
                simulated={info.row.original.contact_simulated}
              />
              {info.row.original.name_review_required && (
                <span className="mt-0.5 block">
                  <NameReviewBadge />
                </span>
              )}
              <span className="block text-xs text-muted-foreground">{info.row.original.niche}</span>
            </span>
          </button>
        ),
      }),
      h.accessor('status', {
        header: 'Status',
        sortFn: 'text',
        cell: (info) => <LeadStatusBadge status={info.getValue()} />,
      }),
      h.accessor('score', {
        header: 'Score',
        sortFn: 'basic',
        cell: (info) => (
          <ScoreBadge
            score={info.getValue()}
            breakdown={info.row.original.score_breakdown}
            rulesVersion={info.row.original.rules_version}
          />
        ),
      }),
      h.accessor('city', { header: 'Cidade', sortFn: 'text' }),
      h.display({
        id: 'owner',
        header: 'Responsável',
        cell: (info) => info.row.original.owner_name ?? '—',
      }),
      h.display({
        id: 'tags',
        header: 'Tags',
        cell: (info) => (
          <span className="flex flex-wrap gap-1">
            {info.row.original.tags.map((t) => (
              <Pill key={t}>{t}</Pill>
            ))}
          </span>
        ),
      }),
      h.accessor('updated_at', {
        header: 'Atualizado',
        sortFn: 'text',
        cell: (info) => formatRelative(info.getValue()),
      }),
      h.display({
        id: 'actions',
        header: () => <span className="sr-only">Ações</span>,
        cell: (info) => (
          <MoveMenu
            lead={info.row.original}
            disabled={transition.isPending}
            onMove={(to, r) => move(info.row.original, to, r)}
          />
        ),
      }),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- move/setOpenLead leem os filtros pelo filtersRef
    [transition.isPending],
  );

  const oppColumns = useMemo<DataTableColumn<CrmOpportunity>[]>(
    () => [
      oh.display({
        id: 'company',
        header: 'Empresa',
        cell: (info) => (
          <button
            type="button"
            onClick={() => setOpenLead(info.row.original.lead_id)}
            className="flex items-center gap-3 text-left"
          >
            <InitialsAvatar name={info.row.original.lead.company_name} className="size-8" />
            <span>
              <span className="block font-medium hover:underline">
                {info.row.original.lead.company_name}
              </span>
              <span className="block text-xs text-muted-foreground">
                {info.row.original.lead.niche}
              </span>
            </span>
          </button>
        ),
      }),
      oh.accessor('title', { header: 'Oportunidade', sortFn: 'text' }),
      oh.display({
        id: 'stage',
        header: 'Estágio',
        cell: (info) => {
          const s = opportunityStageOf(info.row.original);
          return (
            <Pill tone={s === 'WON' ? 'success' : s === 'LOST' ? 'danger' : 'neutral'}>
              {stageLabels[s]}
            </Pill>
          );
        },
      }),
      oh.display({
        id: 'next',
        header: 'Próxima ação',
        cell: (info) => {
          const n = info.row.original.next_action;
          return n ? (
            <span>
              {n.label}
              <span className="block text-xs text-muted-foreground">
                {formatDateTime(n.due_at)}
              </span>
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          );
        },
      }),
      oh.display({
        id: 'contact',
        header: 'Último contato',
        cell: (info) =>
          info.row.original.last_contact_at
            ? formatRelative(info.row.original.last_contact_at)
            : '—',
      }),
      oh.accessor('value_amount', {
        header: 'Valor',
        sortFn: 'basic',
        cell: (info) => {
          const v = info.getValue();
          return v ? (
            <span className="tabular font-medium">{formatBRL(v)}</span>
          ) : (
            <span className="text-muted-foreground">sem proposta</span>
          );
        },
      }),
      oh.display({
        id: 'when',
        header: 'Fechada / atualizada',
        cell: (info) => {
          const o = info.row.original;
          return o.closed_at
            ? `Fechada ${formatRelative(o.closed_at)}`
            : formatRelative(o.lead.updated_at);
        },
      }),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setOpenLead lê os filtros pelo filtersRef
    [],
  );

  const activeCount = all.filter((l) => !['WON', 'LOST', 'OPTED_OUT'].includes(l.status)).length;
  const dealCount = all.filter((l) => OPEN_DEALS.includes(l.status)).length;
  const advanced = all.filter(
    (l) =>
      LEAD_STATUSES.indexOf(l.status) >= LEAD_STATUSES.indexOf('CONTACTED') &&
      l.status !== 'OPTED_OUT',
  ).length;
  const pipeline = opps
    .filter((o) => OPEN_DEALS.includes(o.lead.status))
    .reduce((sum, o) => sum + (o.value_amount ?? 0), 0);

  return (
    <>
      <PageHeader
        title="CRM"
        description="Organize leads, negociações e clientes em um funil único"
        actions={<ImportCsvDialog />}
      />
      <TruncatedNote list={leads.data} />

      {leads.data && (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          <KpiCard
            label="Leads ativos"
            value={formatNumber(activeCount)}
            scope="agora"
            icon={Users}
            fictitious={isMock()}
          />
          <KpiCard
            label="Em negociação"
            value={formatNumber(dealCount)}
            scope="agora"
            icon={Handshake}
            tone="info"
            fictitious={isMock()}
          />
          <KpiCard
            label="Taxa de avanço (contatados+)"
            value={`${all.length ? Math.round((advanced / all.length) * 100) : 0}%`}
            icon={TrendingUp}
            tone="attention"
            fictitious={isMock()}
          />
          <KpiCard
            label="Propostas em aberto"
            value={formatBRL(pipeline)}
            scope="agora"
            icon={CircleDollarSign}
            tone="highlight"
            fictitious={isMock()}
          />
        </div>
      )}

      <section
        aria-label="Funil e filtros"
        className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-card"
      >
        <div className="flex flex-wrap items-end gap-3">
          <ToggleGroup
            type="single"
            value={mode}
            onValueChange={(v) => v && setMode(v as CrmView)}
            aria-label="Modo de visualização"
            className="rounded-lg border border-border-strong p-0.5"
          >
            <ToggleGroupItem value="kanban" className={viewClass}>
              <KanbanSquare aria-hidden="true" /> Kanban
            </ToggleGroupItem>
            <ToggleGroupItem value="table" className={viewClass}>
              <Table2 aria-hidden="true" /> Tabela
            </ToggleGroupItem>
            <ToggleGroupItem value="opportunities" className={viewClass}>
              <Briefcase aria-hidden="true" /> Oportunidades
            </ToggleGroupItem>
          </ToggleGroup>
          <div className="flex min-w-48 flex-1 flex-col gap-1">
            <Label htmlFor="crm-search">Buscar no CRM</Label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                id="crm-search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-8"
                placeholder="Empresa ou nicho"
              />
            </div>
          </div>
          {/* Celular: Status e Tag dividem a linha; a partir de sm voltam à largura fixa */}
          <div className="flex min-w-36 flex-1 flex-col gap-1 sm:flex-none">
            <Label htmlFor="crm-status">Status do lead</Label>
            <Select
              value={status ?? ALL}
              onValueChange={(v) => setFilters({ status: v === ALL ? null : (v as LeadStatus) })}
            >
              <SelectTrigger id="crm-status" className="w-full sm:w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Todos os status</SelectItem>
                {LEAD_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {leadStatusLabel[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {isOppView && (
            <div className="flex flex-col gap-1">
              <Label htmlFor="crm-stage">Estágio da oportunidade</Label>
              <Select
                value={stage ?? ALL}
                onValueChange={(v) => setFilters({ stage: v === ALL ? null : (v as StageFilter) })}
              >
                <SelectTrigger id="crm-stage" className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Todos os estágios</SelectItem>
                  {(['open', ...OPPORTUNITY_STAGES] as StageFilter[]).map((s) => (
                    <SelectItem key={s} value={s}>
                      {stageLabels[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="flex min-w-36 flex-1 flex-col gap-1 sm:flex-none">
            <Label htmlFor="crm-tag">Tag</Label>
            <Select
              value={tag ?? ALL}
              onValueChange={(v) => setFilters({ tag: v === ALL ? null : v })}
            >
              <SelectTrigger id="crm-tag" className="w-full sm:w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Todas as tags</SelectItem>
                {(tag && !tags.includes(tag) ? [...tags, tag] : tags).map((t) => (
                  <SelectItem key={t} value={t}>
                    {t}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <PeriodPicker
            key={period ? periodSearch(period) : 'all'}
            value={period}
            onChange={(p) => setFilters({ period: p })}
            allowAll
            label="Período (oportunidades fechadas pela data de fechamento; demais pela última atualização)"
          />
          <div
            className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
            aria-live="polite"
          >
            <span>
              {formatNumber(shownCount)} de {formatNumber(totalCount)}{' '}
              {isOppView ? 'oportunidades' : 'leads'}
              {period &&
                ` · ${isOppView ? 'fechadas ou atualizadas' : 'atualizados'} ${describePeriod(period)}`}
            </span>
            {hasFilters && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setFilters({ status: null, tag: null, stage: null, period: null })}
              >
                <X aria-hidden="true" /> Limpar filtros
              </Button>
            )}
          </div>
        </div>

        <div aria-live="polite">
          {notice && (
            <p
              role={notice.kind === 'error' ? 'alert' : undefined}
              className={`rounded-lg p-3 text-sm ${notice.kind === 'error' ? 'bg-tint-danger' : 'bg-tint-primary'}`}
            >
              {notice.text}
              {notice.kind === 'error' && (
                <Button
                  variant="link"
                  size="sm"
                  className="ml-1 h-auto p-0"
                  onClick={() => setNotice(null)}
                >
                  Entendi
                </Button>
              )}
            </p>
          )}
        </div>

        {current.isPending ? (
          <LoadingSkeleton rows={6} />
        ) : current.isError ? (
          <ErrorState error={current.error} onRetry={() => void current.refetch()} />
        ) : shownCount === 0 ? (
          <EmptyState
            title={
              totalCount
                ? isOppView
                  ? 'Nenhuma oportunidade com esses filtros'
                  : 'Nenhum lead com esses filtros'
                : isOppView
                  ? 'Nenhuma oportunidade ainda'
                  : 'Nenhum lead ainda'
            }
            description={
              totalCount
                ? 'Limpe a busca ou os filtros.'
                : 'Envie empresas da Prospecção para o CRM.'
            }
          />
        ) : isOppView ? (
          <div className="-mx-4">
            <DataTable
              columns={oppColumns}
              data={visibleOpps}
              caption="Oportunidades do CRM"
              getRowId={(o) => o.id}
              minWidth="min-w-[1080px]"
            />
          </div>
        ) : mode === 'kanban' ? (
          <Kanban
            leads={visible}
            opportunities={opps}
            onOpen={(l) => setOpenLead(l.id)}
            onMove={move}
            busy={transition.isPending}
          />
        ) : (
          // Lote age só sobre os selecionados que o filtro atual mostra.
          <SelectionProvider value={selection}>
            <BulkBar
              leads={visible.filter((l) => selected.has(l.id))}
              onClear={() => setSelected(new Set())}
              onNotice={setNotice}
            />
            <div className="-mx-4">
              <DataTable
                columns={columns}
                data={visible}
                caption="Leads do CRM"
                getRowId={(l) => l.id}
                isRowSelected={(l) => selected.has(l.id)}
                minWidth="min-w-[1000px]"
              />
            </div>
          </SelectionProvider>
        )}
        {mode === 'kanban' && visible.some((l) => l.status === 'OPTED_OUT') && (
          <p className="text-xs text-muted-foreground">
            Leads descadastrados não aparecem no kanban; veja-os na tabela (status Descadastrado).
          </p>
        )}
      </section>

      <LeadDrawer
        lead={openLead}
        opportunity={openOpportunity}
        onClose={() => setOpenLead(null)}
        onMove={move}
        busy={transition.isPending}
      />
    </>
  );
}

export function CRMPage() {
  return (
    <Suspense fallback={<LoadingSkeleton rows={8} />}>
      <CRMContent />
    </Suspense>
  );
}
