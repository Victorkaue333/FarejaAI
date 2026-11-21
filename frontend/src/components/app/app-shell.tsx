import type { ReactNode } from 'react';
import { MockModeBanner } from './data-source-badge';
import { Header } from './header';
import { NetworkStatus } from './network-status';
import { Sidebar, SidebarInitScript } from './sidebar';

/**
 * Página com `data-layout="full"` na raiz (Conversas) ocupa todo o espaço abaixo do cabeçalho,
 * sem margem: o shell fica com a altura da janela e cada coluna da página rola sozinha. Por CSS
 * (`:has`), para já sair certo do servidor e não afetar as demais rotas.
 */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh has-data-[layout=full]:h-dvh has-data-[layout=full]:overflow-hidden">
      <SidebarInitScript />
      <a
        href="#conteudo"
        className="sr-only z-50 rounded-md bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Pular para o conteúdo
      </a>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <MockModeBanner />
        <Header />
        <NetworkStatus />
        <main
          id="conteudo"
          tabIndex={-1}
          className="min-w-0 flex-1 px-4 py-6 has-data-[layout=full]:flex has-data-[layout=full]:min-h-0 has-data-[layout=full]:flex-col has-data-[layout=full]:p-0 sm:px-6 lg:px-8"
        >
          <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-6 has-data-[layout=full]:min-h-0 has-data-[layout=full]:max-w-none has-data-[layout=full]:flex-1">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
