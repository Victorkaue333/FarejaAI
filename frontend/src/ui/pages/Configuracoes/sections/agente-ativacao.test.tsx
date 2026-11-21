import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Role } from '@/lib/api/provisional';
import { AgentActivationCard, AgentSetupCard, missingSteps } from './agente-ativacao';

// Modo mock (padrão nos testes): mockSettings.agent começa com a versão 1 ativa e sem rascunho.
function renderCards(role: Role) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AgentSetupCard role={role} />
      <AgentActivationCard role={role} onRestored={() => {}} />
    </QueryClientProvider>,
  );
}

describe('missingSteps', () => {
  it('lista as etapas que faltam para simular', () => {
    expect(
      missingSteps({
        config_version: 2,
        status: 'DRAFT',
        revision: 1,
        completed_steps: ['organization', 'ideal_customer'],
        config: {},
      }),
    ).toEqual(['services', 'offer', 'agent_identity']);
  });
});

describe('Ativação do agente (mock)', () => {
  it('vendas lê a versão ativa e o histórico, sem botões de ação', async () => {
    renderCards('sales');
    expect(await screen.findByText(/Versão 1/, { selector: 'dd' })).toBeInTheDocument();
    expect(
      screen.getByText('Sem rascunho: salve uma alteração acima para criar'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Simular e ativar' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Restaurar/ })).toBeNull();
  });

  it('owner: salvar o agente cria rascunho, compara com a ativa, simula e ativa', async () => {
    renderCards('owner');
    const simulate = await screen.findByRole('button', { name: 'Simular e ativar' });
    expect(simulate).toBeDisabled(); // sem rascunho
    const name = await screen.findByRole('textbox', { name: 'Nome do agente' });
    await userEvent.clear(name);
    await userEvent.type(name, 'Bia');
    await userEvent.click(screen.getByRole('button', { name: 'Salvar agente no rascunho' }));
    expect(await screen.findByText('Agente salvo no rascunho.')).toBeInTheDocument();
    expect(await screen.findByText('Versão 2 (revisão 3)')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Ativa × rascunho' })).toHaveTextContent('Bia');
    expect(screen.getByText('legacy')).toBeInTheDocument(); // modo do engine (status fictício)

    await userEvent.click(screen.getByRole('button', { name: 'Simular e ativar' }));
    expect(
      await screen.findByText('Versão 2 ativada: todos os cenários críticos passaram.'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Passou')).toHaveLength(3);
    expect(await screen.findByText('Arquivada')).toBeInTheDocument();
  });

  it('restaurar a versão arquivada cria rascunho e avisa que ainda não vale', async () => {
    renderCards('owner');
    await screen.findByText('Arquivada');
    await userEvent.click(screen.getByRole('button', { name: 'Restaurar versão 1' }));
    expect(
      await screen.findByText(/Versão copiada para o rascunho 3\. Revise e use "Simular e ativar"/),
    ).toBeInTheDocument();
    // com rascunho existente, restaurar pede confirmação
    await userEvent.click(screen.getByRole('button', { name: 'Restaurar versão 2' }));
    expect(screen.getByText('Substituir o rascunho atual?')).toBeInTheDocument();
  });
});
