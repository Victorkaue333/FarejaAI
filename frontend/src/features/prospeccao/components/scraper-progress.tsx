'use client';

import { Check, CircleSlash, X } from 'lucide-react';
import { Progress } from 'radix-ui';
import type { ProspectingSearchRequest, ScraperProgress } from '@/lib/api/contracts';
import { formatNumber, formatTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { SCRAPER_STEPS, STAGE_LABEL, stepStates, type StepState } from '../lib/scraper';

const STEP_TEXT: Record<StepState, string> = {
  done: 'concluída',
  current: 'em andamento',
  pending: 'a seguir',
  skipped: 'não pedida',
  stopped: 'interrompida',
};

/** Frase anunciada aos leitores de tela: muda só quando a etapa muda (não a cada linha nem a cada %). */
function stageAnnouncement(progress: ScraperProgress) {
  if (progress.stage === 'done') return `Coleta concluída: ${progress.places} empresas.`;
  if (progress.stage === 'failed') return 'A coleta falhou.';
  if (progress.stage === 'blocked') return 'A coleta foi bloqueada pelo Google.';
  if (progress.stage === 'queued') return 'Coleta na fila.';
  return `Etapa atual: ${STAGE_LABEL[progress.stage]}.`;
}

/**
 * Progresso por etapas da coleta maps_scraper (Mapa → Avaliações → Sites & redes → Pronto) e o
 * registro "Ao vivo". O registro tem `role="log"` com `aria-live="off"`: as linhas não são lidas
 * uma a uma; uma única região `polite` anuncia só a troca de etapa e o fim.
 */
export function ScraperProgressPanel({
  progress,
  request,
}: {
  progress: ScraperProgress;
  request?: ProspectingSearchRequest;
}) {
  const states = stepStates(progress, request);
  const stopped = progress.stage === 'failed' || progress.stage === 'blocked';
  const pct = Math.max(0, Math.min(100, Math.round(progress.percent)));
  return (
    <div className="flex flex-col gap-3" data-testid="scraper-progress">
      <ol className="grid grid-cols-2 gap-2" aria-label="Etapas da coleta">
        {SCRAPER_STEPS.map((step, i) => {
          const st = states[i] ?? 'pending';
          return (
            <li
              key={step.stage}
              aria-current={st === 'current' ? 'step' : undefined}
              className={cn(
                'flex items-center gap-2 rounded-lg border px-3 py-2 text-sm',
                st === 'current' && 'border-primary bg-tint-primary font-medium',
                st === 'done' && 'border-border bg-card',
                st === 'stopped' && 'border-danger bg-tint-danger font-medium',
                (st === 'pending' || st === 'skipped') && 'border-dashed border-border-strong',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-medium',
                  st === 'done' && 'border-transparent bg-success text-success-foreground',
                  st === 'current' && 'border-transparent bg-primary text-primary-foreground',
                  st === 'stopped' && 'border-transparent bg-danger text-danger-foreground',
                  (st === 'pending' || st === 'skipped') && 'border-border-strong',
                )}
              >
                {st === 'done' ? (
                  <Check className="size-3.5" />
                ) : st === 'stopped' ? (
                  <X className="size-3.5" />
                ) : st === 'skipped' ? (
                  <CircleSlash className="size-3.5" />
                ) : (
                  i + 1
                )}
              </span>
              <span className="min-w-0 leading-tight">
                {step.label}
                <span className="block text-xs font-normal text-muted-foreground">
                  {STEP_TEXT[st]}
                </span>
              </span>
            </li>
          );
        })}
      </ol>

      <div className="flex items-center gap-3">
        <Progress.Root
          value={pct}
          getValueLabel={() => `${pct}%`}
          aria-label="Progresso da coleta"
          className="h-2 w-full overflow-hidden rounded-full bg-primary/20"
        >
          <Progress.Indicator
            className={cn(
              'h-full transition-transform duration-300',
              stopped ? 'bg-danger' : 'bg-primary',
            )}
            style={{ transform: `translateX(-${100 - pct}%)` }}
          />
        </Progress.Root>
        <span className="tabular shrink-0 text-sm font-medium">{pct}%</span>
      </div>
      <p className="text-sm text-muted-foreground">
        <span className="tabular font-medium text-foreground">{formatNumber(progress.places)}</span>{' '}
        empresas encontradas até agora
      </p>
      <p role="status" className="sr-only">
        {stageAnnouncement(progress)}
      </p>

      <section aria-labelledby="live-log-title" className="flex flex-col gap-2">
        <h3 id="live-log-title" className="text-sm font-semibold">
          Ao vivo
        </h3>
        {progress.log.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            As etapas aparecem aqui assim que começarem
          </p>
        ) : (
          <ol
            role="log"
            aria-live="off"
            aria-labelledby="live-log-title"
            tabIndex={0}
            className="flex max-h-48 flex-col-reverse gap-1 overflow-y-auto rounded-md bg-subtle p-2 font-mono text-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {/* mais recente no topo (flex-col-reverse mantém a ordem do DOM: mais antiga primeiro) */}
            {progress.log.map((line, i) => (
              <li key={`${line.at}-${i}`} className="flex gap-2">
                <time dateTime={line.at} className="shrink-0 text-muted-foreground">
                  {formatTime(line.at)}
                </time>
                <span className="min-w-0 break-words">{line.message}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
