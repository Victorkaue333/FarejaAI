import { initials } from '@/lib/format';
import { cn } from '@/lib/utils';

const tones = [
  'bg-info text-info-foreground',
  'bg-primary text-primary-foreground',
  'bg-highlight text-highlight-foreground',
  'bg-attention text-attention-foreground',
] as const;

/** Avatar só com iniciais: o produto não usa fotos de pessoas. */
export function InitialsAvatar({ name, className }: { name: string; className?: string }) {
  const tone = tones[[...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % tones.length];
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
        tone,
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}
