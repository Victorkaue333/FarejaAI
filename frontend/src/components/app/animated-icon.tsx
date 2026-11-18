'use client';

/**
 * AnimatedIcon — ícone lucide com animação curta e única (UI-03).
 *
 *   <Button><AnimatedIcon icon={RefreshCw} /> Atualizar</Button>
 *   <AnimatedIcon icon={CircleCheck} playKey={status} trigger="none" className="size-4" />
 *
 * - `icon`: o mesmo componente do lucide-react que a tela já usaria. Se não houver versão
 *   animada abaixo, renderiza o próprio ícone lucide (fallback estrutural, nunca quebra).
 * - `trigger="host"` (padrão): anima em hover, foco e clique do controle mais próximo
 *   (`button`, `a`, `[role=button]`; senão o elemento pai). `"none"`: só por `playKey`.
 * - `playKey`: quando muda depois de montar, toca a animação uma vez (mudança de estado).
 * - `playOnMount`: toca uma vez ao montar (ícone que surge por uma mudança de estado).
 * - Sem loop infinito. Com `prefers-reduced-motion`, nenhuma animação é disparada.
 * - Sempre decorativo (`aria-hidden`): o texto ou o `aria-label` do controle dá o sentido.
 *
 * Desenhos e variantes copiados de lucide-animated (https://lucide-animated.com,
 * github.com/pqoqubbw/icons) — MIT License, Copyright (c) 2024-2026 pqoqubbw. Adaptados:
 * sem `<div>` em volta (inválido dentro de `<button>`), gatilho no controle pai e
 * respeito a reduced motion.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import {
  motion,
  useAnimationControls,
  useReducedMotion,
  type LegacyAnimationControls,
  type Variants,
} from 'motion/react';
import {
  Check,
  CircleCheck,
  FolderPlus,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Upload,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';

type Controls = LegacyAnimationControls;
interface Entry {
  /** Variantes do `<svg>` inteiro (giro); omitido quando só partes animam. */
  root?: Variants;
  draw: (c: Controls) => ReactNode;
}

const spin = (deg: number): Variants => ({
  normal: { rotate: 0, transition: { type: 'spring', stiffness: 250, damping: 25 } },
  animate: { rotate: deg, transition: { type: 'spring', stiffness: 250, damping: 25 } },
});

const DRAW: Variants = {
  normal: { opacity: 1, pathLength: 1, transition: { duration: 0.2 } },
  animate: {
    opacity: [0, 1],
    pathLength: [0, 1],
    transition: { duration: 0.4, opacity: { duration: 0.1 } },
  },
};

const DRAW_STAGGER: Variants = {
  normal: { pathLength: 1, opacity: 1 },
  animate: (i: number) => ({
    pathLength: [0, 1],
    opacity: [0, 1],
    transition: { duration: 0.4, ease: 'easeInOut', delay: i * 0.1 },
  }),
};

const ANIMATED = new Map<LucideIcon, Entry>([
  [
    RefreshCw,
    {
      root: spin(50),
      draw: () => (
        <>
          <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
          <path d="M21 3v5h-5" />
          <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
          <path d="M8 16H3v5" />
        </>
      ),
    },
  ],
  [
    RotateCcw,
    {
      root: spin(-50),
      draw: () => (
        <>
          <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
          <path d="M3 3v5h5" />
        </>
      ),
    },
  ],
  [
    Play,
    {
      draw: (c) => (
        <motion.polygon
          animate={c}
          points="6 3 20 12 6 21 6 3"
          variants={{
            normal: { x: 0, rotate: 0 },
            animate: {
              x: [0, -1, 2, 0],
              rotate: [0, -10, 0, 0],
              transition: { duration: 0.5, times: [0, 0.2, 0.5, 1] },
            },
          }}
        />
      ),
    },
  ],
  [
    Upload,
    {
      draw: (c) => (
        <>
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <motion.g
            animate={c}
            variants={{
              normal: { y: 0 },
              animate: { y: -2, transition: { type: 'spring', stiffness: 200, damping: 10 } },
            }}
          >
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" x2="12" y1="3" y2="15" />
          </motion.g>
        </>
      ),
    },
  ],
  [
    FolderPlus,
    {
      draw: (c) => (
        <>
          <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
          <motion.path
            animate={c}
            custom={1}
            d="M12 10v6"
            initial="normal"
            variants={DRAW_STAGGER}
          />
          <motion.path
            animate={c}
            custom={0}
            d="M9 13h6"
            initial="normal"
            variants={DRAW_STAGGER}
          />
        </>
      ),
    },
  ],
  [
    CircleCheck,
    {
      draw: (c) => (
        <>
          <circle cx="12" cy="12" r="10" />
          <motion.path animate={c} d="m9 12 2 2 4-4" initial="normal" variants={DRAW} />
        </>
      ),
    },
  ],
  [
    Check,
    {
      draw: (c) => <motion.path animate={c} d="M4 12 9 17L20 6" initial="normal" variants={DRAW} />,
    },
  ],
  [
    Send,
    {
      draw: (c) => (
        <motion.g
          animate={c}
          variants={{
            normal: { x: 0, y: 0, scale: 1 },
            animate: { x: 3, y: -3, scale: 0.8, transition: { duration: 0.5 } },
          }}
        >
          <path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z" />
          <path d="m21.854 2.147-10.94 10.939" />
        </motion.g>
      ),
    },
  ],
]);

/** Ícones lucide que têm versão animada (os demais caem no ícone estático). */
export const hasAnimatedVersion = (icon: LucideIcon) => ANIMATED.has(icon);

export function AnimatedIcon({
  icon: Icon,
  className,
  trigger = 'host',
  playKey,
  playOnMount = false,
}: {
  icon: LucideIcon;
  className?: string;
  trigger?: 'host' | 'none';
  playKey?: unknown;
  playOnMount?: boolean;
}) {
  const entry = ANIMATED.get(Icon);
  const controls = useAnimationControls();
  const reduce = useReducedMotion();
  const ref = useRef<SVGSVGElement>(null);
  // Sentinela diferente de qualquer playKey: força a primeira execução do efeito a tocar.
  const lastKey = useRef<unknown>(playOnMount ? Symbol('mount') : playKey);

  useEffect(() => {
    const svg = ref.current;
    if (!entry || reduce || trigger === 'none' || !svg) return;
    const host = svg.closest('button, a, [role="button"]') ?? svg.parentElement;
    if (!host) return;
    const start = () => void controls.start('animate');
    const stop = () => void controls.start('normal');
    const replay = () => {
      controls.set('normal');
      void controls.start('animate');
    };
    host.addEventListener('pointerenter', start);
    host.addEventListener('pointerleave', stop);
    host.addEventListener('focusin', start);
    host.addEventListener('focusout', stop);
    host.addEventListener('click', replay);
    return () => {
      host.removeEventListener('pointerenter', start);
      host.removeEventListener('pointerleave', stop);
      host.removeEventListener('focusin', start);
      host.removeEventListener('focusout', stop);
      host.removeEventListener('click', replay);
    };
  }, [entry, reduce, trigger, controls]);

  useEffect(() => {
    if (Object.is(lastKey.current, playKey)) return;
    lastKey.current = playKey;
    if (!entry || reduce) return;
    controls.set('normal');
    void controls.start('animate');
  }, [playKey, entry, reduce, controls]);

  if (!entry) return <Icon aria-hidden="true" className={className} />;
  return (
    <motion.svg
      ref={ref}
      aria-hidden="true"
      data-animated-icon=""
      className={cn('lucide overflow-visible', className)}
      xmlns="http://www.w3.org/2000/svg"
      width={24}
      height={24}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      animate={entry.root ? controls : undefined}
      initial={entry.root ? 'normal' : undefined}
      variants={entry.root}
    >
      {entry.draw(controls)}
    </motion.svg>
  );
}
