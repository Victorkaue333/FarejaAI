import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { CandidatesPage } from '@/lib/api/contracts';
import { mockCandidates } from '../mocks/prospecting';
import { CompanyPanel } from './company-panel';
import { DedupBanner, DedupTabs } from './dedup';

const counts: CandidatesPage['counts'] = {
  new: 12,
  previous: 7,
  uncertain: 3,
  previous_by_reason: {
    ALREADY_LEAD: 2,
    CLIENT: 1,
    DO_NOT_CONTACT: 1,
    IN_NEGOTIATION: 1,
    ALREADY_CONTACTED: 1,
    PROPOSAL_REJECTED: 1,
  },
};

describe('deduplicação global na Prospecção (FR-LEAD-005)', () => {
  it('abas mostram as três visões com contagens e trocam a visão', async () => {
    const onChange = vi.fn();
    render(<DedupTabs view="new" counts={counts} onChange={onChange} />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual([
      'Novas (12)',
      'Já prospectadas (7)',
      'Revisar (3)',
    ]);
    expect(screen.getByRole('tab', { name: 'Novas (12)' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await userEvent.click(screen.getByRole('tab', { name: 'Revisar (3)' }));
    expect(onChange).toHaveBeenCalledWith('uncertain');
  });

  it('banner informa quantas foram ocultadas e o motivo de cada uma', async () => {
    const onShow = vi.fn();
    render(<DedupBanner counts={counts} onShowPrevious={onShow} />);
    const banner = screen.getByTestId('dedup-banner');
    expect(banner).toHaveTextContent('7 empresas já prospectadas foram ocultadas');
    expect(banner).toHaveTextContent('2 já é lead');
    expect(banner).toHaveTextContent('1 cliente');
    expect(banner).toHaveTextContent('1 não contatar');
    await userEvent.click(within(banner).getByRole('button', { name: 'Ver já prospectadas' }));
    expect(onShow).toHaveBeenCalled();
  });

  it('banner some quando nada foi filtrado', () => {
    render(
      <DedupBanner counts={{ new: 3, previous: 0, uncertain: 0 }} onShowPrevious={() => {}} />,
    );
    expect(screen.queryByTestId('dedup-banner')).toBeNull();
  });
});

describe('painel da empresa', () => {
  const renderPanel = (status: string) => {
    const candidate = mockCandidates.find((c) => c.prospecting_status === status)!;
    const handlers = { onImport: vi.fn(), onOpenConversation: vi.fn(), onFetchDetails: vi.fn() };
    render(
      <TooltipProvider>
        <CompanyPanel candidate={candidate} {...handlers} />
      </TooltipProvider>,
    );
    return handlers;
  };

  it('DO_NOT_CONTACT desabilita todo contato e explica o motivo', () => {
    renderPanel('DO_NOT_CONTACT');
    expect(screen.getByRole('button', { name: /Mover para CRM/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Enviar para Conversas/ })).toBeDisabled();
    expect(screen.getByTestId('contact-blocked')).toHaveTextContent(/não ser contatada/);
    expect(screen.getByText('Não contatar')).toBeInTheDocument();
  });

  it('empresa já prospectada (cliente) só pode ser consultada', () => {
    renderPanel('CLIENT');
    expect(screen.getByRole('button', { name: /Enviar para Conversas/ })).toBeDisabled();
    expect(screen.getByRole('link', { name: /Ver histórico no CRM/ })).toBeInTheDocument();
  });

  it('empresa nova permite mover para o CRM', async () => {
    const handlers = renderPanel('NEW');
    const button = screen.getByRole('button', { name: /Mover para CRM/ });
    expect(button).toBeEnabled();
    await userEvent.click(button);
    expect(handlers.onImport).toHaveBeenCalled();
  });
});
