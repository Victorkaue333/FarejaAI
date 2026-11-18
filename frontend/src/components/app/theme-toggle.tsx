'use client';

import { Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { setThemePreference, useResolvedTheme } from './theme';

/**
 * Botão de troca entre tema claro e escuro (DESIGN §10). O estado é comunicado pelo rótulo,
 * que diz o tema de destino; por isso não usa `aria-pressed` (rótulo que muda + pressed
 * leria "Ativar tema claro, pressionado", contraditório — WAI-ARIA APG, Button). O tema
 * atual fica em `data-theme` para estilo e testes. Tamanho fixo (36 px) para não deslocar
 * o layout quando o ícone muda após a hidratação. Voltar a "seguir o sistema" fica no
 * `ThemeMenu` de `./theme`.
 */
export function ThemeToggle({ className }: { className?: string }) {
  const isDark = useResolvedTheme() === 'dark';
  const label = isDark ? 'Ativar tema claro' : 'Ativar tema escuro';
  const Icon = isDark ? Sun : Moon;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={label}
          data-theme={isDark ? 'dark' : 'light'}
          onClick={() => setThemePreference(isDark ? 'light' : 'dark')}
          className={cn('shrink-0', className)}
        >
          <Icon aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
