'use client';

import { useState } from 'react';
import { ChevronDown, ListFilter, Search } from 'lucide-react';
import { IdentityHint } from '@/components/app/identity-hint';
import { InitialsAvatar } from '@/components/app/initials-avatar';
import { EmptyState, TruncatedNote } from '@/components/app/states';
import { ConversationStateBadge } from '@/components/app/status-badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { matchesStateFilter, type StateFilter } from '@/features/conversas/lib/state-filter';
import type { ConversationState } from '@/lib/api/contracts';
import type { Conversation } from '@/lib/api/provisional';
import { conversationStateLabel } from '@/lib/labels';
import { formatRelative, formatTime } from '@/lib/format';
import { cn } from '@/lib/utils';

/** Hora para mensagens de hoje; relativo ("ontem", "há 3 dias") para as anteriores. */
export function formatWhen(iso: string) {
  return new Date(iso).toDateString() === new Date().toDateString()
    ? formatTime(iso)
    : formatRelative(iso);
}

/** Filtros mais usados ficam à vista; os demais estados vão para "Mais filtros". */
const PRIMARY: { key: StateFilter; label: string }[] = [
  { key: 'all', label: 'Todas' },
  { key: 'open', label: 'Abertas' },
  { key: 'HUMAN_PENDING', label: 'Aguardando humano' },
];
const SECONDARY: ConversationState[] = ['AI_ACTIVE', 'HUMAN_ACTIVE', 'AUTOMATION_PAUSED', 'CLOSED'];

export function ConversationList({
  conversations,
  filter,
  onFilterChange,
  selectedId,
  onSelect,
  className,
}: {
  conversations: Conversation[];
  filter: StateFilter;
  onFilterChange: (filter: StateFilter) => void;
  selectedId: string | undefined;
  onSelect: (id: string) => void;
  className?: string;
}) {
  const [term, setTerm] = useState('');
  const needle = term.trim().toLowerCase();
  const count = (f: StateFilter) =>
    conversations.filter((c) => matchesStateFilter(c.state, f)).length;
  const visible = conversations.filter(
    (c) =>
      matchesStateFilter(c.state, filter) &&
      (!needle ||
        [c.company_name, c.contact_name ?? '', c.last_message_preview].some((s) =>
          s.toLowerCase().includes(needle),
        )),
  );
  const secondaryActive = (SECONDARY as StateFilter[]).includes(filter);

  // Pílula: ativa ganha contorno e peso, além da cor (estado nunca só por cor).
  const chip = (active: boolean) =>
    cn(
      'rounded-full border px-3 py-1 text-sm whitespace-nowrap transition-colors',
      active
        ? 'border-primary/50 bg-chip-active font-semibold text-chip-active-foreground'
        : 'border-transparent bg-subtle font-medium text-muted-foreground hover:bg-accent hover:text-foreground',
    );

  return (
    <section
      aria-labelledby="conversas-lista-titulo"
      className={cn('min-h-0 min-w-0 flex-col bg-background', className)}
    >
      <div className="flex shrink-0 flex-col gap-3 px-3 pt-3 pb-2">
        <h2 id="conversas-lista-titulo" className="px-1 text-xl font-bold">
          Conversas{' '}
          <span className="font-normal text-muted-foreground">({conversations.length})</span>
        </h2>
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <label htmlFor="conversas-busca" className="sr-only">
            Buscar conversas
          </label>
          <Input
            id="conversas-busca"
            type="search"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="Pesquisar ou começar uma nova conversa"
            className="h-10 rounded-full border-transparent bg-subtle pl-11 shadow-none"
          />
        </div>
        <div
          role="group"
          aria-label="Filtrar por estado da conversa"
          className="flex flex-wrap items-center gap-2"
        >
          {PRIMARY.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              onClick={() => onFilterChange(f.key)}
              className={chip(filter === f.key)}
            >
              {f.label} ({count(f.key)})
            </button>
          ))}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="xs"
                aria-pressed={secondaryActive}
                className={cn(chip(secondaryActive), 'h-auto gap-1 px-3')}
              >
                <ListFilter aria-hidden="true" />
                {secondaryActive
                  ? `${conversationStateLabel[filter as ConversationState]} (${count(filter)})`
                  : 'Mais filtros'}
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="conversas-theme w-56">
              <DropdownMenuLabel>Outros estados</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={filter}
                onValueChange={(v) => onFilterChange(v as StateFilter)}
              >
                {SECONDARY.map((s) => (
                  <DropdownMenuRadioItem key={s} value={s}>
                    {conversationStateLabel[s]} ({count(s)})
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <TruncatedNote list={conversations} className="px-3 py-1" />

      {visible.length === 0 ? (
        <EmptyState
          title="Nenhuma conversa encontrada"
          description="Ajuste a busca ou o filtro de estado."
          action={
            filter !== 'all' && (
              <Button variant="outline" size="sm" onClick={() => onFilterChange('all')}>
                Ver todas
              </Button>
            )
          }
        />
      ) : (
        <ul aria-label="Lista de conversas" className="min-h-0 flex-1 overflow-y-auto">
          {visible.map((c) => {
            const selected = c.id === selectedId;
            const unread = c.unread_count > 0;
            return (
              <li key={c.id}>
                {/* Linha de mensageiro: avatar fora do divisor, que corre só sob o texto */}
                <button
                  type="button"
                  onClick={() => onSelect(c.id)}
                  aria-current={selected ? 'true' : undefined}
                  className={cn(
                    'flex w-full items-center gap-3 pl-3 text-left transition-colors hover:bg-accent focus-visible:-outline-offset-2',
                    selected && 'bg-tint-primary hover:bg-tint-primary',
                  )}
                >
                  <InitialsAvatar name={c.company_name} className="size-12 text-sm" />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5 border-b border-border py-3 pr-3">
                    <span className="flex items-baseline justify-between gap-2">
                      <span
                        title={c.company_name}
                        className={cn(
                          'truncate text-base',
                          unread && 'font-semibold',
                          c.identity_source === 'unidentified' && 'text-muted-foreground',
                        )}
                      >
                        {c.company_name}
                      </span>
                      <time
                        dateTime={c.last_message_at}
                        className={cn(
                          'shrink-0 text-xs',
                          unread ? 'font-semibold text-foreground' : 'text-muted-foreground',
                        )}
                      >
                        {formatWhen(c.last_message_at)}
                      </time>
                    </span>
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                        {c.last_message_preview}
                      </span>
                      {unread && (
                        <span className="tabular flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">
                          {c.unread_count}
                          <span className="sr-only"> não lidas</span>
                        </span>
                      )}
                    </span>
                    <span className="flex min-w-0 items-center gap-2">
                      <ConversationStateBadge state={c.state} className="px-1.5 py-0 text-[11px]" />
                      <IdentityHint
                        source={c.identity_source}
                        simulated={c.channel === 'SIMULATED'}
                        className="inline truncate"
                      />
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
