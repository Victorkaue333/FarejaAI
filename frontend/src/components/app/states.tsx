import type { ReactNode } from 'react';
import { AlertTriangle, Clock, Inbox, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { isTruncated } from '@/lib/api/adapters';
import { describeError, isApiError } from '@/lib/api/errors';
import { cn } from '@/lib/utils';

export function EmptyState({
  title,
  description,
  action,
  icon,
  className,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-2 px-6 py-10 text-center',
        className,
      )}
    >
      <span className="flex size-11 items-center justify-center rounded-full bg-subtle text-muted-foreground">
        {icon ?? <Inbox className="size-5" aria-hidden="true" />}
      </span>
      <p className="font-medium">{title}</p>
      {description && <p className="max-w-md text-sm text-muted-foreground">{description}</p>}
      {action}
    </div>
  );
}

export function ErrorState({
  error,
  onRetry,
  title = 'Não foi possível carregar',
  className,
}: {
  error: unknown;
  onRetry?: () => void;
  title?: string;
  className?: string;
}) {
  // Funcionalidade ainda sem rota no backend: não é falha, então nada de alerta vermelho nem "tentar novamente".
  if (isApiError(error) && error.code === 'ROUTE_NOT_IN_CONTRACT')
    return (
      <EmptyState
        title="Ainda não disponível"
        description={describeError(error)}
        icon={<Clock className="size-5" aria-hidden="true" />}
        className={className}
      />
    );
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center gap-2 px-6 py-10 text-center',
        className,
      )}
    >
      <span className="flex size-11 items-center justify-center rounded-full bg-tint-danger text-danger">
        <AlertTriangle className="size-5" aria-hidden="true" />
      </span>
      <p className="font-medium">{title}</p>
      <p className="max-w-md text-sm text-muted-foreground">{describeError(error)}</p>
      {isApiError(error) && (
        <p className="text-xs text-muted-foreground">
          Código {error.code} · requisição {error.problem.requestId}
        </p>
      )}
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RotateCw aria-hidden="true" /> Tentar novamente
        </Button>
      )}
    </div>
  );
}

/** Aviso discreto de lista que parou no teto de páginas (adapters.markTruncated): nada some calado. */
export function TruncatedNote({ list, className }: { list: unknown; className?: string }) {
  if (!isTruncated(list)) return null;
  return (
    <p role="status" className={cn('text-xs text-muted-foreground', className)}>
      Lista incompleta: há mais registros no servidor do que esta tela carrega (limite de 2.000).
    </p>
  );
}

export function LoadingSkeleton({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div role="status" aria-label="Carregando" className={cn('flex flex-col gap-3 p-4', className)}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
      <span className="sr-only">Carregando…</span>
    </div>
  );
}

interface QueryLike<T> {
  data: T | undefined;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => unknown;
}

/** Renderiza carregando / erro / vazio / sucesso a partir de um resultado do TanStack Query. */
export function QueryState<T>({
  query,
  isEmpty,
  empty,
  loading,
  children,
}: {
  query: QueryLike<T>;
  isEmpty?: (data: T) => boolean;
  empty?: ReactNode;
  loading?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <>{loading ?? <LoadingSkeleton />}</>;
  if (query.isError || query.data === undefined)
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (isEmpty?.(query.data)) return <>{empty ?? <EmptyState title="Nada por aqui ainda" />}</>;
  return <>{children(query.data)}</>;
}
