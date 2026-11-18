import { fireEvent, render, screen } from '@testing-library/react';
import { Inbox, RefreshCw } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnimatedIcon, hasAnimatedVersion } from './animated-icon';
import { ProgressStatus } from './loading';

const motionState = vi.hoisted(() => ({ reduce: false, starts: [] as unknown[] }));

vi.mock('motion/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('motion/react')>();
  return {
    ...actual,
    useReducedMotion: () => motionState.reduce,
    useAnimationControls: () => {
      const c = actual.useAnimationControls();
      const spied = c as typeof c & { spied?: boolean };
      if (!spied.spied) {
        const start = c.start.bind(c);
        c.start = (def, t) => {
          motionState.starts.push(def);
          return start(def, t);
        };
        spied.spied = true;
      }
      return c;
    },
  };
});

beforeEach(() => {
  motionState.reduce = false;
  motionState.starts = [];
});

describe('AnimatedIcon', () => {
  it('cai no ícone lucide estático quando não há versão animada', () => {
    expect(hasAnimatedVersion(Inbox)).toBe(false);
    const { container } = render(<AnimatedIcon icon={Inbox} className="size-4" />);
    const svg = container.querySelector('svg')!;
    expect(svg).toHaveClass('lucide-inbox', 'size-4');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).not.toHaveAttribute('data-animated-icon');
  });

  it('anima no hover e no foco do botão que o contém, como svg decorativo', () => {
    render(
      <button type="button">
        <AnimatedIcon icon={RefreshCw} /> Atualizar
      </button>,
    );
    const button = screen.getByRole('button', { name: 'Atualizar' });
    const svg = button.querySelector('svg')!;
    expect(svg).toHaveAttribute('data-animated-icon');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg.parentElement).toBe(button); // sem <div> em volta
    fireEvent.pointerEnter(button);
    expect(motionState.starts).toContain('animate');
    fireEvent.pointerLeave(button);
    expect(motionState.starts.at(-1)).toBe('normal');
    fireEvent.focusIn(button);
    expect(motionState.starts.at(-1)).toBe('animate');
  });

  it('com prefers-reduced-motion não dispara nenhuma animação', () => {
    motionState.reduce = true;
    const { rerender } = render(
      <button type="button">
        <AnimatedIcon icon={RefreshCw} playKey="a" /> Atualizar
      </button>,
    );
    const button = screen.getByRole('button');
    fireEvent.pointerEnter(button);
    fireEvent.click(button);
    rerender(
      <button type="button">
        <AnimatedIcon icon={RefreshCw} playKey="b" /> Atualizar
      </button>,
    );
    expect(motionState.starts).toEqual([]);
  });

  it('toca uma vez quando playKey muda, não na montagem', () => {
    const { rerender } = render(<AnimatedIcon icon={RefreshCw} trigger="none" playKey="RUNNING" />);
    expect(motionState.starts).toEqual([]);
    rerender(<AnimatedIcon icon={RefreshCw} trigger="none" playKey="COMPLETED" />);
    expect(motionState.starts).toEqual(['animate']);
  });

  it('ProgressStatus: o check de concluído anima só se a tarefa foi vista rodando', () => {
    const { rerender, unmount } = render(<ProgressStatus label="Buscando…" />);
    rerender(<ProgressStatus label="Busca concluída" state="done" />);
    expect(motionState.starts).toEqual(['animate']);
    unmount();
    motionState.starts = [];
    render(<ProgressStatus label="Busca concluída" state="done" />);
    expect(motionState.starts).toEqual([]);
  });
});
