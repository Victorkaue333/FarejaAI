import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it } from 'vitest';
import { ProposalBuilder } from '@/features/documentos/components/ProposalBuilder';
import { mockDocs } from '@/features/documentos/mocks/documentos';
import { mockLeads } from '@/features/crm/mocks/leads';
import type { Lead } from '@/lib/api/provisional';
import { DocumentosPage } from './DocumentosPage';

/** Modo mock (padrão): montar proposta → aceitar → gerar e emitir contrato → página Documentos. */
const wrap = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>,
  );

const lead: Lead = {
  ...mockLeads.find((l) => l.status === 'INTERESTED')!,
  identity_source: 'confirmed',
  confirmed_name: 'AutoCenter Exemplo (fictício)',
};

beforeAll(() => {
  // jsdom não implementa ResizeObserver (Checkbox/Select do Radix)
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

describe('proposta e contrato (SCR-024/SCR-025)', () => {
  it('monta a proposta com pacote do catálogo, mostra total, WhatsApp e aviso de PDF no mock', async () => {
    const user = userEvent.setup();
    wrap(<ProposalBuilder lead={lead} open onOpenChange={() => {}} />);
    const dialog = await screen.findByRole('dialog', { name: 'Montar proposta' });
    expect(await within(dialog).findByLabelText('Nome da empresa')).toHaveValue(
      'AutoCenter Exemplo (fictício)',
    );

    await user.click(within(dialog).getByRole('checkbox', { name: /Site Profissional/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /Manutenção mensal/ }));
    // "o que inclui" vem do catálogo/pacotes e é editável
    expect(within(dialog).getAllByLabelText(/O que inclui/)[0]).toHaveValue(
      mockDocs.options.services[1]!.includes.join('\n'),
    );
    expect(within(dialog).getByText('Total R$ 1.497,00')).toBeInTheDocument();
    expect(within(dialog).getByText(/mensalidade R\$ 89,00\/mês/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Sem política de desconto/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Gerar proposta' }));
    expect(await within(dialog).findByText(/^PROP-\d{4}-\d{4}$/)).toBeInTheDocument();
    expect(
      (within(dialog).getByLabelText('Mensagem para o WhatsApp') as HTMLTextAreaElement).value,
    ).toContain('segue em anexo');
    await user.click(within(dialog).getByRole('button', { name: 'Baixar PDF' }));
    expect(await within(dialog).findByText(/PDF é gerado pelo backend/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Marcar como enviada' }));
    expect(await within(dialog).findByText('Marcada como enviada.')).toBeInTheDocument();
  });

  it('Documentos: filtra, aceita a proposta, gera e emite o contrato', async () => {
    const user = userEvent.setup();
    wrap(<DocumentosPage />);
    const table = await screen.findByRole('table', { name: 'Propostas e contratos' });
    const row = within(table).getAllByRole('row')[1]!;
    expect(within(row).getByText('Enviada')).toBeInTheDocument();
    expect(within(row).getByText('AutoCenter Exemplo (fictício)')).toBeInTheDocument();

    await user.click(within(row).getByRole('button', { name: /como aceita/ }));
    await user.click(await within(table).findByRole('button', { name: 'Gerar contrato' }));

    const dialog = await screen.findByRole('dialog', { name: 'Contrato de prestação de serviços' });
    expect(
      within(dialog).getByText('MODELO — revisar com advogado antes de usar'),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Foro (cidade)')).toHaveValue('São José do Rio Preto');
    expect(within(dialog).getByLabelText('Rodadas de revisão')).toHaveValue(3);
    await user.click(within(dialog).getByRole('button', { name: 'Emitir contrato' }));
    expect(await within(dialog).findByText('Versões emitidas (imutáveis)')).toBeInTheDocument();
    expect(within(dialog).getByText('Emitido')).toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: 'Marcar como assinado' }),
    ).toBeInTheDocument();

    await waitFor(() =>
      expect(within(table).getAllByText(/^CONT-\d{4}-\d{4}$/).length).toBeGreaterThan(0),
    );
  });
});
