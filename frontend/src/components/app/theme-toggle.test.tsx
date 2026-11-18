import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { THEME_STORAGE_KEY } from './theme-script';
import { ThemeToggle } from './theme-toggle';

beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = '';
  // jsdom não implementa ResizeObserver (seta da dica do Radix)
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // jsdom não implementa matchMedia; o sistema começa claro
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});

describe('ThemeToggle', () => {
  it('alterna o tema pelo teclado, persiste a escolha e atualiza o rótulo', async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider>
        <ThemeToggle />
      </TooltipProvider>,
    );
    const button = screen.getByRole('button', { name: 'Ativar tema escuro' });

    button.focus();
    await user.keyboard('{Enter}');

    const root = document.documentElement;
    expect(root).toHaveClass('dark');
    expect(root.dataset.theme).toBe('dark');
    expect(root.style.colorScheme).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(screen.getByRole('button', { name: 'Ativar tema claro' })).toBeInTheDocument();

    await user.keyboard(' ');
    expect(root).not.toHaveClass('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  });
});
