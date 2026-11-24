'use client';

import { IdentityHint } from '@/components/app/identity-hint';
import { NameReviewBadge } from './NameReview';
import { useState } from 'react';
import { MapPin } from 'lucide-react';
import { InitialsAvatar } from '@/components/app/initials-avatar';
import { LeadStatusBadge, Pill } from '@/components/app/status-badge';
import type { LeadStatus } from '@/lib/api/contracts';
import type { Lead, Opportunity } from '@/lib/api/provisional';
import { formatBRL } from '@/lib/format';
import { cn } from '@/lib/utils';
import { MoveMenu } from './MoveMenu';

/**
 * Colunas sobre grupos de LeadStatus: os estágios próprios de oportunidade estão
 * PENDENTES no plano da fundação (§7). Soltar numa coluna pede a transição para o
 * estado-alvo da coluna; o backend valida (409 explicado).
 */
export const KANBAN_COLUMNS: {
  id: string;
  title: string;
  statuses: LeadStatus[];
  dropTarget: LeadStatus;
}[] = [
  { id: 'new', title: 'Novo lead', statuses: ['NEW', 'RESEARCHED'], dropTarget: 'RESEARCHED' },
  {
    id: 'qualification',
    title: 'Qualificação',
    statuses: ['QUALIFIED', 'CONTACT_ALLOWED'],
    dropTarget: 'QUALIFIED',
  },
  {
    id: 'conversation',
    title: 'Em conversa',
    statuses: ['CONTACTED', 'REPLIED', 'INTERESTED'],
    dropTarget: 'INTERESTED',
  },
  { id: 'proposal', title: 'Proposta', statuses: ['PROPOSAL'], dropTarget: 'PROPOSAL' },
  { id: 'closed', title: 'Fechado', statuses: ['WON', 'LOST'], dropTarget: 'WON' },
];

export function Kanban({
  leads,
  opportunities,
  onOpen,
  onMove,
  busy,
}: {
  leads: Lead[];
  opportunities: Opportunity[];
  onOpen: (lead: Lead) => void;
  onMove: (lead: Lead, to: LeadStatus, reason?: string) => void;
  busy: boolean;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<string | null>(null);
  const valueOf = (lead: Lead) =>
    opportunities.find((o) => o.lead_id === lead.id)?.value_amount ?? null;

  return (
    <div className="relative -mx-1 overflow-x-auto px-1 pb-2">
      <div className="grid min-w-[920px] grid-cols-5 gap-3">
        {KANBAN_COLUMNS.map((col) => {
          const cards = leads.filter((l) => col.statuses.includes(l.status));
          const total = cards.reduce((sum, l) => sum + (valueOf(l) ?? 0), 0);
          return (
            <section
              key={col.id}
              aria-labelledby={`col-${col.id}`}
              onDragOver={(e) => {
                e.preventDefault();
                setOverCol(col.id);
              }}
              onDragLeave={() => setOverCol(null)}
              onDrop={(e) => {
                e.preventDefault();
                setOverCol(null);
                const lead = leads.find((l) => l.id === dragId);
                if (lead && !col.statuses.includes(lead.status)) onMove(lead, col.dropTarget);
                setDragId(null);
              }}
              className={cn(
                'flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-subtle p-2',
                overCol === col.id && 'border-ring ring-2 ring-ring',
              )}
            >
              <header className="px-1 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 id={`col-${col.id}`} className="text-sm font-semibold">
                    {col.title}
                  </h3>
                  <span className="tabular text-xs text-muted-foreground">{cards.length}</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {total ? `${formatBRL(total)} em propostas` : 'sem valor informado'}
                </p>
              </header>
              <ul className="flex flex-col gap-2">
                {cards.map((lead) => {
                  const value = valueOf(lead);
                  return (
                    <li
                      key={lead.id}
                      draggable
                      onDragStart={() => setDragId(lead.id)}
                      onDragEnd={() => setDragId(null)}
                      className={cn(
                        'rounded-lg border border-border bg-card p-3 shadow-card',
                        dragId === lead.id && 'opacity-60',
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => onOpen(lead)}
                        className="flex w-full items-start gap-2 text-left"
                      >
                        <InitialsAvatar name={lead.company_name} className="size-8" />
                        <span className="min-w-0">
                          {/* Até 2 linhas: nome longo (ex.: sem identificação) não estica o cartão; o texto inteiro fica na dica */}
                          <span
                            title={lead.company_name}
                            className="line-clamp-2 text-sm font-medium break-words hover:underline"
                          >
                            {lead.company_name}
                          </span>
                          <IdentityHint
                            source={lead.identity_source}
                            simulated={lead.contact_simulated}
                          />
                          {lead.name_review_required && (
                            <span className="mt-0.5 block">
                              <NameReviewBadge />
                            </span>
                          )}
                          <span className="block truncate text-xs text-muted-foreground">
                            {lead.niche}
                          </span>
                        </span>
                      </button>
                      <p className="mt-2 flex items-center gap-1 text-xs text-muted-foreground">
                        <MapPin className="size-3.5" aria-hidden="true" /> {lead.city}
                      </p>
                      <p className="tabular mt-1 text-sm font-medium">
                        {value ? (
                          formatBRL(value)
                        ) : (
                          <span className="font-normal text-muted-foreground">sem proposta</span>
                        )}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1">
                        <LeadStatusBadge status={lead.status} />
                        {lead.tags.map((t) => (
                          <Pill key={t}>{t}</Pill>
                        ))}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground">
                          {lead.owner_name ?? 'Sem responsável'}
                        </span>
                        <MoveMenu
                          lead={lead}
                          disabled={busy}
                          onMove={(to, reason) => onMove(lead, to, reason)}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
              {cards.length === 0 && (
                <p className="px-1 py-4 text-center text-xs text-muted-foreground">Nenhum lead</p>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
