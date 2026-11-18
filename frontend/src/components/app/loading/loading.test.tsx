import { act, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProgressStatus, Spinner, TableSkeleton, useDelayedFlag } from '.';

describe('Spinner', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('não aparece antes de 150 ms (operação rápida não pisca)', () => {
    render(<Spinner label="Salvando…" />);
    expect(screen.queryByRole('status')).toBeNull();
    act(() => vi.advanceTimersByTime(149));
    expect(screen.queryByRole('status')).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole('status')).toHaveTextContent('Salvando…');
  });

  it('decorativo: só o ícone, sem região de status', () => {
    const { container } = render(<Spinner decorative delay={0} />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('useDelayedFlag liga após o atraso e desliga na hora', () => {
    const { result, rerender } = renderHook(({ on }) => useDelayedFlag(on), {
      initialProps: { on: true },
    });
    expect(result.current).toBe(false);
    act(() => vi.advanceTimersByTime(150));
    expect(result.current).toBe(true);
    rerender({ on: false });
    expect(result.current).toBe(false);
    rerender({ on: true });
    expect(result.current).toBe(false); // novo atraso a cada ciclo
  });
});

describe('ProgressStatus', () => {
  it('sem total da API: indeterminado, sem barra nem porcentagem', () => {
    render(
      <ProgressStatus
        label="Buscando empresas…"
        stage="consultando a Places"
        counters={[{ label: 'Chamadas', value: 3 }]}
      />,
    );
    expect(screen.queryByRole('progressbar')).toBeNull();
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Buscando empresas… · consultando a Places');
    expect(status).not.toHaveTextContent('%');
    // contadores fora da região viva: o polling não os reanuncia
    expect(within(status).queryByText('Chamadas:')).toBeNull();
    expect(screen.getByText('Chamadas:')).toBeInTheDocument();
  });

  it('com valor e total reais: barra determinada acessível', () => {
    render(<ProgressStatus label="Indexando documentos" value={3} max={4} />);
    const bar = screen.getByRole('progressbar', { name: 'Indexando documentos' });
    expect(bar).toHaveAttribute('aria-valuenow', '75');
    expect(bar).toHaveAttribute('aria-valuetext', '3 de 4');
  });

  it('concluído não mostra barra', () => {
    render(<ProgressStatus label="Busca concluída" state="done" value={4} max={4} />);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Busca concluída');
  });
});

describe('TableSkeleton', () => {
  it('é uma região de status com texto oculto', () => {
    render(<TableSkeleton rows={2} columns={3} />);
    expect(screen.getByRole('status', { name: 'Carregando' })).toBeInTheDocument();
  });
});
