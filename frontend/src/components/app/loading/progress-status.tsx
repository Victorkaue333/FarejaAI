'use client';

import { useState } from 'react';
import { AlertTriangle, CircleCheck } from 'lucide-react';
import { AnimatedIcon } from '@/components/app/animated-icon';
import { Progress } from 'radix-ui';
import { cn } from '@/lib/utils';
import { Spinner } from './spinner';

/**
 * Estado de tarefa longa (busca de prospecção, indexação RAG, sugestão da IA, preparo de
 * projeto). Nunca inventa porcentagem:
 * - `value` e `max` vindos da API → barra determinada (`role="progressbar"`);
 * - sem eles → indeterminado honesto: spinner + `label` + `stage` (etapa em texto).
 * `label`/`stage` ficam numa região `role="status"` (anunciada ao mudar); `counters`
 * ficam fora dela para o polling não reanunciar números a cada consulta.
 * `state`: `running` (padrão), `done` (o ícone de concluído anima uma vez quando este componente
 * viu a tarefa rodando), `warning` (terminou com ressalva) ou `error`.
 */
export function ProgressStatus({
  label,
  stage,
  state = 'running',
  value,
  max,
  counters,
  className,
}: {
  label: string;
  stage?: string;
  state?: 'running' | 'done' | 'warning' | 'error';
  value?: number;
  max?: number;
  counters?: { label: string; value: string | number }[];
  className?: string;
}) {
  const [sawRunning, setSawRunning] = useState(state === 'running');
  if (state === 'running' && !sawRunning) setSawRunning(true);
  const determinate = state === 'running' && value !== undefined && max !== undefined && max > 0;
  const pct = determinate ? Math.min(100, Math.max(0, Math.round((value / max) * 100))) : 0;
  return (
    <div
      data-state={state}
      className={cn('rounded-lg border border-border bg-card px-3 py-2 text-sm', className)}
    >
      <div className="flex items-center gap-2">
        {state === 'running' ? (
          <Spinner decorative delay={0} className="size-4 text-muted-foreground" />
        ) : state === 'done' ? (
          <AnimatedIcon
            icon={CircleCheck}
            trigger="none"
            playOnMount={sawRunning}
            className="size-4 shrink-0 text-success"
          />
        ) : (
          <AlertTriangle
            className={cn(
              'size-4 shrink-0',
              state === 'warning' ? 'text-attention' : 'text-danger',
            )}
            aria-hidden="true"
          />
        )}
        <p role="status" className="min-w-0">
          <span className="font-medium">{label}</span>
          {stage && <span className="text-muted-foreground"> · {stage}</span>}
        </p>
      </div>
      {determinate && (
        // Radix direto: o `ui/progress` atual não repassa `value` ao Root (sem aria-valuenow).
        <Progress.Root
          value={pct}
          getValueLabel={() => `${value} de ${max}`}
          aria-label={label}
          className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-primary/20"
        >
          <Progress.Indicator
            className="h-full bg-primary transition-transform duration-200"
            style={{ transform: `translateX(-${100 - pct}%)` }}
          />
        </Progress.Root>
      )}
      {counters && counters.length > 0 && (
        <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 pl-6 text-xs text-muted-foreground">
          {counters.map((c) => (
            <div key={c.label} className="flex gap-1">
              <dt>{c.label}:</dt>
              <dd className="tabular font-medium text-foreground">{c.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
