import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api/errors';
import { EmpresaSection } from '@/ui/pages/Configuracoes/sections/empresa';
import { UploadDialog } from './knowledge';
import { ConversationLab } from './simulations';

// useDraft só guarda com usuário conhecido: sessão fictícia com id.
vi.mock('@/features/auth/hooks/use-session', () => ({
  useSession: () => ({ data: { role: 'owner', user: { id: 'u1' } }, isError: false }),
}));

const conflict = vi.hoisted(() => ({ next: false }));
vi.mock('@/features/configuracoes/api/configuracoes', async (orig) => {
  const real = await orig<typeof import('@/features/configuracoes/api/configuracoes')>();
  return {
    ...real,
    saveAgentStep: vi.fn(async (...args: Parameters<typeof real.saveAgentStep>) => {
      if (conflict.next) {
        conflict.next = false;
        throw new ApiError({
          type: 'about:blank',
          title: 'Conflict',
          status: 409,
          code: 'DRAFT_REVISION_CONFLICT',
          requestId: 'r',
          detail: 'Rascunho está na revisão 3; recarregue antes de salvar.',
        });
      }
      return real.saveAgentStep(...args);
    }),
  };
});

const KEY = 'fareja:draft:u1:';

function renderIt(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => sessionStorage.clear());

describe('textos longos sobrevivem a recarregar (useDraft)', () => {
  it('laboratório: recupera a mensagem guardada e limpa depois do teste', async () => {
    sessionStorage.setItem(
      `${KEY}agente:laboratorio`,
      JSON.stringify({ message: 'Texto guardado' }),
    );
    renderIt(<ConversationLab />);
    expect(screen.getByRole('textbox', { name: 'Mensagem de teste' })).toHaveValue(
      'Texto guardado',
    );
    expect(screen.getByText(/Rascunho recuperado: esta mensagem/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Executar teste/ }));
    expect(await screen.findByText('Sugestão da IA — rascunho, não enviado')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Mensagem de teste' })).toHaveValue('');
    expect(sessionStorage.getItem(`${KEY}agente:laboratorio`)).toBeNull();
  });

  it('envio de documento: o que é digitado fica guardado até enviar', async () => {
    renderIt(<UploadDialog onDone={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: /Enviar documento/ }));
    await userEvent.type(screen.getByLabelText('Conteúdo'), 'Perguntas e respostas');
    expect(JSON.parse(sessionStorage.getItem(`${KEY}conhecimento:envio:FAQ`)!)).toMatchObject({
      content: 'Perguntas e respostas',
    });
  });

  it('Empresa: conflito de revisão mantém o texto digitado e explica o que fazer', async () => {
    renderIt(<EmpresaSection />);
    const name = await screen.findByLabelText('Nome comercial');
    await userEvent.clear(name);
    await userEvent.type(name, 'Padaria Nova');
    conflict.next = true;
    await userEvent.click(screen.getByRole('button', { name: 'Salvar no rascunho do agente' }));
    expect(await screen.findByText(/Alguém salvou o rascunho antes de você/)).toBeInTheDocument();
    expect(screen.getByLabelText('Nome comercial')).toHaveValue('Padaria Nova');
    expect(sessionStorage.getItem(`${KEY}empresa:agente-perfil`)).toContain('Padaria Nova');
    // salvar de novo dá certo e esquece o rascunho guardado
    await userEvent.click(screen.getByRole('button', { name: 'Salvar no rascunho do agente' }));
    expect(await screen.findByText('Salvo no rascunho do agente.')).toBeInTheDocument();
    expect(sessionStorage.getItem(`${KEY}empresa:agente-perfil`)).toBeNull();
  });

  it('Empresa: restaurar remonta os formulários com o conteúdo restaurado', async () => {
    renderIt(<EmpresaSection />);
    // rascunho do teste anterior tem "Padaria Nova"; a versão 1 ativa tem o nome fictício
    expect(await screen.findByLabelText('Nome comercial')).toHaveValue('Padaria Nova');
    await userEvent.click(screen.getByRole('button', { name: 'Restaurar versão 1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Substituir' }));
    expect(await screen.findByText(/Versão copiada para o rascunho/)).toBeInTheDocument();
    expect(await screen.findByLabelText('Nome comercial')).toHaveValue(
      'Agência Exemplo (fictícia)',
    );
  });
});
