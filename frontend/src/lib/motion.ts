/**
 * Constantes de movimento (UI-03). Durações de 120 a 220 ms; nunca animar a página inteira.
 * `MotionConfig reducedMotion="user"` (providers.tsx) já zera os deslocamentos quando o
 * sistema pede menos movimento: sobra só a troca de opacidade.
 *
 * Uso: <motion.div {...fadeIn}>conteúdo que acabou de carregar</motion.div>
 */
export const DURATION = { fast: 0.12, base: 0.18, slow: 0.22 } as const;

export const EASE_OUT = [0.16, 1, 0.3, 1] as const;

/** Entrada sutil de um bloco que acabou de montar (troca de aba, dado carregado). */
export const fadeIn = {
  initial: { opacity: 0, y: 4 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: DURATION.base, ease: EASE_OUT },
} as const;
