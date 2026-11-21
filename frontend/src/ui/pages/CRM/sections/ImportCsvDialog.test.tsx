import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LeadImportPreview, LeadImportReport } from '@/lib/api/contracts';
import { ImportCsvDialog } from './ImportCsvDialog';

const api = vi.hoisted(() => ({ previewLeadImport: vi.fn(), importLeads: vi.fn() }));
vi.mock('@/features/auth/hooks/use-session', () => ({
  sessionKey: ['session'],
  useSession: () => ({ data: { user: { id: 'u1' }, role: 'owner' } }),
}));
vi.mock('@/features/crm/api/lead-import', () => api);

const PREVIEW: LeadImportPreview = {
  encoding: 'windows-1252',
  delimiter: ';',
  has_header: true,
  columns: [
    { index: 0, name: 'Nome' },
    { index: 1, name: 'Telefone' },
    { index: 2, name: 'Cidade' },
  ],
  sample_rows: [
    { line: 2, cells: ['Padaria Pão Quente (fictícia)', '(11) 90000-0001', 'São Paulo'] },
  ],
  total_rows: 3,
  suggested_mapping: { name: 0, phone: 1, city: 2, address: null },
};
const REPORT: LeadImportReport = {
  import_id: 'b5f0c1de-0000-4000-8000-000000000001',
  replayed: false,
  total_rows: 3,
  counts: { created: 1, duplicates: 1, review: 0, suppressed: 0, invalid: 1 },
  rows: [
    { line: 3, outcome: 'duplicate', reason: 'DUPLICATE_IN_FILE', first_line: 2 },
    { line: 4, outcome: 'invalid', reason: 'PHONE_INVALID' },
  ],
};

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  render(
    <QueryClientProvider client={client}>
      <ImportCsvDialog />
    </QueryClientProvider>,
  );
  return { invalidate, user: userEvent.setup() };
}

beforeEach(() => {
  api.previewLeadImport.mockReset().mockResolvedValue(PREVIEW);
  api.importLeads.mockReset().mockResolvedValue(REPORT);
});

describe('Importar CSV no CRM (FR-LEAD-006)', () => {
  it('arquivo → mapeamento sugerido com amostra → relatório; invalida o CRM', async () => {
    const { invalidate, user } = setup();
    await user.click(screen.getByRole('button', { name: 'Importar CSV' }));
    expect(screen.getByText(/Passo 1 de 3/)).toBeInTheDocument();

    const file = new File(['Nome;Telefone\n'], 'empresas.csv', { type: 'text/csv' });
    await user.upload(screen.getByLabelText('Arquivo CSV'), file);
    expect(screen.getByText(/Arquivo recebido: empresas\.csv/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(api.previewLeadImport).toHaveBeenCalledWith({ file });

    expect(await screen.findByText(/Passo 2 de 3/)).toBeInTheDocument();
    expect(screen.getByText(/3 linhas · separador ";" · Windows-1252/)).toBeInTheDocument();
    expect(
      screen.getByRole('combobox', { name: 'Nome da empresa (obrigatório)' }),
    ).toHaveTextContent('Nome');
    expect(screen.getByRole('combobox', { name: 'E-mail' })).toHaveTextContent('Não importar');
    expect(screen.getByText('Padaria Pão Quente (fictícia)')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Segmento padrão (opcional)'), 'sem site');
    await user.click(screen.getByRole('button', { name: 'Importar 3 linhas' }));
    expect(api.importLeads).toHaveBeenCalledWith(
      { file },
      PREVIEW.suggested_mapping,
      'sem site',
      expect.any(String),
    );

    expect(await screen.findByText(/Passo 3 de 3/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('1 de 3 linhas viraram leads novos.');
    expect(screen.getByText(/repete a linha 2 do arquivo/)).toBeInTheDocument();
    expect(screen.getByText(/telefone inválido/)).toBeInTheDocument();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['crm'] });
  });

  it('arrastar e soltar e texto colado; sem nada → erro ligado por aria-describedby', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Importar CSV' }));
    await user.click(screen.getByRole('button', { name: 'Continuar' }));
    const textarea = screen.getByLabelText('Ou cole aqui o conteúdo da planilha');
    const error = screen.getByText('Escolha um arquivo CSV ou cole o conteúdo da planilha.');
    expect(textarea).toHaveAttribute('aria-invalid', 'true');
    expect(textarea.getAttribute('aria-describedby')).toBe(error.parentElement?.id);

    const dropped = new File(['a;b'], 'solto.csv', { type: 'text/csv' });
    fireEvent.drop(screen.getByTestId('csv-dropzone'), { dataTransfer: { files: [dropped] } });
    expect(screen.getByText(/Arquivo recebido: solto\.csv/)).toBeInTheDocument();

    await user.type(textarea, 'Nome;Telefone');
    expect(screen.queryByText(/Arquivo recebido/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(api.previewLeadImport).toHaveBeenCalledWith({ text: 'Nome;Telefone' });
  });

  it('fechar antes de importar guarda o texto colado; depois de importar ele some', async () => {
    const { user } = setup();
    const pasted = () => screen.getByLabelText('Ou cole aqui o conteúdo da planilha');
    await user.click(screen.getByRole('button', { name: 'Importar CSV' }));
    await user.type(pasted(), 'Nome;Telefone');
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Importar CSV' }));
    expect(pasted()).toHaveValue('Nome;Telefone');

    await user.click(screen.getByRole('button', { name: 'Continuar' }));
    await user.click(await screen.findByRole('button', { name: 'Importar 3 linhas' }));
    await screen.findByText(/Passo 3 de 3/);
    await user.click(screen.getByRole('button', { name: 'Concluir' }));
    await user.click(screen.getByRole('button', { name: 'Importar CSV' }));
    expect(pasted()).toHaveValue('');
  });

  it('sem coluna de nome não importa; erro do backend aparece', async () => {
    api.previewLeadImport.mockResolvedValue({ ...PREVIEW, suggested_mapping: { phone: 1 } });
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Importar CSV' }));
    await user.type(screen.getByLabelText('Ou cole aqui o conteúdo da planilha'), 'x;y');
    await user.click(screen.getByRole('button', { name: 'Continuar' }));
    await user.click(await screen.findByRole('button', { name: 'Importar 3 linhas' }));
    expect(screen.getByText('Escolha a coluna com o nome da empresa.')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Nome da empresa (obrigatório)' })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(api.importLeads).not.toHaveBeenCalled();
  });
});
