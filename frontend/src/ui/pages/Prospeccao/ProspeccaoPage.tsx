'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion } from 'motion/react';
import {
  Building2,
  CheckCircle2,
  FlaskConical,
  Flame,
  Globe,
  Layers,
  MapPinned,
  Users,
} from 'lucide-react';
import { DataTable } from '@/components/app/data-table';
import { InitialsAvatar } from '@/components/app/initials-avatar';
import { KpiCard } from '@/components/app/kpi-card';
import { ActionIcon, ProgressStatus, TableSkeleton } from '@/components/app/loading';
import { PageHeader } from '@/components/app/page-header';
import { SectionCard } from '@/components/app/section-card';
import { EmptyState, ErrorState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { listCandidates } from '@/features/prospeccao/api/prospecting';
import { CompanyPanel } from '@/features/prospeccao/components/company-panel';
import { DedupBanner, DedupTabs } from '@/features/prospeccao/components/dedup';
import { SearchPanel } from '@/features/prospeccao/components/search-panel';
import {
  newId,
  useCandidateDetails,
  useCandidates,
  useImportCandidates,
  useResolveMatch,
  useRun,
  useSearches,
} from '@/features/prospeccao/hooks/use-prospecting';
import { canContact } from '@/features/prospeccao/lib/eligibility';
import {
  cityOf,
  isGooglePlacesContent,
  isOsmCandidate,
  isSimulatedPlace,
  nicheLabel,
  POTENTIAL_SCORE,
  SORT_ORDERS,
  sortCandidates,
  type SortOrder,
} from '@/features/prospeccao/lib/display';
import type {
  CandidateView,
  LeadCandidate,
  ProspectingRun,
  ProspectingSearchRequest,
} from '@/lib/api/contracts';
import { describeError } from '@/lib/api/errors';
import { isMock } from '@/lib/env';
import { formatNumber } from '@/lib/format';
import { fadeIn } from '@/lib/motion';
import { buildColumns, RowActionsProvider } from './sections/columns';
import { Pagination } from './sections/pagination';
import { hasMapsKey, MapArea } from './sections/MapArea';

const ALL = '__all__';
const PAGE_SIZE = 10;

const runStatusText: Record<ProspectingRun['status'], string> = {
  QUEUED: 'Busca na fila…',
  RUNNING: 'Buscando empresas…',
  COMPLETED: 'Busca concluída',
  FAILED: 'A busca falhou',
  CANCELLED: 'Busca cancelada',
  BUDGET_EXCEEDED: 'Teto de chamadas atingido: a busca parou antes do fim',
};

export function ProspeccaoPage() {
  const router = useRouter();
  const searches = useSearches();
  const [startedRunId, setStartedRunId] = useState<string | null>(null);
  // Pedido da busca iniciada nesta sessão; o run do contrato não traz cidade nem raio.
  const [request, setRequest] = useState<ProspectingSearchRequest | null>(null);
  const runId = startedRunId ?? searches.data?.[0]?.id ?? null;
  const run = useRun(runId);
  const completed = run.data?.status === 'COMPLETED' || run.data?.status === 'BUDGET_EXCEEDED';
  const failed = run.data?.status === 'FAILED' || run.data?.status === 'CANCELLED';

  const [view, setView] = useState<CandidateView>('new');
  const candidates = useCandidates(runId, view, completed);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [city, setCityState] = useState(ALL);
  const [niche, setNicheState] = useState(ALL);
  const [order, setOrderState] = useState<SortOrder>('score_desc');
  const [page, setPage] = useState(1);
  const setCity = (v: string) => (setCityState(v), setPage(1));
  const setNiche = (v: string) => (setNicheState(v), setPage(1));
  const setOrder = (v: SortOrder) => (setOrderState(v), setPage(1));
  const [notice, setNotice] = useState<{
    kind: 'ok' | 'error';
    text: string;
    crm?: boolean;
  } | null>(null);

  const importMutation = useImportCandidates(runId);
  const details = useCandidateDetails(runId);
  const resolve = useResolveMatch();

  const items = useMemo(() => candidates.data?.items ?? [], [candidates.data]);
  const filtered = useMemo(
    () =>
      items.filter(
        (c) => (city === ALL || cityOf(c) === city) && (niche === ALL || nicheLabel(c) === niche),
      ),
    [items, city, niche],
  );
  const sorted = useMemo(() => sortCandidates(filtered, order), [filtered, order]);
  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount); // a lista pode encolher (importação, revisão)
  const pageItems = sorted.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const cities = useMemo(() => [...new Set(items.map(cityOf))].sort(), [items]);
  const niches = useMemo(() => [...new Set(items.map(nicheLabel))].sort(), [items]);
  const openCandidate = items.find((c) => c.place_id === openId) ?? null;
  // Places simulada do backend: empresas fictícias, não é conteúdo do Google.
  const simulated = items.length > 0 && items.every(isSimulatedPlace);
  // Fonte da execução (campo do contrato): OpenStreetMap = dados abertos, sem custo, mapa Leaflet.
  const osm = run.data?.source === 'openstreetmap' || items.some(isOsmCandidate);
  // FR-PROS-004: no modo api, conteúdo real da Google só aparece junto do mapa Google; OSM aparece sempre.
  const placesBlocked = !isMock() && !hasMapsKey() && items.some(isGooglePlacesContent);

  const changeView = (next: CandidateView) => {
    setView(next);
    setSelected(new Set());
    setCityState(ALL);
    setNicheState(ALL);
    setPage(1);
  };

  const doImport = async (placeIds: string[]) => {
    setNotice(null);
    try {
      const result = await importMutation.mutateAsync({ placeIds, key: newId() });
      setSelected(new Set());
      setNotice({
        kind: 'ok',
        text: `${result.created} lead(s) criado(s) no CRM${result.duplicates ? `, ${result.duplicates} já existiam` : ''}.`,
        crm: true,
      });
    } catch (error) {
      setNotice({ kind: 'error', text: describeError(error) });
    }
  };

  const converse = async (c: LeadCandidate) => {
    if (!canContact(c).allowed || !runId) return;
    setNotice(null);
    try {
      let leadId = c.duplicate_of_lead_id ?? null;
      if (!leadId) {
        // O import só devolve contagens: relemos o candidato para obter o id do lead criado.
        await importMutation.mutateAsync({ placeIds: [c.place_id], key: newId() });
        const page = await listCandidates(runId, view);
        leadId = page.items.find((x) => x.place_id === c.place_id)?.duplicate_of_lead_id ?? null;
      }
      if (leadId) router.push(`/conversas?lead=${leadId}`);
      else
        setNotice({ kind: 'ok', text: 'Lead criado. Abra a conversa a partir do CRM.', crm: true });
    } catch (error) {
      setNotice({ kind: 'error', text: describeError(error) });
    }
  };

  const columns = useMemo(() => buildColumns(view), [view]);
  const rowActions = {
    selected,
    toggle: (id: string) =>
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    open: (c: LeadCandidate) => setOpenId(c.place_id),
    importOne: (c: LeadCandidate) => void doImport([c.place_id]),
    converse: (c: LeadCandidate) => void converse(c),
    resolve: (c: LeadCandidate, decision: 'SAME' | 'DIFFERENT') =>
      resolve.mutate(
        { placeId: c.place_id, decision },
        {
          onSuccess: () =>
            setNotice({
              kind: 'ok',
              text:
                decision === 'SAME'
                  ? `${c.display_name} foi unificada com a empresa existente e saiu da lista de novas.`
                  : `${c.display_name} foi marcada como empresa diferente e voltou para Novas.`,
            }),
          onError: (error) => setNotice({ kind: 'error', text: describeError(error) }),
        },
      ),
    busy: importMutation.isPending || resolve.isPending,
  };

  const counts = candidates.data?.counts;
  const newItems = view === 'new' ? items : [];

  const resultsDescription = !run.data
    ? 'Faça uma busca para ver empresas'
    : request && startedRunId === run.data.id
      ? `${formatNumber(run.data.candidates_count)} empresas em ${request.city} (raio de ${formatNumber(request.radius_m / 1000)} km)`
      : `${formatNumber(run.data.candidates_count)} empresas nesta execução`;

  return (
    <>
      <PageHeader
        title="Prospecção"
        description="Encontre empresas, analise presença digital e envie para CRM ou Conversas"
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="xl:col-span-4">
          <SearchPanel
            simulated={simulated}
            onRunStarted={(r, req) => {
              setStartedRunId(r.id);
              setRequest(req);
              changeView('new');
            }}
          />
        </div>
        <div className="flex min-w-0 xl:col-span-8">
          <MapArea
            candidates={placesBlocked ? [] : filtered}
            selectedId={openId}
            onSelect={setOpenId}
            osm={osm}
          />
        </div>
      </div>

      {(run.data || simulated || osm) && (
        <div className="flex flex-col gap-3">
          {run.data && (
            // Sem total conhecido de antemão: status e contadores reais do run, sem porcentagem.
            <ProgressStatus
              label={runStatusText[run.data.status]}
              state={
                run.data.status === 'BUDGET_EXCEEDED'
                  ? 'warning'
                  : completed
                    ? 'done'
                    : failed
                      ? 'error'
                      : 'running'
              }
              stage={run.data.error ?? undefined}
              counters={[
                {
                  label: simulated
                    ? 'Chamadas simuladas, sem custo'
                    : osm
                      ? 'Chamadas à API pública, sem custo'
                      : 'Chamadas usadas',
                  value: formatNumber(run.data.calls_made),
                },
                { label: 'Empresas encontradas', value: formatNumber(run.data.candidates_count) },
              ]}
            />
          )}
          {osm && !simulated && (
            <p
              data-testid="osm-source"
              className="flex items-start gap-2 rounded-lg border border-border bg-tint-info px-3 py-2 text-sm"
            >
              <MapPinned className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                <strong>Fonte: OpenStreetMap (dados abertos, sem custo).</strong> Cobertura menor
                que a do Google e sem nota ou avaliações; dados © OpenStreetMap contributors (ODbL).
              </span>
            </p>
          )}
          {simulated && (
            <p className="flex items-start gap-2 rounded-lg border border-dashed border-border-strong bg-tint-highlight px-3 py-2 text-sm">
              <FlaskConical className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                <strong>Places simulada:</strong> as empresas desta busca são fictícias, geradas
                pelo servidor sem consultar o Google.
              </span>
            </p>
          )}
        </div>
      )}

      {/* Sem delta "vs. última busca": o run não traz o pedido (cidade, raio), então não há como saber se a anterior é comparável. */}
      {run.data && completed && (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          <KpiCard
            label="Empresas encontradas"
            value={formatNumber(run.data.candidates_count)}
            icon={Users}
            fictitious={isMock()}
          />
          <KpiCard
            label="Sem site (verificadas)"
            value={formatNumber(newItems.filter((c) => c.signals.has_website === false).length)}
            icon={Globe}
            tone="info"
            fictitious={isMock()}
          />
          <KpiCard
            label={`Com potencial (score ${POTENTIAL_SCORE}+)`}
            value={formatNumber(newItems.filter((c) => c.score >= POTENTIAL_SCORE).length)}
            icon={Flame}
            tone="attention"
            fictitious={isMock()}
          />
          <KpiCard
            label="Já prospectadas filtradas"
            value={formatNumber(run.data.filtered_count ?? counts?.previous ?? 0)}
            icon={CheckCircle2}
            tone="highlight"
            fictitious={isMock()}
          />
        </div>
      )}

      <SectionCard
        title="Resultados da busca"
        description={resultsDescription}
        icon={Building2}
        bodyClassName="flex flex-col gap-3 px-0 pb-0"
      >
        <div className="flex flex-col gap-3 px-5">
          <DedupTabs view={view} counts={counts} onChange={changeView} />
          {view === 'new' && counts && (
            <DedupBanner counts={counts} onShowPrevious={() => changeView('previous')} />
          )}
          {view === 'previous' && (
            <p className="rounded-lg bg-subtle p-3 text-sm">
              Empresas já trabalhadas pela organização, em qualquer nicho, cidade ou campanha. Aqui
              é só consulta: nenhuma ação de contato fica disponível.
            </p>
          )}
          {view === 'uncertain' && (
            <p className="rounded-lg bg-subtle p-3 text-sm">
              Possíveis duplicatas com identidade incerta. A unificação nunca é automática: decida
              se é a mesma empresa.
            </p>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex w-full flex-col gap-1 sm:w-44">
              <Label htmlFor="filter-city">Cidade</Label>
              <Select value={city} onValueChange={setCity}>
                <SelectTrigger id="filter-city" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Todas as cidades</SelectItem>
                  {cities.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex w-full flex-col gap-1 sm:w-44">
              <Label htmlFor="filter-niche">Nicho</Label>
              <Select value={niche} onValueChange={setNiche}>
                <SelectTrigger id="filter-niche" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Todos os nichos</SelectItem>
                  {niches.map((n) => (
                    <SelectItem key={n} value={n}>
                      {n}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex w-full flex-col gap-1 sm:w-44">
              <Label htmlFor="sort-order">Ordenar por</Label>
              <Select value={order} onValueChange={(v) => setOrder(v as SortOrder)}>
                <SelectTrigger id="sort-order" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(SORT_ORDERS) as SortOrder[]).map((o) => (
                    <SelectItem key={o} value={o}>
                      {SORT_ORDERS[o]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {view === 'new' && (
              <Button
                className="w-full sm:ml-auto sm:w-auto"
                disabled={selected.size === 0 || importMutation.isPending}
                onClick={() => void doImport([...selected])}
              >
                <ActionIcon icon={Layers} busy={importMutation.isPending} /> Mover{' '}
                {selected.size || ''} para o CRM
              </Button>
            )}
          </div>
          <div aria-live="polite">
            {notice && (
              <p
                role={notice.kind === 'error' ? 'alert' : undefined}
                className={`rounded-lg p-3 text-sm ${notice.kind === 'error' ? 'bg-tint-danger' : 'bg-tint-primary'}`}
              >
                {notice.text}{' '}
                {notice.crm && (
                  <Link href="/crm" className="font-medium text-link underline underline-offset-2">
                    Abrir CRM
                  </Link>
                )}
              </p>
            )}
          </div>
        </div>

        {placesBlocked ? (
          <EmptyState
            title="Resultados ocultos sem o mapa Google"
            description="Os termos da Places API exigem que esses dados apareçam sobre um mapa Google com atribuição. Configure a chave do Maps para ver a lista."
          />
        ) : !runId && searches.isPending ? (
          <TableSkeleton rows={5} columns={5} />
        ) : searches.isError ? (
          <ErrorState error={searches.error} onRetry={() => void searches.refetch()} />
        ) : !runId ? (
          <EmptyState
            title="Nenhuma busca ainda"
            description="Preencha segmento, cidade e raio, confira a estimativa e execute."
          />
        ) : run.isError ? (
          <ErrorState error={run.error} onRetry={() => void run.refetch()} />
        ) : !completed ? (
          run.data && failed ? (
            <ErrorState
              title={runStatusText[run.data.status]}
              error={new Error(run.data.error ?? '')}
            />
          ) : (
            <TableSkeleton rows={5} columns={5} label="Aguardando o fim da busca" />
          )
        ) : candidates.isPending ? (
          <TableSkeleton rows={6} columns={5} label="Carregando empresas" />
        ) : candidates.isError ? (
          <ErrorState error={candidates.error} onRetry={() => void candidates.refetch()} />
        ) : filtered.length === 0 ? (
          <EmptyState
            title={
              view === 'new'
                ? 'Nenhuma empresa nova'
                : view === 'previous'
                  ? 'Nenhuma empresa já prospectada nesta busca'
                  : 'Nada para revisar'
            }
            description={items.length > 0 ? 'Ajuste os filtros de cidade e nicho.' : undefined}
          />
        ) : (
          <motion.div key={view} {...fadeIn}>
            <RowActionsProvider value={rowActions}>
              <DataTable
                columns={columns}
                data={pageItems}
                caption={`Empresas — ${view === 'new' ? 'novas' : view === 'previous' ? 'já prospectadas' : 'para revisar'}`}
                getRowId={(c) => c.place_id}
                isRowSelected={(c) => selected.has(c.place_id) || c.place_id === openId}
                minWidth={view === 'new' ? 'min-w-[840px]' : 'min-w-[720px]'}
              />
            </RowActionsProvider>
            <Pagination
              page={currentPage}
              pageSize={PAGE_SIZE}
              total={sorted.length}
              onChange={setPage}
            />
          </motion.div>
        )}
      </SectionCard>

      <Sheet open={!!openCandidate} onOpenChange={(o) => !o && setOpenId(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          {openCandidate && (
            <>
              <SheetHeader className="flex-row items-center gap-3 pr-10">
                <InitialsAvatar name={openCandidate.display_name} className="size-11 rounded-lg" />
                <div className="min-w-0">
                  <SheetTitle className="font-heading text-lg leading-tight">
                    {openCandidate.display_name}
                  </SheetTitle>
                  <SheetDescription>
                    {nicheLabel(openCandidate)} · {cityOf(openCandidate)}
                  </SheetDescription>
                </div>
              </SheetHeader>
              <div className="px-4 pb-6">
                <CompanyPanel
                  candidate={openCandidate}
                  importing={importMutation.isPending}
                  fetchingDetails={details.isPending}
                  onImport={() => void doImport([openCandidate.place_id])}
                  onOpenConversation={() => void converse(openCandidate)}
                  onFetchDetails={() => details.mutate(openCandidate.place_id)}
                />
                {details.isError && (
                  <p role="alert" className="mt-3 rounded-md bg-tint-danger p-2 text-sm">
                    {describeError(details.error)}
                  </p>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
