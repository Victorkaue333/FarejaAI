import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mockDocs } from '@/features/documentos/mocks/documentos';
import type { Role } from '@/lib/api/provisional';
import { parseSettingsTab } from '../ConfiguracoesPage';
import { MarcaSection } from './marca';

const session = vi.hoisted(() => ({ role: 'owner' as Role }));
vi.mock('@/features/auth/hooks/use-session', () => ({
  sessionKey: ['session'],
  useSession: () => ({ data: { user: { id: 'u1' }, role: session.role }, isError: false }),
}));

const wrap = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MarcaSection />
    </QueryClientProvider>,
  );

describe('Configurações → Marca e documentos (SCR-072)', () => {
  it('aba própria em ?tab=marca', () => {
    expect(parseSettingsTab('marca')).toBe('marca');
  });

  it('owner edita e salva os dados de emissão; CNPJ inválido é barrado', async () => {
    session.role = 'owner';
    const user = userEvent.setup();
    wrap();
    const trade = await screen.findByLabelText('Nome fantasia');
    expect(trade).toHaveValue('VK Software');
    await user.clear(trade);
    await user.type(trade, 'VK Software Sites');
    // Prévia do cabeçalho do PDF acompanha o que é digitado.
    expect(
      screen.getByRole('heading', { name: 'Cabeçalho das propostas e contratos em PDF' }),
    ).toBeInTheDocument();
    expect(screen.getByText('VK Software Sites')).toBeInTheDocument();
    const tax = screen.getByLabelText('CNPJ ou CPF (opcional)');
    await user.clear(tax);
    await user.type(tax, '123');
    await user.click(screen.getByRole('button', { name: 'Salvar dados de emissão' }));
    expect(await screen.findByText('CNPJ (14 dígitos) ou CPF (11 dígitos).')).toBeInTheDocument();
    await user.clear(tax);
    await user.click(screen.getByRole('button', { name: 'Salvar dados de emissão' }));
    expect(await screen.findByText('Dados de emissão salvos.')).toBeInTheDocument();
    expect(mockDocs.brand.trade_name).toBe('VK Software Sites');
    expect(screen.getByLabelText('Enviar logotipo')).toHaveAttribute(
      'accept',
      'image/png,image/jpeg',
    );
  });

  it('sales só lê', async () => {
    session.role = 'sales';
    wrap();
    expect(await screen.findByLabelText('Nome fantasia')).toHaveAttribute('readonly');
    expect(
      screen.queryByRole('button', { name: 'Salvar dados de emissão' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Enviar logotipo')).not.toBeInTheDocument();
  });

  it('recarregar recupera o digitado com aviso; Descartar volta ao salvo', async () => {
    session.role = 'owner';
    const user = userEvent.setup();
    const first = wrap();
    const site = await screen.findByLabelText('Site');
    const saved = (site as HTMLInputElement).value;
    await user.clear(site);
    await user.type(site, 'https://novo.exemplo');
    first.unmount();

    wrap();
    expect(await screen.findByLabelText('Site')).toHaveValue('https://novo.exemplo');
    await user.click(screen.getByRole('button', { name: 'Descartar' }));
    expect(screen.getByLabelText('Site')).toHaveValue(saved);
    expect(sessionStorage.length).toBe(0);
  });

  it('outra aba salvou antes: avisa, mantém o digitado e deixa salvar por cima', async () => {
    session.role = 'owner';
    const user = userEvent.setup();
    wrap();
    const site = await screen.findByLabelText('Site');
    await user.clear(site);
    await user.type(site, 'https://minha.versao');
    mockDocs.brand.updated_at = '2026-11-21T12:00:00.000Z'; // a outra aba salvou
    await user.click(screen.getByRole('button', { name: 'Salvar dados de emissão' }));
    expect(await screen.findByText(/salvos em outra aba/)).toBeInTheDocument();
    expect(screen.getByLabelText('Site')).toHaveValue('https://minha.versao');
    await user.click(screen.getByRole('button', { name: 'Manter o meu e salvar por cima' }));
    expect(await screen.findByText('Dados de emissão salvos.')).toBeInTheDocument();
    expect(mockDocs.brand.website).toBe('https://minha.versao');
  });
});
