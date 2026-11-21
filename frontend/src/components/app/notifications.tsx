'use client';

import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '@/features/notifications/api/notifications';
import { describeError } from '@/lib/api/errors';
import { formatRelative } from '@/lib/format';
import { DataSourceBadge } from './data-source-badge';
import { TruncatedNote } from './states';

export function NotificationsButton() {
  const query = useQuery({ queryKey: ['notifications'], queryFn: listNotifications });
  const unread = query.data?.filter((n) => !n.read).length ?? 0;
  const queryClient = useQueryClient();
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  const readOne = useMutation({ mutationFn: markNotificationRead, onSettled: refresh });
  const readAll = useMutation({ mutationFn: markAllNotificationsRead, onSettled: refresh });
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
              className="tabular absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-attention px-1 text-[10px] leading-none font-semibold text-attention-foreground ring-2 ring-background"
            >
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0" aria-label="Notificações">
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <p className="text-sm font-semibold">Notificações</p>
          <div className="flex items-center gap-1">
            {unread > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                disabled={readAll.isPending}
                onClick={() => readAll.mutate()}
              >
                Marcar todas como lidas
              </Button>
            )}
            <DataSourceBadge />
          </div>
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
          <TruncatedNote list={query.data} className="px-4 py-2" />
          <ul>
            {query.data?.map((n) => (
              <li key={n.id} className="border-b border-border last:border-none">
                <Link
                  href={n.href ?? '#'}
                  onClick={() => !n.read && readOne.mutate(n.id)}
                  className={`block px-4 py-3 hover:bg-accent ${n.read ? '' : 'bg-tint-primary'}`}
                >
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
