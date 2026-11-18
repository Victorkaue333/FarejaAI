'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { motion } from 'motion/react';
import { Building2, CheckCircle2, FlaskConical, Flame, Globe, Layers, Users } from 'lucide-react';
import { DataTable } from '@/components/app/data-table';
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
import { cityOf, isSimulatedPlace, nicheLabel } from '@/features/prospeccao/lib/display';
import type { CandidateView, LeadCandidate, ProspectingRun } from '@/lib/api/contracts';
import { describeError } from '@/lib/api/errors';
import { isMock } from '@/lib/env';
import { formatNumber } from '@/lib/format';
import { fadeIn } from '@/lib/motion';
import { buildColumns } from './sections/columns';
import { hasMapsKey, MapArea } from './sections/MapArea';

const ALL = '__all__';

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
  const runId = startedRunId ?? searches.data?.[0]?.id ?? null;
  const run = useRun(runId);
  const completed = run.data?.status === 'COMPLETED' || run.data?.status === 'BUDGET_EXCEEDED';
  const failed = run.data?.status === 'FAILED' || run.data?.status === 'CANCELLED';

  const [view, setView] = useState<CandidateView>('new');
  const candidates = useCandidates(runId, view, completed);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [city, setCity] = useState(ALL);
  const [niche, setNiche] = useState(ALL);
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
  const cities = useMemo(() => [...new Set(items.map(cityOf))].sort(), [items]);
  const niches = useMemo(() => [...new Set(items.map(nicheLabel))].sort(), [items]);
  const openCandidate = items.find((c) => c.place_id === openId) ?? null;
  // Places simulada do backend: empresas fictícias, não é conteúdo do Google.
  const simulated = items.length > 0 && items.every(isSimulatedPlace);
  // FR-PROS-004: no modo api, dado real da Places só aparece junto do mapa Google.
  const placesBlocked = !isMock() && !hasMapsKey() && items.length > 0 && !simulated;

  const changeView = (next: CandidateView) => {
    setView(next);
    setSelected(new Set());
    setCity(ALL);
    setNiche(ALL);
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

  const columns = useMemo(
    () =>
      buildColumns(view, {
        selected,
        toggle: (id) =>
          setSelected((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
          }),
        open: (c) => setOpenId(c.place_id),
        importOne: (c) => void doImport([c.place_id]),
        converse: (c) => void converse(c),
        resolve: (c, decision) =>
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
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handlers leem estado atual via closures recriadas abaixo
    [view, selected, importMutation.isPending, resolve.isPending, runId],
  );

  const counts = candidates.data?.counts;
  const newItems = view === 'new' ? items : [];

  return (
    <>
      <PageHeader
        title="Prospecção"
        description="Encontre empresas, analise a presença digital e envie para o CRM ou Conversas"
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="xl:col-span-4">
          <SearchPanel
            simulated={simulated}
            onRunStarted={(r) => {
              setStartedRunId(r.id);
              changeView('new');
            }}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-3 xl:col-span-8">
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
                  label: simulated ? 'Chamadas simuladas, sem custo' : 'Chamadas usadas',
                  value: formatNumber(run.data.calls_made),
                },
                { label: 'Empresas encontradas', value: formatNumber(run.data.candidates_count) },
              ]}
            />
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
          <div className="min-h-72 flex-1">
            <MapArea
              candidates={placesBlocked ? [] : filtered}
              selectedId={openId}
              onSelect={setOpenId}
            />
          </div>
        </div>
      </div>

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
            label="Com potencial (score 70+)"
            value={formatNumber(newItems.filter((c) => c.score >= 70).length)}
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
        description={
          run.data
            ? `${formatNumber(run.data.candidates_count)} empresas nesta execução`
            : 'Faça uma busca para ver empresas'
        }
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
            <div className="flex flex-col gap-1">
              <Label htmlFor="filter-city">Cidade</Label>
              <Select value={city} onValueChange={setCity}>
                <SelectTrigger id="filter-city" className="w-48">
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
            <div className="flex flex-col gap-1">
              <Label htmlFor="filter-niche">Nicho</Label>
              <Select value={niche} onValueChange={setNiche}>
                <SelectTrigger id="filter-niche" className="w-48">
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
            {view === 'new' && (
              <Button
                className="ml-auto"
                disabled={selected.size === 0 || importMutation.isPending}
                onClick={() => void doImport([...selected])}
              >
                <ActionIcon icon={Layers} busy={importMutation.isPending} /> Enviar{' '}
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
            <DataTable
              columns={columns}
              data={filtered}
              caption={`Empresas — ${view === 'new' ? 'novas' : view === 'previous' ? 'já prospectadas' : 'para revisar'}`}
              getRowId={(c) => c.place_id}
              isRowSelected={(c) => selected.has(c.place_id) || c.place_id === openId}
              minWidth={view === 'new' ? 'min-w-[880px]' : 'min-w-[720px]'}
            />
          </motion.div>
        )}
      </SectionCard>

      <Sheet open={!!openCandidate} onOpenChange={(o) => !o && setOpenId(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          {openCandidate && (
            <>
              <SheetHeader>
                <SheetTitle className="font-heading text-lg">
                  {openCandidate.display_name}
                </SheetTitle>
                <SheetDescription>
                  {nicheLabel(openCandidate)} · {cityOf(openCandidate)}
                </SheetDescription>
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
