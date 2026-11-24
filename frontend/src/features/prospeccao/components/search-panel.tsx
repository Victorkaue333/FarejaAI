'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Calculator, ChevronDown, Play, RotateCcw, Search } from 'lucide-react';
import { AnimatedIcon } from '@/components/app/animated-icon';
import { ActionIcon } from '@/components/app/loading';
import { SectionCard } from '@/components/app/section-card';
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
import type {
  ProspectingEstimate,
  ProspectingRun,
  ProspectingSearchRequest,
  ProspectingSource,
  ProspectingSourceInfo,
} from '@/lib/api/contracts';
import { useSession } from '@/features/auth/hooks/use-session';
import { isMock } from '@/lib/env';
import { formatDateTime, formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { newId, useEstimate, useRunSearch } from '../hooks/use-prospecting';
import {
  onlyIntervalBlock,
  quotaBlockReason,
  quotaSummary,
  SCRAPER_TERMS_NOTICE,
  scraperErrorMessage,
} from '../lib/scraper';
import { searchFormSchema, type SearchFormValues } from '../schemas/search';
import {
  DEFAULT_SCRAPER_OPTIONS,
  ScraperOptions,
  type ScraperOptionsValue,
} from './scraper-options';
import { CityCombobox } from './city-combobox';
import { SegmentCombobox } from './segment-combobox';

const RADII = [1, 3, 5, 10, 20, 50];

function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? (
    <p id={id} className="text-xs text-danger">
      {message}
    </p>
  ) : null;
}

const MODE_LABEL = { city: 'Cidade inteira', neighborhoods: 'Bairro a bairro' } as const;

/**
 * Fonte sem custo: OpenStreetMap, coleta maps_scraper ou Places simulada. Na dúvida (fonte ainda não
 * carregada ou desconhecida) conta como paga e exige confirmação.
 */
const isFreeSource = (s?: { source?: ProspectingSource; simulated?: boolean } | null) =>
  !!s && (s.source === 'openstreetmap' || s.source === 'maps_scraper' || s.simulated === true);

/* "Opções avançadas" aberta ou fechada, lembrada na sessão. useSyncExternalStore: o HTML do
   servidor sai sempre fechado e o cliente aplica a escolha sem divergir na hidratação. */
const ADVANCED_KEY = 'fareja.prospeccao.opcoes-avancadas';
const advancedListeners = new Set<() => void>();
let advancedFallback = false;
function subscribeAdvanced(notify: () => void) {
  advancedListeners.add(notify);
  return () => {
    advancedListeners.delete(notify);
  };
}
function readAdvanced() {
  try {
    return sessionStorage.getItem(ADVANCED_KEY) === '1';
  } catch {
    return advancedFallback;
  }
}
function setAdvanced(open: boolean) {
  advancedFallback = open;
  try {
    sessionStorage.setItem(ADVANCED_KEY, open ? '1' : '0');
  } catch {
    /* armazenamento bloqueado: a escolha vale só nesta página */
  }
  advancedListeners.forEach((notify) => notify());
}

/** Estimativa da fonte paga (Places API), mostrada para confirmar antes de gastar. */
function EstimateSummary({ estimate }: { estimate: ProspectingEstimate }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-sm">
      <dt className="text-muted-foreground">Chamadas previstas</dt>
      <dd className="tabular font-medium">{estimate.calls_planned}</dd>
      <dt className="text-muted-foreground">SKU</dt>
      <dd>{estimate.sku}</dd>
      <dt className="text-muted-foreground">Custo estimado</dt>
      <dd>
        {estimate.estimated_cost
          ? `${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: estimate.estimated_cost.currency }).format(estimate.estimated_cost.amount)} (tabela ${estimate.estimated_cost.price_table_version})`
          : 'Tabela de preços não configurada pelo admin'}
      </dd>
      <dt className="text-muted-foreground">Saldo diário</dt>
      <dd>
        {estimate.daily_budget_remaining_calls == null
          ? 'sem teto configurado'
          : `${formatNumber(estimate.daily_budget_remaining_calls)} chamadas restantes hoje`}
      </dd>
      <dt className="text-muted-foreground">Campos pedidos</dt>
      <dd className="text-xs break-all">{estimate.field_mask.join(', ')}</dd>
      <dt className="text-muted-foreground">Válida até</dt>
      <dd>{formatDateTime(estimate.expires_at)}</dd>
    </dl>
  );
}

/**
 * SCR-010: Nicho + Cidade + "Buscar empresas"; raio, teto e opções da coleta ficam em "Opções
 * avançadas". A estimativa vem sempre antes (o backend exige). Fonte sem custo executa logo em
 * seguida; fonte paga (Places API) mostra a estimativa e só executa com confirmação explícita.
 * Cota, intervalo, 1 por vez e bloqueio após captcha são decididos no backend; aqui só aparecem.
 */
/** Re-renderiza a cada segundo enquanto `until` estiver no futuro (contador do intervalo). */
function useTickUntil(until: string | null | undefined) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!until) return;
    const end = new Date(until).getTime();
    if (end <= Date.now()) return;
    const t = setInterval(() => {
      setTick((n) => n + 1);
      if (Date.now() >= end) clearInterval(t);
    }, 1_000);
    return () => clearInterval(t);
  }, [until]);
}

export function SearchPanel({
  onRunStarted,
  simulated = false,
  sourceInfo = null,
}: {
  /** Recebe também o pedido da estimativa (cidade, raio) — o run do contrato não o traz. */
  onRunStarted: (run: ProspectingRun, request: ProspectingSearchRequest) => void;
  /** A última execução veio da Places simulada do backend (empresas fictícias, sem custo). */
  simulated?: boolean;
  /** Fonte configurada no servidor: em maps_scraper aparecem as opções da coleta e a cota. */
  sourceInfo?: ProspectingSourceInfo | null;
}) {
  const estimate = useEstimate();
  const scraper = sourceInfo?.source === 'maps_scraper';
  // A fonte é relida depois de cada execução; a cota da estimativa pode estar velha.
  const quota = sourceInfo?.scraper_quota ?? estimate.data?.scraper_quota ?? null;
  // Contador do intervalo: re-renderiza a cada segundo até a próxima busca liberar.
  useTickUntil(scraper ? quota?.next_allowed_at : null);
  const quotaBlocked = scraper && quota ? quotaBlockReason(quota) : null;
  const role = useSession().data?.role;
  // Pular o intervalo: só owner/admin e só quando nada além dele segura a busca (o servidor confere de novo).
  const canSkip =
    scraper && !!quota && onlyIntervalBlock(quota) && (role === 'owner' || role === 'admin');
  const [skipArmed, setSkipArmed] = useState(false);
  const [scraperOpts, setScraperOpts] = useState<ScraperOptionsValue>(DEFAULT_SCRAPER_OPTIONS);
  const advanced = useSyncExternalStore(subscribeAdvanced, readAdvanced, () => false);
  const runSearch = useRunSearch();
  // Uma chave por estimativa: clique repetido não cria segunda execução.
  const [runKey, setRunKey] = useState<string | null>(null);
  const {
    register,
    control,
    handleSubmit,
    setValue,
    setFocus,
    formState: { errors },
  } = useForm<SearchFormValues>({
    resolver: zodResolver(searchFormSchema),
    defaultValues: {
      segment: 'Restaurantes',
      city: 'Belo Horizonte - MG',
      radius_km: 10,
      max_calls: 7,
    },
  });

  const segment = useWatch({ control, name: 'segment' });
  const radiusKm = useWatch({ control, name: 'radius_km' });
  // Quem decide se para na confirmação é a resposta da estimativa, não a fonte da tela.
  const needsConfirm = !!estimate.data && !isFreeSource(estimate.data);
  const busy = estimate.isPending || runSearch.isPending;

  const startRun = (e: ProspectingEstimate, key: string) =>
    runSearch.mutate(
      { estimateId: e.estimate_id, key },
      { onSuccess: (run) => onRunStarted(run, e.request) },
    );

  const submit = (skipInterval: boolean) =>
    handleSubmit(
      (values) => {
        runSearch.reset();
        const key = newId();
        setRunKey(key);
        estimate.mutate(
          {
            segment: values.segment,
            city: values.city,
            radius_m: values.radius_km * 1000,
            max_calls: values.max_calls,
            // Só maps_scraper; as outras fontes não recebem os campos.
            ...(scraper ? scraperOpts : {}),
            ...(skipInterval ? { skip_interval: true } : {}),
          },
          {
            onSuccess: (e) => {
              setSkipArmed(false);
              if (isFreeSource(e)) startRun(e, key);
            },
          },
        );
      },
      // Erro num campo recolhido: abre a seção e, se for o primeiro erro, leva o foco até ele
      // (o foco automático do formulário não alcança campo escondido).
      (errs) => {
        if (!errs.radius_km && !errs.max_calls) return;
        setAdvanced(true);
        if (errs.max_calls && !errs.segment && !errs.city) setTimeout(() => setFocus('max_calls'));
      },
    );
  const onSubmit = submit(false);

  const onConfirm = () => {
    if (estimate.data && runKey) startRun(estimate.data, runKey);
  };

  const extras = [
    scraperOpts.enrich_contacts && 'e-mails & redes',
    scraperOpts.read_reviews && 'avaliações',
  ].filter(Boolean);
  const hint = !isFreeSource(sourceInfo)
    ? 'Antes de executar, mostramos a estimativa de chamadas e custo para você confirmar'
    : scraper
      ? [
          quota ? quotaSummary(quota) : 'Sem custo de API',
          MODE_LABEL[scraperOpts.mode],
          extras.length ? extras.join(' e ') : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : sourceInfo?.source === 'openstreetmap'
        ? `Sem custo (OpenStreetMap) · raio de ${formatNumber(radiusKm)} km`
        : 'Places simulada: empresas fictícias, sem custo';

  return (
    <SectionCard title="Buscar empresas" className="h-full">
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="segment">Nicho</Label>
          <Controller
            control={control}
            name="segment"
            render={({ field }) => (
              <SegmentCombobox
                id="segment"
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                invalid={!!errors.segment}
                describedBy="segment-hint segment-error"
              />
            )}
          />
          <p id="segment-hint" className="text-xs text-muted-foreground">
            Escolha um nicho sugerido ou digite qualquer outro
          </p>
          <FieldError id="segment-error" message={errors.segment?.message} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="city">Cidade</Label>
          <Controller
            control={control}
            name="city"
            render={({ field }) => (
              <CityCombobox
                id="city"
                inputRef={field.ref}
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                invalid={!!errors.city}
                describedBy="city-hint city-error"
              />
            )}
          />
          <p id="city-hint" className="text-xs text-muted-foreground">
            Escolha uma cidade sugerida ou digite outro lugar (bairro, distrito)
          </p>
          <FieldError id="city-error" message={errors.city?.message} />
        </div>

        <Button
          type="button"
          variant="ghost"
          className="self-start px-2"
          aria-expanded={advanced}
          aria-controls="search-advanced"
          onClick={() => setAdvanced(!advanced)}
        >
          <ChevronDown
            aria-hidden="true"
            className={cn('transition-transform', advanced && 'rotate-180')}
          />
          Opções avançadas
        </Button>
        {/* hidden em vez de desmontar: os valores e as escolhas da coleta ficam ao recolher. */}
        <div id="search-advanced" hidden={!advanced}>
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="radius">Raio de busca</Label>
                <Controller
                  control={control}
                  name="radius_km"
                  render={({ field }) => (
                    <Select
                      value={String(field.value)}
                      onValueChange={(v) => field.onChange(Number(v))}
                    >
                      <SelectTrigger id="radius" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {RADII.map((r) => (
                          <SelectItem key={r} value={String(r)}>
                            {r} km
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="max_calls">Teto de chamadas</Label>
                <Input
                  id="max_calls"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={21}
                  aria-invalid={!!errors.max_calls}
                  aria-describedby="max-calls-error"
                  {...register('max_calls', { valueAsNumber: true })}
                />
                <FieldError id="max-calls-error" message={errors.max_calls?.message} />
              </div>
            </div>
            {scraper && (
              <ScraperOptions
                value={scraperOpts}
                onChange={setScraperOpts}
                segment={segment}
                onPickNiche={(n) => setValue('segment', n, { shouldValidate: true })}
                neighborhoodEnabled={quota?.neighborhood_mode_enabled ?? false}
              />
            )}
          </div>
        </div>

        <Button
          type="submit"
          size="lg"
          variant={needsConfirm ? 'outline' : 'default'}
          disabled={busy || !!quotaBlocked}
          aria-describedby={quotaBlocked ? 'search-hint quota-block' : 'search-hint'}
        >
          <ActionIcon icon={needsConfirm ? Calculator : Search} busy={busy} />
          {needsConfirm ? 'Refazer estimativa' : 'Buscar empresas'}
        </Button>
        <p id="search-hint" className="text-xs text-muted-foreground">
          {hint}
        </p>
        {quotaBlocked && (
          <p id="quota-block" role="note" className="rounded-md bg-tint-danger p-2 text-xs">
            {quotaBlocked}
          </p>
        )}
        {canSkip &&
          (skipArmed ? (
            <div
              role="group"
              aria-label="Buscar antes do intervalo"
              className="flex flex-col gap-2 rounded-md border border-border-strong p-3 text-xs"
            >
              <p>
                O intervalo diminui a chance de o Google bloquear a coleta. Buscar agora mesmo
                assim? Fica registrado na auditoria, e o limite diário continua valendo.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" onClick={submit(true)} disabled={busy}>
                  <ActionIcon icon={Search} busy={busy} />
                  Buscar agora
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setSkipArmed(false)}>
                  Cancelar
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => setSkipArmed(true)}
            >
              Buscar mesmo assim
            </Button>
          ))}
        {scraper && <p className="text-xs text-muted-foreground">{SCRAPER_TERMS_NOTICE}</p>}
      </form>

      <div aria-live="polite" className="mt-4 flex flex-col gap-3">
        {estimate.isError && (
          <p role="alert" className="rounded-md bg-tint-danger p-3 text-sm">
            {scraperErrorMessage(estimate.error)}
          </p>
        )}
        {needsConfirm && estimate.data && (
          <div className="rounded-lg border border-border bg-subtle p-3">
            <p className="mb-2 text-sm font-semibold">Estimativa antes de executar</p>
            <EstimateSummary estimate={estimate.data} />
            <p className="mt-3 text-xs text-muted-foreground">
              {isMock()
                ? 'Modo demonstração: nenhuma chamada real é feita e os resultados são fictícios.'
                : simulated
                  ? 'O servidor está com a Places simulada: a execução gera empresas fictícias, sem chamar o Google e sem custo.'
                  : 'Executar consome chamadas pagas da Places API dentro do teto acima.'}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={onConfirm} disabled={runSearch.isPending || runSearch.isSuccess}>
                <ActionIcon icon={Play} busy={runSearch.isPending} />
                Confirmar e executar
              </Button>
              <Button variant="ghost" onClick={() => estimate.reset()}>
                <AnimatedIcon icon={RotateCcw} /> Cancelar
              </Button>
            </div>
          </div>
        )}
        {runSearch.isError && (
          <p role="alert" className="rounded-md bg-tint-danger p-3 text-sm">
            {scraperErrorMessage(runSearch.error)}
          </p>
        )}
        {runSearch.isSuccess && (
          <p className="text-sm">Busca enviada para a fila. Acompanhe o andamento ao lado.</p>
        )}
      </div>
    </SectionCard>
  );
}
