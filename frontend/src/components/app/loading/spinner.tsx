'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Atraso padrão antes de mostrar qualquer indicador: operação rápida não pisca loader. */
export const LOADER_DELAY_MS = 150;

/**
 * `true` só depois que `flag` ficou ligado por `delay` ms; volta a `false` na hora.
 * Para trocar o ícone de um botão pelo spinner sem piscar:
 *   const spin = useDelayedFlag(save.isPending);
 *   <Button disabled={save.isPending}>{spin ? <Spinner decorative /> : <Save />} Salvar</Button>
 */
export function useDelayedFlag(flag: boolean, delay = LOADER_DELAY_MS) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!flag) return;
    const t = setTimeout(() => setShown(true), delay);
    return () => {
      clearTimeout(t);
      setShown(false);
    };
  }, [flag, delay]);
  return flag && (delay <= 0 || shown);
}

/**
 * Spinner para ação local curta (enviar, salvar, filtrar, atualizar). Aparece após `delay`
 * ms (padrão 150) e some quando desmontado. Com `prefers-reduced-motion` o giro para, por
 * isso há sempre texto: `label` vai como `role="status"` (oculto por padrão; `showLabel`
 * mostra). `decorative`: só o ícone (sem tamanho próprio; fora de Button passe `size-4`),
 * para quando o texto ao lado já diz "Enviando…".
 */
export function Spinner({
  label = 'Carregando…',
  showLabel = false,
  decorative = false,
  delay = LOADER_DELAY_MS,
  className,
}: {
  label?: string;
  showLabel?: boolean;
  decorative?: boolean;
  delay?: number;
  className?: string;
}) {
  const visible = useDelayedFlag(true, delay);
  if (!visible) return null;
  const icon = (
    <Loader2
      data-slot="spinner"
      aria-hidden="true"
      // decorativo: sem tamanho fixo, o Button dimensiona o svg (size-4, size-3 no xs)
      className={cn('shrink-0 animate-spin', decorative ? className : 'size-4')}
    />
  );
  if (decorative) return icon;
  return (
    <span role="status" className={cn('inline-flex items-center gap-2 text-sm', className)}>
      {icon}
      <span className={showLabel ? undefined : 'sr-only'}>{label}</span>
    </span>
  );
}
