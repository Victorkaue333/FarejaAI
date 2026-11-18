import { cn } from '@/lib/utils';

/**
 * Barras horizontais em HTML (uma série, uma cor): rótulo, barra proporcional e valor escrito ao
 * lado — o número visível dispensa tooltip e a lista já é legível por leitor de tela.
 */
export function BarList({
  items,
  label,
  barClass = 'bg-chart-1',
}: {
  items: { key: string; label: string; value: number; display: string; muted?: boolean }[];
  label: string;
  barClass?: string;
}) {
  const top = Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="flex flex-col gap-2.5" aria-label={label}>
      {items.map((item) => (
        <li key={item.key} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className={cn('truncate', item.muted && 'text-muted-foreground italic')}>
              {item.label}
            </span>
            <span className="tabular shrink-0 font-semibold">{item.display}</span>
          </div>
          <span className="h-2 rounded-sm bg-subtle" aria-hidden="true">
            {item.value > 0 && (
              <span
                className={cn('block h-2 rounded-sm', barClass)}
                style={{ width: `max(4px, ${(item.value / top) * 100}%)` }}
              />
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
