import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AgenteIAPage } from './AgenteIAPage';

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AgenteIAPage />
    </QueryClientProvider>,
  );
}

describe('AgenteIAPage (modo mock)', () => {
  it('marca o status como fictício e não oferece campo de URL do Ollama', async () => {
    renderPage();
    const labels = await screen.findAllByText('Status fictício — modo demonstração');
    expect(labels.length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { level: 1, name: 'Agente IA' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'O endereço do Ollama vem da variável de ambiente do servidor (OLLAMA_BASE_URL) e não pode ser editado aqui.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /url/i })).toBeNull();
    expect(screen.queryByRole('textbox', { name: /endereço|ollama/i })).toBeNull();
  });
});
