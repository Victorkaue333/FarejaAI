'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatNumber } from '@/lib/format';

/** Páginas visíveis: primeira, última e vizinhas da atual; o resto vira reticências. */
export function pageList(current: number, count: number): (number | '…')[] {
  const out: (number | '…')[] = [];
  for (let p = 1; p <= count; p++) {
    if (p === 1 || p === count || Math.abs(p - current) <= 1) out.push(p);
    else if (out[out.length - 1] !== '…') out.push('…');
  }
  return out;
}

export function Pagination({
  page,
  pageSize,
  total,
  onChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  onChange: (page: number) => void;
}) {
  const count = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex flex-col gap-3 border-t border-border px-5 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
      <p className="text-muted-foreground" aria-live="polite">
        Mostrando {formatNumber(from)}–{formatNumber(to)} de {formatNumber(total)} empresas
      </p>
      {count > 1 && (
        <nav aria-label="Páginas de resultados" className="flex flex-wrap items-center gap-1">
          <Button
            size="icon-sm"
            variant="outline"
            disabled={page === 1}
            onClick={() => onChange(page - 1)}
            aria-label="Página anterior"
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          {pageList(page, count).map((p, i) =>
            p === '…' ? (
              <span key={`gap-${i}`} aria-hidden="true" className="px-1 text-muted-foreground">
                …
              </span>
            ) : (
              <Button
                key={p}
                size="icon-sm"
                variant={p === page ? 'default' : 'ghost'}
                aria-current={p === page ? 'page' : undefined}
                aria-label={`Página ${p}`}
                onClick={() => onChange(p)}
                className="tabular"
              >
                {p}
              </Button>
            ),
          )}
          <Button
            size="icon-sm"
            variant="outline"
            disabled={page === count}
            onClick={() => onChange(page + 1)}
            aria-label="Próxima página"
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </nav>
      )}
    </div>
  );
}
