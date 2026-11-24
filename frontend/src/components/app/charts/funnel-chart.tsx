'use client';

import Link from 'next/link';
import { ArrowDown, ChevronRight, Info } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { formatNumber } from '@/lib/format';

export interface FunnelStage {
  key: string;
  label: string;
  /** Estoque atual (foto do momento). */
  count: number;
  href: string;
}
export interface FunnelStep {
  entered: number;
  advanced: number;
  rate: number | null;
}

const pct = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 0 });

function Hint({ label, text }: { label: string; text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent"
          aria-label={`O que é ${label}?`}
        >
          <Info className="size-3.5" aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{text}</TooltipContent>
    </Tooltip>
  );
}

/**
 * Funil em HTML: a barra de cada etapa é o ESTOQUE ATUAL (não muda com o período); a seta entre
 * etapas é a CONVERSÃO HISTÓRICA do período (stage_history). Nunca derive taxa do estoque.
 * Cada etapa é um link (filtra o CRM pelo status).
 */
export function FunnelChart({
  stages,
  steps,
  periodLabel,
}: {
  stages: FunnelStage[];
  /** steps[i] = conversão de stages[i] para stages[i + 1] no período. */
  steps: (FunnelStep | undefined)[];
  periodLabel: string;
}) {
  const top = Math.max(1, ...stages.map((s) => s.count));
  return (
    <TooltipProvider>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-4 rounded-sm bg-chart-2" aria-hidden="true" /> Leads na etapa agora
          <Hint
            label="leads na etapa agora"
            text="Quantos leads estão em cada etapa neste momento. Não muda com o período escolhido."
          />
        </span>
        <span className="inline-flex items-center gap-1">
          <ArrowDown className="size-3.5" aria-hidden="true" /> Conversão ({periodLabel})
          <Hint
            label="conversão no período"
            text="Dos leads que entraram na etapa dentro do período, quantos chegaram à etapa seguinte também dentro do período (histórico de mudanças de etapa)."
          />
        </span>
      </div>
      <ol className="flex flex-col">
        {stages.map((stage, i) => {
          const step = i < stages.length - 1 ? steps[i] : undefined;
          return (
            <li key={stage.key}>
              <Link
                href={stage.href}
                className="group flex min-h-9 items-center gap-3 rounded-md px-2 py-1 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                aria-label={`${stage.label}: ${formatNumber(stage.count)} leads agora. Ver no CRM`}
              >
                <span className="w-24 shrink-0 text-sm leading-tight sm:w-36">{stage.label}</span>
                <span className="relative h-3 flex-1 rounded-sm bg-subtle" aria-hidden="true">
                  {stage.count > 0 && (
                    <span
                      className="absolute inset-y-0 left-0 rounded-sm bg-chart-2"
                      style={{ width: `max(4px, ${(stage.count / top) * 100}%)` }}
                    />
                  )}
                </span>
                <span className="tabular w-10 text-right text-sm font-medium">
                  {formatNumber(stage.count)}
                </span>
                <ChevronRight
                  className="size-4 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                  aria-hidden="true"
                />
              </Link>
              {i < stages.length - 1 && (
                <p className="flex items-center gap-1.5 pl-2 text-xs leading-5 text-muted-foreground sm:pl-[9.5rem]">
                  <ArrowDown className="size-3.5 shrink-0" aria-hidden="true" />
                  {!step || step.rate === null ? (
                    // Repetida em várias etapas vazias, a frase escondia a única com dado: fica só para leitor de tela.
                    <span className="sr-only">Nenhuma entrada nesta etapa no período</span>
                  ) : (
                    <span>
                      <span className="tabular font-medium text-foreground">
                        {pct.format(step.rate)}
                      </span>{' '}
                      avançaram ({formatNumber(step.advanced)} de {formatNumber(step.entered)})
                    </span>
                  )}
                </p>
              )}
            </li>
          );
        })}
      </ol>
    </TooltipProvider>
  );
}
