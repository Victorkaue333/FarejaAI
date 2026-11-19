'use client';

import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { foldText, NICHE_GROUPS } from '../lib/niches';

/**
 * Campo "Segmento" (padrão combobox da WAI-ARIA, lista com autocompletar): sugere os nichos da tabela,
 * filtra enquanto digita e aceita texto livre (o backend cai no sinônimo ou na busca por nome).
 * Setas movem, Enter escolhe a opção ativa, Esc fecha a lista.
 */
export function SegmentCombobox({
  id,
  value,
  onChange,
  onBlur,
  invalid,
  describedBy,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  invalid?: boolean;
  describedBy?: string;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const groups = useMemo(() => {
    const q = foldText(value);
    // Valor igual a uma sugestão (acabou de escolher): mostra a lista inteira ao reabrir.
    const exact = NICHE_GROUPS.some((g) => g.items.some((i) => foldText(i) === q));
    const shown = NICHE_GROUPS.map((g) => ({
      label: g.label,
      items: g.items.filter((i) => !q || exact || foldText(i).includes(q)),
    })).filter((g) => g.items.length > 0);
    // start = índice global da 1ª opção do grupo (aria-activedescendant).
    return shown.map((g, gi) => ({
      ...g,
      start: shown.slice(0, gi).reduce((n, x) => n + x.items.length, 0),
    }));
  }, [value]);
  const options = groups.flatMap((g) => g.items);
  const optionId = (i: number) => `${listId}-opt-${i}`;
  const expanded = open && options.length > 0;

  const choose = (item: string) => {
    onChange(item);
    setOpen(false);
    setActive(-1);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!options.length) return;
      setOpen(true);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((a) => (a + step + options.length) % options.length);
    } else if (e.key === 'Enter' && expanded && active >= 0) {
      e.preventDefault(); // escolhe a opção; sem opção ativa, o Enter envia o formulário
      choose(options[active]!);
    } else if (e.key === 'Escape' && expanded) {
      e.preventDefault();
      setOpen(false);
      setActive(-1);
    }
  };

  return (
    <div className="relative">
      <Input
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={expanded && active >= 0 ? optionId(active) : undefined}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        autoComplete="off"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          setActive(-1);
          onBlur?.();
        }}
        onKeyDown={onKeyDown}
      />
      <ul
        id={listId}
        role="listbox"
        aria-label="Nichos sugeridos"
        hidden={!expanded}
        className="absolute top-full right-0 left-0 z-20 mt-1 max-h-64 overflow-y-auto rounded-md border border-border bg-popover p-1 text-sm text-popover-foreground shadow-overlay"
      >
        {groups.map((g) => (
          <li key={g.label} role="presentation">
            <ul role="group" aria-label={g.label}>
              <li
                role="presentation"
                className="px-2 pt-1.5 pb-1 text-xs font-semibold text-muted-foreground"
              >
                {g.label}
              </li>
              {g.items.map((item, n) => {
                const i = g.start + n;
                return (
                  <li
                    key={item}
                    id={optionId(i)}
                    role="option"
                    aria-selected={i === active}
                    // mousedown: escolhe antes do blur do campo fechar a lista
                    onMouseDown={(e) => {
                      e.preventDefault();
                      choose(item);
                    }}
                    onMouseEnter={() => setActive(i)}
                    className={cn(
                      'cursor-pointer rounded-sm px-2 py-1.5',
                      i === active && 'bg-accent text-accent-foreground',
                    )}
                  >
                    {item}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}
