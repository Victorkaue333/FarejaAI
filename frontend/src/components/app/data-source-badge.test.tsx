import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DataSourceBadge } from './data-source-badge';
import { PageHeader } from './page-header';

describe('DataSourceBadge', () => {
  it('aparece em modo mock com o texto "Dados fictícios"', () => {
    render(<DataSourceBadge source="mock" />);
    expect(screen.getByTestId('data-source-badge')).toHaveTextContent('Dados fictícios');
  });

  it('não aparece em modo api', () => {
    render(<DataSourceBadge source="api" />);
    expect(screen.queryByTestId('data-source-badge')).toBeNull();
  });

  it('o cabeçalho de página o exibe por padrão (NEXT_PUBLIC_DATA_SOURCE padrão = mock)', () => {
    render(<PageHeader title="Dashboard" description="Visão geral" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByTestId('data-source-badge')).toBeInTheDocument();
  });
});
