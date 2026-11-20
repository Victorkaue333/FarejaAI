import { act } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Sidebar, SidebarInitScript } from './sidebar';
import { SIDEBAR_STORAGE_KEY, sidebarInitScript } from './sidebar-state';

const route = vi.hoisted(() => ({ path: '/crm' }));
vi.mock('next/navigation', () => ({ usePathname: () => route.path }));

function mockWideScreen(wide: boolean) {
  window.matchMedia = vi.fn().mockReturnValue({
    matches: wide,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
}

const renderSidebar = () =>
  render(
    <TooltipProvider>
      <Sidebar />
    </TooltipProvider>,
  );

beforeEach(() => {
  route.path = '/crm';
  localStorage.clear();
  delete document.documentElement.dataset.sidebar;
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  mockWideScreen(true);
});

describe('Sidebar', () => {
  it('recolhe e expande pelo botão, persiste a escolha e mantém as sete rotas', async () => {
    const user = userEvent.setup();
    const { unmount } = renderSidebar();
    const toggle = screen.getByRole('button', { name: 'Recolher menu lateral' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAttribute('aria-controls', 'barra-lateral');
    expect(document.getElementById('barra-lateral')).toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAccessibleName('Expandir menu lateral');
    expect(document.documentElement.dataset.sidebar).toBe('collapsed');
    expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe('collapsed');
    // Recolhida, cada link continua com o nome da rota (rótulo vira texto para leitor de tela)
    const nav = screen.getByRole('navigation', { name: 'Principal' });
    const links = Array.from(nav.querySelectorAll('a')).map((a) => a.textContent);
    expect(links).toEqual([
      'Dashboard',
      'Prospecção',
      'Campanhas',
      'Conversas',
      'CRM',
      'Documentos',
      'Agente IA',
      'Studio',
      'Configurações',
    ]);
    expect(screen.getByRole('link', { name: 'CRM' })).toHaveAttribute('aria-current', 'page');

    // Dica com o nome da rota ao focar o ícone (o foco está no botão; o próximo é Dashboard)
    await user.tab();
    expect(await screen.findByRole('tooltip', { name: 'Dashboard' })).toBeInTheDocument();

    unmount();
    renderSidebar();
    expect(screen.getByRole('button', { name: 'Expandir menu lateral' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Expandir menu lateral' }));
    expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe('expanded');
    expect(document.documentElement.dataset.sidebar).toBe('expanded');
  });

  it('lê a preferência salva quando o script inline não rodou (navegação no cliente)', () => {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, 'collapsed');
    renderSidebar();
    expect(document.documentElement.dataset.sidebar).toBe('collapsed');
    expect(screen.getByRole('button', { name: 'Expandir menu lateral' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('script de início só sai do servidor: hidrata sem aviso e não é criado no cliente', async () => {
    const error = vi.spyOn(console, 'error');
    const html = renderToString(<SidebarInitScript />);
    expect(html).toContain('<script>');
    const container = document.createElement('div');
    container.innerHTML = html;
    await act(async () => {
      hydrateRoot(container, <SidebarInitScript />);
    });
    expect(container.querySelector('script')).toBeNull(); // removido depois de hidratar
    render(<SidebarInitScript />); // navegação no cliente
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('sem preferência, começa recolhida abaixo de 1280 px', () => {
    mockWideScreen(false);
    renderSidebar();
    expect(document.documentElement.dataset.sidebar).toBe('collapsed');
  });

  it('Conversas recolhe ao entrar, aceita expandir lá dentro e restaura ao sair sem gravar', async () => {
    const user = userEvent.setup();
    localStorage.setItem(SIDEBAR_STORAGE_KEY, 'expanded');
    const { rerender } = renderSidebar();
    expect(document.documentElement.dataset.sidebar).toBe('expanded');

    route.path = '/conversas';
    rerender(
      <TooltipProvider>
        <Sidebar />
      </TooltipProvider>,
    );
    expect(document.documentElement.dataset.sidebar).toBe('collapsed');

    await user.click(screen.getByRole('button', { name: 'Expandir menu lateral' }));
    expect(document.documentElement.dataset.sidebar).toBe('expanded');
    await user.click(screen.getByRole('button', { name: 'Recolher menu lateral' }));
    expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe('expanded'); // nada gravado em Conversas

    route.path = '/crm';
    rerender(
      <TooltipProvider>
        <Sidebar />
      </TooltipProvider>,
    );
    expect(document.documentElement.dataset.sidebar).toBe('expanded');
    expect(screen.getByRole('button', { name: 'Recolher menu lateral' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('script de início já recolhe em /conversas sem tocar na preferência', () => {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, 'expanded');
    window.history.pushState({}, '', '/conversas?c=1');
    new Function(sidebarInitScript)();
    expect(document.documentElement.dataset.sidebar).toBe('collapsed');
    window.history.pushState({}, '', '/crm');
    delete document.documentElement.dataset.sidebar;
    new Function(sidebarInitScript)();
    expect(document.documentElement.dataset.sidebar).toBe('expanded');
    expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe('expanded');
  });
});
