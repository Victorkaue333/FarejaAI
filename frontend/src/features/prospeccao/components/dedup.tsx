'use client';

import { EyeOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { CandidatesPage, CandidateView, ExclusionReason } from '@/lib/api/contracts';
import { EXCLUSION_REASONS } from '@/lib/api/contracts';
import { exclusionReasonLabel } from '@/lib/labels';

/** "Novas (n) · Já prospectadas (m) · Revisar (k)" — FR-LEAD-005. */
export function DedupTabs({
  view,
  counts,
  onChange,
}: {
  view: CandidateView;
  counts: CandidatesPage['counts'] | undefined;
  onChange: (view: CandidateView) => void;
}) {
  const n = (v: number | undefined) => (v === undefined ? '…' : v);
  return (
    <Tabs value={view} onValueChange={(v) => onChange(v as CandidateView)}>
      {/* h-auto precisa da mesma variante do h-9 do TabsList, senão a 3ª aba quebra para fora em 375 px */}
      <TabsList
        aria-label="Filtrar por situação na organização"
        className="w-full flex-wrap justify-start group-data-[orientation=horizontal]/tabs:h-auto sm:w-fit"
      >
        <TabsTrigger value="new">Novas ({n(counts?.new)})</TabsTrigger>
        <TabsTrigger value="previous">Já prospectadas ({n(counts?.previous)})</TabsTrigger>
        <TabsTrigger value="uncertain">Revisar ({n(counts?.uncertain)})</TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

export function describeFiltered(byReason: Record<string, number> | undefined): string {
  if (!byReason) return '';
  return EXCLUSION_REASONS.filter((r) => (byReason[r] ?? 0) > 0)
    .map((r: ExclusionReason) => `${byReason[r]} ${exclusionReasonLabel[r].toLowerCase()}`)
    .join(', ');
}

/** Aviso na lista padrão: quantas já prospectadas foram ocultadas e por quê. */
export function DedupBanner({
  counts,
  onShowPrevious,
}: {
  counts: CandidatesPage['counts'];
  onShowPrevious: () => void;
}) {
  if (counts.previous === 0) return null;
  const breakdown = describeFiltered(counts.previous_by_reason);
  return (
    <div
      role="status"
      data-testid="dedup-banner"
      className="flex flex-col gap-2 rounded-lg border border-border bg-tint-info p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="flex items-start gap-2">
        <EyeOff className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>
          <strong>
            {counts.previous}{' '}
            {counts.previous === 1
              ? 'empresa já prospectada foi ocultada'
              : 'empresas já prospectadas foram ocultadas'}
          </strong>
          {breakdown && <> ({breakdown})</>}. Elas não voltam como novas em nenhum nicho, cidade ou
          campanha.
        </span>
      </p>
      <Button size="sm" variant="outline" onClick={onShowPrevious} className="shrink-0">
        Ver já prospectadas
      </Button>
    </div>
  );
}
