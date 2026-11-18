'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { listNotifications } from '@/features/notifications/api/notifications';
import { describeError } from '@/lib/api/errors';
import { formatRelative } from '@/lib/format';
import { DataSourceBadge } from './data-source-badge';

export function NotificationsButton() {
  const query = useQuery({ queryKey: ['notifications'], queryFn: listNotifications });
  const unread = query.data?.filter((n) => !n.read).length ?? 0;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={unread ? `Notificações, ${unread} não lida(s)` : 'Notificações'}
        >
          <Bell aria-hidden="true" />
          {unread > 0 && (
            <span
              aria-hidden="true"
              className="absolute top-2 right-2 size-2 rounded-full bg-attention ring-2 ring-background"
            />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0" aria-label="Notificações">
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <p className="text-sm font-semibold">Notificações</p>
          <DataSourceBadge />
        </div>
        <div aria-live="polite" className="max-h-80 overflow-y-auto">
          {query.isPending && (
            <p className="px-4 py-3 text-sm text-muted-foreground">Carregando…</p>
          )}
          {query.isError && (
            <p className="px-4 py-3 text-sm text-muted-foreground">{describeError(query.error)}</p>
          )}
          {query.data?.length === 0 && (
            <p className="px-4 py-3 text-sm text-muted-foreground">Nenhuma notificação.</p>
          )}
          <ul>
            {query.data?.map((n) => (
              <li key={n.id} className="border-b border-border last:border-none">
                <Link href={n.href ?? '#'} className="block px-4 py-3 hover:bg-accent">
                  <p className="text-sm font-medium">
                    {!n.read && <span className="sr-only">Não lida: </span>}
                    {n.title}
                  </p>
                  <p className="text-xs text-muted-foreground">{n.body}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {formatRelative(n.created_at)}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </PopoverContent>
    </Popover>
  );
}
