'use client';

import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Calculator, Filter, Play, RotateCcw, Search } from 'lucide-react';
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
} from '@/lib/api/contracts';
import { describeError } from '@/lib/api/errors';
import { isMock } from '@/lib/env';
import { formatDateTime, formatNumber } from '@/lib/format';
import { newId, useEstimate, useRunSearch } from '../hooks/use-prospecting';
import { searchFormSchema, type SearchFormValues } from '../schemas/search';
import { SegmentCombobox } from './segment-combobox';

const RADII = [1, 3, 5, 10, 20, 50];

function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? (
    <p id={id} className="text-xs text-danger">
      {message}
    </p>
  ) : null;
}

function EstimateSummary({ estimate }: { estimate: ProspectingEstimate }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
      <dt className="text-muted-foreground">Chamadas previstas</dt>
      <dd className="tabular font-semibold">{estimate.calls_planned}</dd>
      <dt className="text-muted-foreground">
        {estimate.source === 'openstreetmap' ? 'Fonte' : 'SKU'}
      </dt>
      <dd>{estimate.sku}</dd>
      <dt className="text-muted-foreground">Custo estimado</dt>
      <dd>
        {estimate.source === 'openstreetmap'
          ? 'Sem custo (OpenStreetMap)'
          : estimate.estimated_cost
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
 * SCR-010: busca em duas etapas. A estimativa não chama o Google; a execução (paga no
 * modo real) só fica disponível depois da estimativa e de uma confirmação explícita.
 */
export function SearchPanel({
  onRunStarted,
  simulated = false,
}: {
  /** Recebe também o pedido da estimativa (cidade, raio) — o run do contrato não o traz. */
  onRunStarted: (run: ProspectingRun, request: ProspectingSearchRequest) => void;
  /** A última execução veio da Places simulada do backend (empresas fictícias, sem custo). */
  simulated?: boolean;
}) {
  const estimate = useEstimate();
  const runSearch = useRunSearch();
  // Uma chave por estimativa confirmada: clique repetido não cria segunda execução.
  const [runKey, setRunKey] = useState<string | null>(null);
  const {
    register,
    control,
    handleSubmit,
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

  const onEstimate = handleSubmit((values) => {
    runSearch.reset();
    setRunKey(newId());
    estimate.mutate({
      segment: values.segment,
      city: values.city,
      radius_m: values.radius_km * 1000,
      max_calls: values.max_calls,
    });
  });

  const onConfirm = () => {
    if (!estimate.data || !runKey) return;
    const { request } = estimate.data;
    runSearch.mutate(
      { estimateId: estimate.data.estimate_id, key: runKey },
      { onSuccess: (run) => onRunStarted(run, request) },
    );
  };

  return (
    <SectionCard title="Buscar empresas" icon={Filter} className="h-full">
      <form onSubmit={onEstimate} noValidate className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="segment">Segmento</Label>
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
            Escolha um nicho sugerido ou digite qualquer outro.
          </p>
          <FieldError id="segment-error" message={errors.segment?.message} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="city">Cidade</Label>
          <Input
            id="city"
            aria-invalid={!!errors.city}
            aria-describedby="city-error"
            {...register('city')}
          />
          <FieldError id="city-error" message={errors.city?.message} />
        </div>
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
        <Button
          type="submit"
          size="lg"
          variant={estimate.data ? 'outline' : 'default'}
          disabled={estimate.isPending}
          aria-describedby="search-hint"
        >
          <ActionIcon icon={estimate.data ? Calculator : Search} busy={estimate.isPending} />
          {estimate.data ? 'Refazer estimativa' : 'Buscar empresas'}
        </Button>
        <p id="search-hint" className="text-xs text-muted-foreground">
          Antes de executar, mostramos a estimativa de chamadas e custo para você confirmar.
        </p>
      </form>

      <div aria-live="polite" className="mt-4 flex flex-col gap-3">
        {estimate.isError && (
          <p role="alert" className="rounded-md bg-tint-danger p-3 text-sm">
            {describeError(estimate.error)}
          </p>
        )}
        {estimate.data && (
          <div className="rounded-lg border border-border-strong bg-subtle p-3">
            <p className="mb-2 text-sm font-semibold">Estimativa antes de executar</p>
            <EstimateSummary estimate={estimate.data} />
            <p className="mt-3 text-xs text-muted-foreground">
              {isMock()
                ? 'Modo demonstração: nenhuma chamada real é feita e os resultados são fictícios.'
                : estimate.data.source === 'openstreetmap'
                  ? 'Fonte: OpenStreetMap (dados abertos, sem custo). O teto diário de chamadas continua valendo para não sobrecarregar a API pública.'
                  : (estimate.data.simulated ?? simulated)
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
            {describeError(runSearch.error)}
          </p>
        )}
        {runSearch.isSuccess && (
          <p className="text-sm">Busca enviada para a fila. Acompanhe o andamento ao lado.</p>
        )}
      </div>
    </SectionCard>
  );
}
