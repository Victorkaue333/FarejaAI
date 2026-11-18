import { createElement } from 'react';
import {
  BadgeCheck,
  ClipboardList,
  Code2,
  FileBadge,
  LayoutGrid,
  LayoutTemplate,
  Layers,
  ShoppingBag,
  Scissors,
  Stethoscope,
  Store,
  UtensilsCrossed,
  Wrench,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import type { Tone } from '@/components/app/status-badge';
import type { StudioProject, StudioTemplate } from '@/lib/api/provisional';

const nicheIcons: Record<string, LucideIcon> = {
  Barbearia: Scissors,
  Restaurante: UtensilsCrossed,
  Clínica: Stethoscope,
  Loja: ShoppingBag,
  'Landing page': LayoutTemplate,
  Serviços: Wrench,
};

/** Ícone do nicho; createElement evita criar componente dinâmico no render (react-hooks/static-components). */
export function NicheIcon({
  niche,
  className = 'size-4',
}: {
  niche: string | null;
  className?: string;
}) {
  return createElement(niche ? (nicheIcons[niche] ?? Store) : LayoutGrid, {
    className,
    'aria-hidden': true,
  });
}

export const licenseStyle: Record<StudioTemplate['license'], [Tone, LucideIcon, string]> = {
  OWN: ['neutral', BadgeCheck, 'Próprio'],
  LICENSED: ['info', FileBadge, 'Licenciado'],
};

export const projectStatusStyle: Record<StudioProject['status'], [Tone, LucideIcon, string]> = {
  DRAFT: ['attention', ClipboardList, 'Rascunho'],
  IN_PROGRESS: ['info', Code2, 'Em produção'],
  DELIVERED: ['success', Layers, 'Entregue'],
  CANCELLED: ['muted', XCircle, 'Cancelado'],
};
