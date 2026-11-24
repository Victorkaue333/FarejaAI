import Link from 'next/link';
import { ArrowDownRight, ArrowUpRight, ChevronRight, type LucideIcon } from 'lucide-react';
import { formatDeltaPct } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Cartão de indicador (DESIGN §6). Com `fictitious`, o cartão ganha borda tracejada e a
 * legenda "valor fictício" para que um número de mock nunca pareça resultado real.
 * Com `href`, o cartão inteiro vira um link acessível (nome = rótulo + valor + escopo).
 * `scope` diz se o número é foto do momento ("agora") ou do período ("últimos 7 dias").
 * Cartão de indicador é só número (unslop): `icon` e `tone` continuam aceitos por compatibilidade,
 * mas não são mais desenhados.
 */
export function KpiCard({
  label,
  value,
  delta,
  deltaCaption = 'vs. semana anterior',
  fictitious = false,
  scope,
  href,
}: {
  label: string;
  value: string;
  delta?: number | null;
  deltaCaption?: string;
  /** Aceito por compatibilidade; não é exibido. */
  icon?: LucideIcon;
  /** Aceito por compatibilidade; não é exibido. */
  tone?: 'primary' | 'info' | 'attention' | 'highlight';
  fictitious?: boolean;
  scope?: string;
  href?: string;
}) {
  const up = (delta ?? 0) >= 0;
  const Arrow = up ? ArrowUpRight : ArrowDownRight;
  const body = (
    <>
      {/* Escopo sempre abaixo do rótulo: ao lado ele só cabia em parte dos cartões e desalinhava a fileira */}
      <div className="flex flex-col gap-0.5">
        <p className="flex min-w-0 items-center gap-1 text-sm font-medium">
          {label}
          {href && (
            <ChevronRight
              className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
              aria-hidden="true"
            />
          )}
        </p>
        {scope && <span className="text-xs text-muted-foreground">{scope}</span>}
      </div>
      {/* mt-auto: na fileira de cartões de mesma altura, os números ficam na mesma linha */}
      <div className="mt-auto flex flex-wrap items-baseline gap-x-2">
        <span className="tabular font-heading text-xl font-medium sm:text-2xl">{value}</span>
        {delta !== undefined && delta !== null && (
          <span className="tabular inline-flex items-center text-sm font-medium">
            <Arrow className="size-4" aria-hidden="true" />
            <span className="sr-only">{up ? 'alta de' : 'queda de'} </span>
            {formatDeltaPct(delta)}
          </span>
        )}
      </div>
      {delta !== undefined && delta !== null && (
        <p className="text-xs text-muted-foreground">{deltaCaption}</p>
      )}
      {fictitious && <p className="text-xs text-muted-foreground">valor fictício</p>}
    </>
  );
  const className = cn(
    'flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-4 shadow-card',
    fictitious ? 'border-dashed border-border-strong' : 'border-border',
  );
  return href ? (
    <Link
      href={href}
      // nome acessível: rótulo, valor, escopo e aviso de mock numa frase só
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
