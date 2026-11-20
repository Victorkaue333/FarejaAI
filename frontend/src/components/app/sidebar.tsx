'use client';

import { useLayoutEffect, useSyncExternalStore } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { NAV_ITEMS } from './nav-items';
import {
  SIDEBAR_STORAGE_KEY,
  SIDEBAR_WIDE_QUERY,
  isCollapsedRoute,
  sidebarInitScript,
} from './sidebar-state';

/*
 * `data-sidebar` no <html> é a fonte da verdade visual (largura, rótulos, logotipo via CSS);
 * o estado React só alimenta aria-expanded, rótulos do botão e dicas. Valor de servidor fixo
 * (expandida) evita aviso de hidratação, como em theme.tsx.
 */
const listeners = new Set<() => void>();
const notifyAll = () => listeners.forEach((notify) => notify());

/** Enquanto a rota recolhe a barra sozinha (Conversas), o botão muda só a tela e não grava preferência. */
let routeCollapsed = false;

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

const readCollapsed = () => document.documentElement.dataset.sidebar === 'collapsed';

/** Mesma regra do `sidebarInitScript`, para quando o script inline não rodou (navegação no cliente). */
function resolveSidebarState() {
  const root = document.documentElement;
  if (root.dataset.sidebar) return;
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(SIDEBAR_STORAGE_KEY);
  } catch {
    /* armazenamento bloqueado: usa o padrão pela largura */
  }
  root.dataset.sidebar =
    stored === 'collapsed' || stored === 'expanded'
      ? stored
      : window.matchMedia(SIDEBAR_WIDE_QUERY).matches
        ? 'expanded'
        : 'collapsed';
  notifyAll();
}

export function setSidebarCollapsed(collapsed: boolean) {
  const value = collapsed ? 'collapsed' : 'expanded';
  document.documentElement.dataset.sidebar = value;
  if (!routeCollapsed) {
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, value);
    } catch {
      /* armazenamento bloqueado: a escolha vale só para esta página */
    }
  }
  notifyAll();
}

/**
 * Conversas em tela cheia: recolhe ao entrar (o script inline já faz isso na primeira pintura) e,
 * ao sair, devolve o estado salvo ou o padrão pela largura. Expandir lá dentro vale até sair.
 */
function useRouteCollapse(active: boolean) {
  useLayoutEffect(() => {
    if (!active) return;
    routeCollapsed = true;
    document.documentElement.dataset.sidebar = 'collapsed';
    notifyAll();
    return () => {
      routeCollapsed = false;
      delete document.documentElement.dataset.sidebar;
      resolveSidebarState();
    };
  }, [active]);
}

const noSubscribe = () => () => {};

/**
 * Script que grava `data-sidebar` antes da pintura. Só existe no HTML do servidor: na hidratação o
 * nó já existe; numa navigação no cliente (ex.: /login → /dashboard) não é criado, porque o React
 * não executa script criado no cliente e avisa no console. Ali vale `resolveSidebarState`.
 */
export function SidebarInitScript() {
  const fromServer = useSyncExternalStore(
    noSubscribe,
    () => false,
    () => true,
  );
  return fromServer ? <script dangerouslySetInnerHTML={{ __html: sidebarInitScript }} /> : null;
}

export function useSidebarCollapsed() {
  useLayoutEffect(resolveSidebarState, []);
  return useSyncExternalStore(subscribe, readCollapsed, () => false);
}

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(href + '/');
}

/**
 * Lista de navegação usada na barra lateral e na gaveta do celular. Com `collapsible`, o rótulo
 * vira texto só para leitor de tela quando a barra recolhe e a dica mostra o nome da rota.
 */
export function NavList({
  collapsible = false,
  onNavigate,
}: {
  collapsible?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname() ?? '';
  const collapsed = useSidebarCollapsed() && collapsible;
  return (
    <ul className="flex flex-col gap-1">
      {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
        const active = isActive(pathname, href);
        return (
          <li key={href}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Link
                  href={href}
                  onClick={onNavigate}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    // px-4 fixo: o ícone fica no mesmo lugar nos dois estados, sem salto ao recolher
                    'relative flex h-11 items-center gap-3 rounded-lg px-4 text-[15px] font-medium text-sidebar-muted transition-colors',
                    'hover:bg-sidebar-active/60 hover:text-sidebar-foreground focus-visible:outline-sidebar-indicator',
                    active && 'bg-sidebar-active text-sidebar-active-foreground',
                  )}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-y-2 left-0 w-1 rounded-full bg-sidebar-indicator"
                    />
                  )}
                  <Icon className="size-5 shrink-0" aria-hidden="true" />
                  <span
                    className={cn(
                      'whitespace-nowrap',
                      collapsible && 'in-data-[sidebar=collapsed]:sr-only',
                    )}
                  >
                    {label}
                  </span>
                </Link>
              </TooltipTrigger>
              {collapsed && <TooltipContent side="right">{label}</TooltipContent>}
            </Tooltip>
          </li>
        );
      })}
    </ul>
  );
}

/** Barra lateral azul-carbono nos dois temas; por isso usa sempre o logotipo -dark (DESIGN §13). */
export function Sidebar() {
  const collapsed = useSidebarCollapsed();
  useRouteCollapse(isCollapsedRoute(usePathname() ?? ''));
  const toggleLabel = collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral';
  return (
    <aside
      id="barra-lateral"
      className={cn(
        'sticky top-0 hidden h-dvh w-60 shrink-0 flex-col overflow-hidden border-r border-border bg-sidebar text-sidebar-foreground md:flex',
        'transition-[width] duration-200 ease-out motion-reduce:transition-none',
        'in-data-[sidebar=collapsed]:w-19',
      )}
    >
      {/* Recolhida (76 px) não cabe logo + botão lado a lado: empilha */}
      <div className="flex h-20 shrink-0 items-center justify-between gap-2 px-4 in-data-[sidebar=collapsed]:h-auto in-data-[sidebar=collapsed]:flex-col in-data-[sidebar=collapsed]:justify-center in-data-[sidebar=collapsed]:py-3">
        <Link href="/dashboard" className="rounded-md">
          <Image
            src="/fareja-logo-horizontal-dark.webp"
            alt="Fareja.AI"
            width={192}
            height={64}
            priority
            className="h-12 w-auto in-data-[sidebar=collapsed]:hidden"
          />
          <Image
            src="/fareja-app-badge-502x502.webp"
            alt="Fareja.AI"
            width={44}
            height={44}
            className="hidden size-11 in-data-[sidebar=collapsed]:block"
          />
        </Link>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-expanded={!collapsed}
              aria-controls="barra-lateral"
              aria-label={toggleLabel}
              onClick={() => setSidebarCollapsed(!collapsed)}
              className="flex size-9 shrink-0 items-center justify-center rounded-lg text-sidebar-muted transition-colors hover:bg-sidebar-active/60 hover:text-sidebar-foreground focus-visible:outline-sidebar-indicator"
            >
              {/* Os dois ícones trocam por CSS para já saírem certos antes da hidratação */}
              <PanelLeftClose
                className="size-5 shrink-0 in-data-[sidebar=collapsed]:hidden"
                aria-hidden="true"
              />
              <PanelLeftOpen
                className="hidden size-5 shrink-0 in-data-[sidebar=collapsed]:block"
                aria-hidden="true"
              />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">{toggleLabel}</TooltipContent>
        </Tooltip>
      </div>
      <nav aria-label="Principal" className="flex-1 overflow-y-auto px-3 py-2">
        <NavList collapsible />
      </nav>
    </aside>
  );
}
