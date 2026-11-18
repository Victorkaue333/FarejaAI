'use client';

import type { LucideIcon } from 'lucide-react';
import { AnimatedIcon } from '@/components/app/animated-icon';
import { Spinner, useDelayedFlag } from './spinner';

/**
 * Ícone de botão de ação: o ícone (animado se houver versão) e, se `busy` durar mais de
 * 150 ms, o spinner no lugar — operação rápida não pisca. O texto do botão dá o sentido.
 *   <Button disabled={send.isPending}><ActionIcon icon={Send} busy={send.isPending} /> Enviar</Button>
 */
export function ActionIcon({
  icon,
  busy = false,
  className,
}: {
  icon: LucideIcon;
  busy?: boolean;
  className?: string;
}) {
  const spin = useDelayedFlag(busy);
  return spin ? (
    <Spinner decorative delay={0} className={className} />
  ) : (
    <AnimatedIcon icon={icon} className={className} />
  );
}
