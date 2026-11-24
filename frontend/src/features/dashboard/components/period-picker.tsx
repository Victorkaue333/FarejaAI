'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  customDays,
  MAX_CUSTOM_DAYS,
  type Period,
  type PeriodKey,
  periodBounds,
  periodLabels,
  PERIODS,
} from '../lib/period';

const ALL = 'all';
const item =
  'h-8 px-2 sm:px-2.5 text-xs whitespace-nowrap data-[state=on]:bg-primary data-[state=on]:text-primary-foreground';

/**
 * Seletor de período (Hoje, 7 dias, 30 dias, personalizado). Com `allowAll`, oferece "Qualquer data"
 * (valor null) — usado como filtro opcional no CRM.
 */
export function PeriodPicker({
  value,
  onChange,
  allowAll = false,
  label = 'Período',
}: {
  value: Period | null;
  onChange: (p: Period | null) => void;
  allowAll?: boolean;
  label?: string;
}) {
  const id = useId();
  const [customOpen, setCustomOpen] = useState(value?.period === 'custom');
  const initial = periodBounds(value ?? { period: '7d' });
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [error, setError] = useState<string | null>(null);
  const selected = customOpen ? 'custom' : (value?.period ?? ALL);

  const pick = (v: string) => {
    if (!v) return;
    setError(null);
    if (v === 'custom') return setCustomOpen(true);
    setCustomOpen(false);
    onChange(v === ALL ? null : { period: v as PeriodKey });
  };
  const apply = () => {
    if (!customDays(from, to)) {
      setError(`Escolha datas válidas, com o início antes do fim e até ${MAX_CUSTOM_DAYS} dias.`);
      return;
    }
    setError(null);
    onChange({ period: 'custom', from, to });
  };

  return (
    <div className="flex flex-col items-start gap-2 sm:items-end">
      <ToggleGroup
        type="single"
        value={selected}
        onValueChange={pick}
        aria-label={label}
        className="flex-wrap rounded-lg border border-border-strong p-0.5"
      >
        {allowAll && (
          <ToggleGroupItem value={ALL} className={item}>
            Qualquer data
          </ToggleGroupItem>
        )}
        {PERIODS.map((p) => (
          <ToggleGroupItem key={p} value={p} className={item}>
            {periodLabels[p]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {customOpen && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            apply();
          }}
          aria-label="Período personalizado"
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-from`} className="text-xs">
              De
            </Label>
            <Input
              id={`${id}-from`}
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="h-8 w-36"
              aria-invalid={!!error}
              aria-describedby={error ? `${id}-error` : undefined}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-to`} className="text-xs">
              Até
            </Label>
            <Input
              id={`${id}-to`}
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="h-8 w-36"
              aria-invalid={!!error}
              aria-describedby={error ? `${id}-error` : undefined}
            />
          </div>
          <Button type="submit" size="sm" variant="outline">
            Aplicar
          </Button>
          {error && (
            <p id={`${id}-error`} role="alert" className="basis-full text-xs text-danger">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
