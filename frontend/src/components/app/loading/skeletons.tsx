import type { ReactNode } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

/**
 * Esqueletos com o formato do conteúdo real (tokens `bg-skeleton`/`animate-skeleton` via
 * `components/ui/skeleton`). Cada bloco já é uma região `role="status"` com texto oculto;
 * para compor vários num só anúncio, envolva com `SkeletonRegion` e passe `bare`.
 */
export function SkeletonRegion({
  label = 'Carregando',
  className,
  children,
}: {
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div role="status" aria-label={label} className={className}>
      {children}
      <span className="sr-only">{label}…</span>
    </div>
  );
}

function Region({
  bare,
  label,
  className,
  children,
}: {
  bare?: boolean;
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  return bare ? (
    <div className={className}>{children}</div>
  ) : (
    <SkeletonRegion label={label} className={className}>
      {children}
    </SkeletonRegion>
  );
}

interface BlockProps {
  /** Sem `role="status"` próprio (quando dentro de um `SkeletonRegion`). */
  bare?: boolean;
  label?: string;
  className?: string;
}

/** Tabela: linha de cabeçalho + `rows` linhas com `columns` células (a primeira mais larga). */
export function TableSkeleton({
  rows = 5,
  columns = 4,
  ...p
}: BlockProps & { rows?: number; columns?: number }) {
  const cells = (h: string) =>
    Array.from({ length: columns }, (_, c) => (
      <Skeleton key={c} className={cn(h, c === 0 ? 'w-2/5' : 'flex-1')} />
    ));
  return (
    <Region {...p} className={cn('flex flex-col', p.className)}>
      <div className="flex gap-4 border-b border-border px-4 py-3">{cells('h-3')}</div>
      {Array.from({ length: rows }, (_, r) => (
        <div
          key={r}
          className="flex items-center gap-4 border-b border-border px-4 py-3.5 last:border-0"
        >
          {cells('h-4')}
        </div>
      ))}
    </Region>
  );
}

/** Grade de cartões (KPIs, modelos, templates). `cardClassName` ajusta a altura. */
export function CardGridSkeleton({
  count = 4,
  cardClassName,
  ...p
}: BlockProps & { count?: number; cardClassName?: string }) {
  return (
    <Region {...p} className={cn('grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4', p.className)}>
      {Array.from({ length: count }, (_, i) => (
        <div
          key={i}
          className={cn(
            'flex flex-col gap-3 rounded-xl border border-border bg-card p-4',
            cardClassName,
          )}
        >
          <Skeleton className="h-3 w-1/2" />
          <Skeleton className="h-7 w-2/3" />
        </div>
      ))}
    </Region>
  );
}

/** Lista: ícone/avatar + título + linha de apoio (documentos, projetos, histórico). */
export function ListSkeleton({ rows = 4, ...p }: BlockProps & { rows?: number }) {
  return (
    <Region {...p} className={cn('flex flex-col divide-y divide-border', p.className)}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3">
          <Skeleton className="size-9 shrink-0 rounded-full" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        </div>
      ))}
    </Region>
  );
}

/** Detalhe: título + pares rótulo/valor (painel lateral, ficha da empresa). */
export function DetailSkeleton({ fields = 4, ...p }: BlockProps & { fields?: number }) {
  return (
    <Region {...p} className={cn('flex flex-col gap-4', p.className)}>
      <Skeleton className="h-6 w-1/2" />
      {Array.from({ length: fields }, (_, i) => (
        <div key={i} className="flex flex-col gap-1.5">
          <Skeleton className="h-3 w-1/4" />
          <Skeleton className="h-4 w-3/4" />
        </div>
      ))}
    </Region>
  );
}

/** Texto gerado pela IA: parágrafo com a última linha curta (sugestão, resposta, playbook). */
export function TextSkeleton({ lines = 3, ...p }: BlockProps & { lines?: number }) {
  return (
    <Region {...p} className={cn('flex flex-col gap-2', p.className)}>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={cn('h-3.5', i === lines - 1 ? 'w-3/5' : 'w-full')} />
      ))}
    </Region>
  );
}
