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

/**
 * Faixa no topo de toda tela em modo mock: sem NEXT_PUBLIC_DATA_SOURCE=api o app sobe em demonstração,
 * e isso não pode passar despercebido. No modo `api` não renderiza nada.
 */
export function MockModeBanner({ source = DATA_SOURCE }: { source?: DataSource }) {
  if (source !== 'mock') return null;
  return (
    <p
      role="status"
      data-testid="mock-mode-banner"
      className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 border-b border-dashed border-border-strong bg-tint-highlight px-4 py-1.5 text-center text-xs font-medium text-foreground"
    >
      <FlaskConical className="size-3.5 shrink-0" aria-hidden="true" />
      Modo demonstração: tudo aqui é fictício e nada fala com o backend. Para usar dados reais,
      defina NEXT_PUBLIC_DATA_SOURCE=api no frontend/.env.local e reinicie o frontend.
    </p>
  );
}
