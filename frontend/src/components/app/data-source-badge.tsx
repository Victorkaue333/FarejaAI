import { FlaskConical } from 'lucide-react';
import { DATA_SOURCE, type DataSource } from '@/lib/env';
import { cn } from '@/lib/utils';

/**
 * Selo obrigatório em toda vista com dados de mock. No modo `api` não renderiza nada.
 */
export function DataSourceBadge({
  source = DATA_SOURCE,
  className,
  label = 'Dados fictícios',
}: {
  source?: DataSource;
  className?: string;
  label?: string;
}) {
  if (source !== 'mock') return null;
  return (
    <span
      data-testid="data-source-badge"
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border border-dashed border-border-strong bg-tint-highlight px-2.5 py-1 text-xs font-semibold text-foreground',
        className,
      )}
    >
      <FlaskConical className="size-3.5" aria-hidden="true" />
      {label}
    </span>
  );
}
