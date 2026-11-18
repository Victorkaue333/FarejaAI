import Link from 'next/link';
import { ArrowDownRight, ArrowUpRight, ChevronRight, type LucideIcon } from 'lucide-react';
import { formatDeltaPct } from '@/lib/format';
import { cn } from '@/lib/utils';

// Cor da marca só no ícone; o cartão fica na superfície neutra (DESIGN §2, UI-01).
const tones = {
  primary: 'bg-tint-primary',
  info: 'bg-tint-info',
  attention: 'bg-tint-attention',
  highlight: 'bg-tint-highlight',
} as const;

/**
 * Cartão de indicador (DESIGN §6). Com `fictitious`, o cartão ganha borda tracejada e a
 * legenda "valor fictício" para que um número de mock nunca pareça resultado real.
 * Com `href`, o cartão inteiro vira um link acessível (nome = rótulo + valor + escopo).
 * `scope` diz se o número é foto do momento ("agora") ou do período ("últimos 7 dias").
 */
export function KpiCard({
  label,
  value,
  delta,
  deltaCaption = 'vs. semana anterior',
  icon: Icon,
  tone = 'primary',
  fictitious = false,
  scope,
  href,
}: {
  label: string;
  value: string;
  delta?: number | null;
  deltaCaption?: string;
  icon: LucideIcon;
  tone?: keyof typeof tones;
  fictitious?: boolean;
  scope?: string;
  href?: string;
}) {
  const up = (delta ?? 0) >= 0;
  const Arrow = up ? ArrowUpRight : ArrowDownRight;
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-lg text-foreground',
            tones[tone],
          )}
        >
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <span className="flex flex-col items-end gap-0.5 text-right">
          {scope && (
            <span className="rounded-full bg-subtle px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-muted-foreground">
              {scope}
            </span>
          )}
          {fictitious && (
            <span className="text-[11px] font-medium text-muted-foreground">valor fictício</span>
          )}
        </span>
      </div>
      <p className="flex items-center gap-1 text-sm font-medium">
        {label}
        {href && (
          <ChevronRight
            className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
            aria-hidden="true"
          />
        )}
      </p>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="tabular font-heading text-xl font-semibold sm:text-2xl 2xl:text-3xl">
          {value}
        </span>
        {delta !== undefined && delta !== null && (
          <span className="inline-flex items-center text-sm font-medium">
            <Arrow className="size-4" aria-hidden="true" />
            <span className="sr-only">{up ? 'alta de' : 'queda de'} </span>
            {formatDeltaPct(delta)}
          </span>
        )}
      </div>
      {delta !== undefined && delta !== null && (
        <p className="text-xs text-muted-foreground">{deltaCaption}</p>
      )}
    </>
  );
  const className = cn(
    'flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-4 shadow-card',
    fictitious ? 'border-dashed border-border-strong' : 'border-border',
  );
  return href ? (
    <Link
      href={href}
      // nome acessível começa pelo rótulo (o selo de escopo vem antes no visual)
      aria-label={`${label}: ${value}${scope ? ` (${scope})` : ''}${fictitious ? ', valor fictício' : ''}`}
      className={cn(
        className,
        'group hover:border-border-strong hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
      )}
    >
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}
