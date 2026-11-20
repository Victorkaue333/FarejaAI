/*
 * Estado da barra lateral (recolhida ou expandida). Fica fora do módulo 'use client' para
 * que o AppShell (componente de servidor) receba a string do script, como em theme-script.ts.
 */
export const SIDEBAR_STORAGE_KEY = 'fareja-sidebar';

/** Sem preferência salva, a barra começa expandida a partir de 1280 px (DESIGN §7). */
export const SIDEBAR_WIDE_QUERY = '(min-width: 1280px)';

/**
 * Rota em tela cheia (Conversas): a barra entra recolhida sem gravar preferência e, ao sair,
 * volta ao que estava salvo (ou ao padrão pela largura). Ver `useRouteCollapse` em sidebar.tsx.
 */
export const SIDEBAR_COLLAPSED_ROUTE = '/conversas';

export const isCollapsedRoute = (pathname: string) =>
  pathname === SIDEBAR_COLLAPSED_ROUTE || pathname.startsWith(SIDEBAR_COLLAPSED_ROUTE + '/');

/**
 * Grava `data-sidebar` no <html> antes da pintura, para a largura já sair certa do servidor
 * (sem salto de layout). A lógica se repete em `resolveSidebarState` (sidebar.tsx), que cobre
 * a navegação no cliente, onde scripts inline não rodam.
 */
export const sidebarInitScript = `(function(){try{var v=null;try{v=localStorage.getItem('${SIDEBAR_STORAGE_KEY}')}catch(e){}var p=location.pathname;if(p==='${SIDEBAR_COLLAPSED_ROUTE}'||p.indexOf('${SIDEBAR_COLLAPSED_ROUTE}/')===0)v='collapsed';document.documentElement.dataset.sidebar=v==='collapsed'||v==='expanded'?v:(matchMedia('${SIDEBAR_WIDE_QUERY}').matches?'expanded':'collapsed')}catch(e){}})();`;
