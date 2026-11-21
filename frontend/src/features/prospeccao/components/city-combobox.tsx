'use client';

import { useId, useMemo, useState, type KeyboardEvent, type Ref } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

type CitiesLib = typeof import('../lib/cities');
// Lista do IBGE (~74 KB) só sob demanda; uma promessa para todos os campos da página.
let citiesLib: Promise<CitiesLib> | null = null;
const loadCities = () =>
  (citiesLib ??= import('../lib/cities').catch((e: unknown) => {
    citiesLib = null; // falhou: tenta de novo no próximo foco
    throw e;
  }));

/**
 * Campo "Cidade" (mesmo padrão combobox do Nicho): a partir de 2 letras sugere até 8 municípios do
 * IBGE, sem acento/caixa. Escolher preenche "Cidade - UF"; texto livre (distrito, bairro) continua
 * valendo. Setas movem, Enter escolhe a opção ativa (sem opção ativa envia o formulário), Esc fecha.
 */
export function CityCombobox({
  id,
  value,
  onChange,
  onBlur,
  invalid,
  describedBy,
  inputRef,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  invalid?: boolean;
  describedBy?: string;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const listId = useId();
  const [lib, setLib] = useState<CitiesLib | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const load = () => {
    if (!lib) loadCities().then(setLib, () => {}); // sem a lista, o campo segue como texto livre
  };
  const options = useMemo(() => (lib ? lib.suggestCities(value) : []), [lib, value]);
  const optionId = (i: number) => `${listId}-opt-${i}`;
  const expanded = open && options.length > 0;
  const typed = value.trim().length >= 2;
  const status =
    !open || !typed
      ? ''
      : !lib
        ? 'Carregando cidades…'
        : !options.length
          ? 'Nenhuma cidade sugerida'
          : options.length === 1
            ? '1 cidade sugerida'
            : `${options.length} cidades sugeridas`;

  const choose = (i: number) => {
    if (!lib) return;
    onChange(lib.cityValue(options[i]!));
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
      choose(active);
    } else if (e.key === 'Escape' && expanded) {
      e.preventDefault();
      setOpen(false);
      setActive(-1);
    }
  };

  return (
    <div className="relative">
      <Input
        ref={inputRef}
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
          load();
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => {
          load();
          setOpen(true);
        }}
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
        aria-label="Cidades sugeridas"
        hidden={!expanded}
        className="absolute top-full right-0 left-0 z-20 mt-1 max-h-64 overflow-y-auto rounded-md border border-border bg-popover p-1 text-sm text-popover-foreground shadow-overlay"
      >
        {options.map((c, i) => (
          <li
            key={`${c.name}|${c.uf}`}
            id={optionId(i)}
            role="option"
            aria-selected={i === active}
            // mousedown: escolhe antes do blur do campo fechar a lista
            onMouseDown={(e) => {
              e.preventDefault();
              choose(i);
            }}
            onMouseEnter={() => setActive(i)}
            className={cn(
              'cursor-pointer rounded-sm px-2 py-1.5 break-words',
              i === active && 'bg-accent text-accent-foreground',
            )}
          >
            {lib?.cityLabel(c)}
          </li>
        ))}
      </ul>
      <p role="status" className="sr-only">
        {status}
      </p>
    </div>
  );
}
