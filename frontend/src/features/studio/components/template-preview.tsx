import type { StudioTemplate } from '@/lib/api/provisional';
import { cn } from '@/lib/utils';

type PaletteColor = StudioTemplate['palette'][number];

// Mapa estático: o Tailwind só gera classes escritas por extenso.
const bg: Record<PaletteColor, string> = {
  carbon: 'bg-brand-carbon',
  petroleum: 'bg-brand-petroleum',
  turquoise: 'bg-brand-turquoise',
  gold: 'bg-brand-gold',
  orange: 'bg-brand-orange',
  cream: 'bg-brand-cream',
};

const DARK: PaletteColor[] = ['carbon', 'petroleum'];

/**
 * Prévia ILUSTRATIVA do template, feita só com blocos e tokens da marca (sem fotos e sem
 * texto sobre cores da paleta). Decorativa: o nome e a descrição ficam fora dela.
 */
export function TemplatePreview({
  template,
  large = false,
}: {
  template: StudioTemplate;
  large?: boolean;
}) {
  const [base = 'carbon', accent = 'gold', cta = 'orange'] = template.palette;
  const ink = DARK.includes(base) ? 'bg-brand-cream' : 'bg-brand-carbon';
  return (
    <div aria-hidden="true" className="overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex items-center gap-1 border-b border-border bg-subtle px-2 py-1.5">
        {[0, 1, 2].map((i) => (
          <span key={i} className="size-1.5 rounded-full bg-border-strong" />
        ))}
        <span className="ml-2 h-2 flex-1 rounded-full bg-card" />
      </div>
      <div className={cn('flex flex-col', bg[base], large ? 'gap-5 p-6' : 'gap-3 p-3')}>
        <div className="flex items-center gap-1.5">
          <span className={cn('rounded-sm', bg[accent], large ? 'size-5' : 'size-3')} />
          <span
            className={cn('rounded-full opacity-90', ink, large ? 'h-2.5 w-16' : 'h-1.5 w-10')}
          />
          <span className="ml-auto flex gap-1.5">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className={cn('rounded-full opacity-60', ink, large ? 'h-1.5 w-8' : 'h-1 w-4')}
              />
            ))}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <div className={cn('flex flex-1 flex-col', large ? 'gap-2.5' : 'gap-1.5')}>
            <span className={cn('w-4/5 rounded-full', ink, large ? 'h-5' : 'h-2.5')} />
            <span className={cn('w-3/5 rounded-full', ink, large ? 'h-5' : 'h-2.5')} />
            <span className={cn('w-2/3 rounded-full opacity-60', ink, large ? 'h-2' : 'h-1.5')} />
            <span className={cn('mt-1 rounded-full', bg[cta], large ? 'h-6 w-28' : 'h-3 w-14')} />
          </div>
          <div className={cn('relative shrink-0', large ? 'size-32' : 'size-16')}>
            <span className={cn('absolute inset-0 rounded-full opacity-90', bg[accent])} />
            <span
              className={cn(
                'absolute right-0 bottom-0 rotate-12 rounded-md',
                bg[cta],
                large ? 'size-12' : 'size-6',
              )}
            />
          </div>
        </div>
        {large && (
          <div className="grid grid-cols-3 gap-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex flex-col gap-2 rounded-md bg-card p-3">
                <span className={cn('size-6 rounded-full', bg[accent])} />
                <span className="h-2 w-4/5 rounded-full bg-border-strong" />
                <span className="h-1.5 w-3/5 rounded-full bg-border" />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
