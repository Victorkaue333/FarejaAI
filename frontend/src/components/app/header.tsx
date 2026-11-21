'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { LogOut, Menu } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { logout } from '@/features/auth/api/session';
import { useSession } from '@/features/auth/hooks/use-session';
import { forgetReturnPath } from '@/lib/api/client';
import { isApiError } from '@/lib/api/errors';
import { clearDrafts } from '@/lib/hooks/use-draft';
import { isMock } from '@/lib/env';
import { InitialsAvatar } from './initials-avatar';
import { NotificationsButton } from './notifications';
import { NavList } from './sidebar';
import { ThemeToggle } from './theme-toggle';

const roleLabel = {
  owner: 'Proprietário',
  admin: 'Administrador',
  sales: 'Vendas',
  viewer: 'Leitura',
} as const;

function UserMenu() {
  const sessionQuery = useSession();
  const session = sessionQuery.data;
  const router = useRouter();
  const queryClient = useQueryClient();
  const name = session?.user.name ?? (sessionQuery.isError ? 'Sessão indisponível' : 'Carregando…');
  // Sessão inválida: FR-AUTH-001 exige login antes de qualquer rota de negócio.
  useEffect(() => {
    if (isApiError(sessionQuery.error) && sessionQuery.error.status === 401)
      router.replace('/login');
  }, [sessionQuery.error, router]);
  const suffix = isMock() ? ' (fictício)' : '';
  const onLogout = async () => {
    try {
      await logout();
    } finally {
      queryClient.clear();
      clearDrafts();
      forgetReturnPath();
      router.push('/login');
    }
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className="h-11 gap-2 px-1.5 sm:px-2"
          aria-label={`Conta de ${name}${suffix}`}
        >
          <InitialsAvatar name={session?.user.name ?? '?'} />
          <span className="hidden min-w-0 flex-col items-start leading-tight lg:flex">
            <span className="max-w-56 truncate text-sm font-semibold">
              {name}
              {suffix}
            </span>
            <span className="max-w-40 truncate text-xs text-muted-foreground">
              {session?.organization.name}
            </span>
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <span className="block text-sm font-semibold">
            {name}
            {suffix}
          </span>
          <span className="block text-xs text-muted-foreground">{session?.user.email}</span>
          {session && (
            <span className="block text-xs text-muted-foreground">
              Papel: {roleLabel[session.role]}
            </span>
          )}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onLogout}>
          <LogOut aria-hidden="true" /> Sair
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function MobileNav() {
  const [open, setOpen] = useState(false);
  // A gaveta só existe abaixo de 768 px: ao alargar a janela com ela aberta, fecha (sem sobreposição presa).
  useEffect(() => {
    const media = window.matchMedia('(min-width: 768px)');
    const close = () => media.matches && setOpen(false);
    media.addEventListener('change', close);
    return () => media.removeEventListener('change', close);
  }, []);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="md:hidden"
          aria-label="Abrir menu de navegação"
        >
          <Menu aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" className="w-72 border-none bg-sidebar p-4 text-sidebar-foreground">
        <SheetTitle className="sr-only">Navegação</SheetTitle>
        <SheetDescription className="sr-only">Páginas principais do Fareja.AI</SheetDescription>
        <Image
          src="/fareja-logo-horizontal-dark.webp"
          alt="Fareja.AI"
          width={168}
          height={56}
          className="h-14 w-auto"
        />
        <nav aria-label="Principal" className="mt-4">
          <NavList onNavigate={() => setOpen(false)} />
        </nav>
      </SheetContent>
    </Sheet>
  );
}

export function Header() {
  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-border bg-background/95 px-4 backdrop-blur sm:gap-3 sm:px-6">
      <MobileNav />
      <div className="ml-auto flex items-center gap-1">
        <NotificationsButton />
        <ThemeToggle />
        <UserMenu />
      </div>
    </header>
  );
}
