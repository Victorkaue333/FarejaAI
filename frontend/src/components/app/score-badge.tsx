'use client';

import { Info } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export interface ScoreRule {
  rule: string;
  points: number;
  reason: string;
}

export function scoreTone(score: number) {
  return score >= 80
    ? 'bg-primary text-primary-foreground'
    : score >= 60
      ? 'bg-highlight text-highlight-foreground'
      : 'bg-subtle text-foreground';
}

/** Lista de regras do score (FR-LEAD-002: score sempre explicável). */
export function ScoreBreakdownList({
  breakdown,
  rulesVersion,
}: {
  breakdown: ScoreRule[];
  rulesVersion: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <ul className="flex flex-col gap-1">
        {breakdown.map((r) => (
          <li key={r.rule} className="flex items-start justify-between gap-3 text-xs">
            <span>{r.reason}</span>
            <span className="tabular shrink-0 font-semibold">
              {r.points > 0 ? `+${r.points}` : r.points}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-[11px] opacity-80">Regras: {rulesVersion}</p>
    </div>
  );
}

/** Número do score com faixa de cor + dica com o detalhamento das regras. */
export const PROVISIONAL_SCORE_HINT =
  'Avaliações, nota, fotos e telefone ainda não foram consultados (Place Details).';

export function ScoreBadge({
  score,
  breakdown,
  rulesVersion,
  provisional = false,
  className,
}: {
  score: number;
  breakdown: ScoreRule[];
  rulesVersion: string;
  /** Score calculado sem Place Details: mostra o rótulo "provisório". */
  provisional?: boolean;
  className?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className={cn(
            'tabular inline-flex h-7 min-w-11 items-center justify-center gap-1 rounded-md px-2 text-sm font-semibold',
            scoreTone(score),
            className,
          )}
          aria-label={`Score ${score} de 100${provisional ? ', provisório' : ''}. Ver detalhamento`}
        >
          {score}
          {provisional && <span className="text-[11px] font-medium">provisório</span>}
          <Info className="size-3" aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-72">
        <p className="mb-1 font-semibold">
          Score {score}/100{provisional && ' (provisório)'}
        </p>
        {provisional && <p className="mb-1.5">{PROVISIONAL_SCORE_HINT}</p>}
        <ScoreBreakdownList breakdown={breakdown} rulesVersion={rulesVersion} />
      </TooltipContent>
    </Tooltip>
  );
}
