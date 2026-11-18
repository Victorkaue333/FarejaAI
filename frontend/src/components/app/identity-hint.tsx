import type { IdentitySource } from '@/lib/api/provisional';
import { cn } from '@/lib/utils';

/**
 * ADR-04: depois que o dado da Google expira, o nome exibido é o do contato da conversa
 * (nome/número que o próprio cliente usa no canal). A dica deixa a origem visível.
 */
export function IdentityHint({
  source,
  simulated = false,
  className,
}: {
  source: IdentitySource;
  /** Conversa do canal simulado: o nome é fictício. */
  simulated?: boolean;
  className?: string;
}) {
  if (source !== 'conversation') return null;
  return (
    <span className={cn('block text-xs font-normal text-muted-foreground', className)}>
      {simulated ? 'contato da conversa (simulado)' : 'contato da conversa'}
    </span>
  );
}
