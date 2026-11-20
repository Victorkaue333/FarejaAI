import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Cartão de seção. O título já diz o assunto, por isso o ícone não é mais desenhado (unslop):
 * `icon` continua aceito por compatibilidade.
 */
export function SectionCard({
  title,
  description,
  action,
  children,
  className,
  bodyClassName,
  headingLevel = 2,
}: {
  title: string;
  description?: string;
  /** Aceito por compatibilidade; não é exibido. */
  icon?: LucideIcon;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  headingLevel?: 2 | 3;
}) {
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section
      className={cn(
        'flex min-w-0 flex-col rounded-xl border border-border bg-card shadow-card',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3 px-5 pt-5">
        <div className="min-w-0">
          <Heading className="text-lg leading-tight font-semibold">{title}</Heading>
          {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      <div className={cn('min-w-0 flex-1 p-5', bodyClassName)}>{children}</div>
    </section>
  );
}
