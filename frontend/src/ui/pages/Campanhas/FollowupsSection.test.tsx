import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mockFollowups } from '@/features/followups/api/followups';
import { FollowupsSection } from './FollowupsSection';

const CAMPAIGN = 'a0000000-0000-4000-8000-000000000001';

const wrap = (p: { canEdit: boolean; canAdmin: boolean }) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <FollowupsSection campaignId={CAMPAIGN} {...p} />
    </QueryClientProvider>,
  );

describe('Campanhas → Follow-ups do dia (FR-CAMP-004)', () => {
  it('admin aprova todos os do dia, descarta um e muda o prazo em dias úteis', async () => {
    mockFollowups.items = [];
    const user = userEvent.setup();
    wrap({ canEdit: true, canAdmin: true });
    expect(await screen.findByText('Padaria Sol')).toBeInTheDocument();
    expect(screen.getAllByText(/modelo sem IA: revise antes de aprovar/)).toHaveLength(2);

    const cards = screen.getAllByRole('listitem');
    await user.click(within(cards[1]!).getByRole('button', { name: /Descartar/ }));
    expect(await screen.findByText('Descartado')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Aprovar todos \(1\)/ }));
    expect(await screen.findByText('1 aprovado(s).')).toBeInTheDocument();
    expect(await screen.findByText('Aprovado')).toBeInTheDocument();

    const days = screen.getByLabelText('Follow-up após N dias úteis (0 = desligado)');
    expect(days).toHaveValue(2);
    await user.clear(days);
    await user.type(days, '0');
    expect(screen.getByText(/Desligado: nenhum follow-up/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Salvar prazo/ }));
    expect(await screen.findByText(/Prazo salvo/)).toBeInTheDocument();
    expect(mockFollowups.settings[CAMPAIGN]).toBe(0);
  });

  it('sales revisa e edita, mas não aprova', async () => {
    mockFollowups.items = [];
    wrap({ canEdit: true, canAdmin: false });
    await screen.findByText('Padaria Sol');
    expect(screen.queryByRole('button', { name: /Aprovar/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('textbox')[0]).not.toHaveAttribute('readonly');
  });
});
