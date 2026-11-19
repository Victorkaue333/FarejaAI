import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { LeadCandidate } from '@/lib/api/contracts';
import { isGooglePlacesContent, isOsmCandidate } from '../lib/display';
import { mockCandidates } from '../mocks/prospecting';
import { CompanyPanel } from './company-panel';
import { SegmentCombobox } from './segment-combobox';

function Harness({ onSubmit }: { onSubmit: (v: string) => void }) {
  const [value, setValue] = useState('');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(value);
      }}
    >
      <label htmlFor="segment">Segmento</label>
      <SegmentCombobox id="segment" value={value} onChange={setValue} />
    </form>
  );
}

describe('campo Segmento (combobox)', () => {
  it('lista os nichos com o grupo de ticket alto primeiro e filtra sem acento enquanto digita', async () => {
    render(<Harness onSubmit={() => {}} />);
    const input = screen.getByRole('combobox', { name: 'Segmento' });
    await userEvent.click(input);
    expect(input).toHaveAttribute('aria-expanded', 'true');
    const groups = within(screen.getByRole('listbox')).getAllByRole('group');
    expect(groups[0]).toHaveAccessibleName('Ticket mais alto');
    expect(within(groups[0]!).getAllByRole('option')[0]).toHaveTextContent('Clínica odontológica');
    await userEvent.type(input, 'clinica');
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Clínica odontológica', 'Clínica médica', 'Clínica veterinária']);
  });

  it('escolhe da lista pelo teclado (setas + Enter) e Esc fecha', async () => {
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    const input = screen.getByRole('combobox', { name: 'Segmento' });
    await userEvent.type(input, 'fisio');
    await userEvent.keyboard('{ArrowDown}');
    expect(input.getAttribute('aria-activedescendant')).toBe(
      screen.getByRole('option', { name: 'Fisioterapia' }).id,
    );
    await userEvent.keyboard('{Enter}');
    expect(input).toHaveValue('Fisioterapia');
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(onSubmit).not.toHaveBeenCalled(); // Enter escolheu a opção, não enviou
    await userEvent.keyboard('{ArrowDown}');
    expect(input).toHaveAttribute('aria-expanded', 'true');
    await userEvent.keyboard('{Escape}');
    expect(input).toHaveAttribute('aria-expanded', 'false');
  });

  it('escolhe com o mouse e aceita nicho livre (Enter envia o texto digitado)', async () => {
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    const input = screen.getByRole('combobox', { name: 'Segmento' });
    await userEvent.type(input, 'solar');
    await userEvent.click(screen.getByRole('option', { name: 'Energia solar' }));
    expect(input).toHaveValue('Energia solar');
    await userEvent.clear(input);
    await userEvent.type(input, 'Estúdio de tatuagem{Enter}');
    expect(onSubmit).toHaveBeenCalledWith('Estúdio de tatuagem');
  });
});

describe('fonte OpenStreetMap', () => {
  const osm: LeadCandidate = {
    ...mockCandidates[0]!,
    source: 'openstreetmap',
    place_id: 'osm:node/123',
    details: null,
  };

  it('dado OSM não é conteúdo da Google (não cai no bloqueio do mapa Google)', () => {
    expect(isOsmCandidate(osm)).toBe(true);
    expect(isGooglePlacesContent(osm)).toBe(false);
    expect(isGooglePlacesContent({ ...osm, source: 'google_places', place_id: 'ChIJ1' })).toBe(
      true,
    );
    expect(isGooglePlacesContent({ source: 'google_places', place_id: 'sim_x' })).toBe(false);
  });

  it('painel mostra a proveniência aberta e detalhes sem custo', () => {
    render(
      <TooltipProvider>
        <CompanyPanel
          candidate={osm}
          onImport={() => {}}
          onOpenConversation={() => {}}
          onFetchDetails={() => {}}
        />
      </TooltipProvider>,
    );
    expect(screen.getByText(/OpenStreetMap \(dados abertos, sem custo\)/)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Buscar detalhes \(sem custo\)/ }),
    ).toBeInTheDocument();
    expect(screen.getByText('Revalidar em')).toBeInTheDocument();
    expect(screen.queryByText(/chamada paga/)).toBeNull();
  });
});
