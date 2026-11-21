'use client';

import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import { EmptyState, QueryState } from '@/components/app/states';
import { LeadStatusBadge } from '@/components/app/status-badge';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useLeadTimeline, useLeads, useOpportunities } from '@/features/crm/hooks/use-crm';
import type { Conversation } from '@/lib/api/provisional';
import { formatBRL, formatDateTime } from '@/lib/format';

const linkClass =
  'inline-flex items-center gap-1 text-sm font-medium text-link underline underline-offset-4';

export function CommercialHistory({
  conversation,
  open,
  onOpenChange,
}: {
  conversation: Conversation;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="conversas-theme w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Histórico comercial</SheetTitle>
          <SheetDescription>
            {conversation.company_name}: dados do lead e da oportunidade no CRM.
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-5 px-4 pb-6">
          <HistoryBody leadId={conversation.lead_id} />
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** Montado só com o painel aberto, para não buscar o CRM à toa. */
function HistoryBody({ leadId }: { leadId: string }) {
  const leads = useLeads();
  // Atividades vêm da linha do tempo do lead (a lista de oportunidades não traz o histórico).
  const activities = useLeadTimeline(leadId).data?.items ?? [];
  const opportunities = useOpportunities();
  return (
    <QueryState query={leads}>
      {(allLeads) => {
        const lead = allLeads.find((l) => l.id === leadId);
        if (!lead) return <EmptyState title="Lead não encontrado no CRM" />;
        return (
          <>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Status</dt>
              <dd>
                <LeadStatusBadge status={lead.status} />
              </dd>
              <dt className="text-muted-foreground">Pontuação</dt>
              <dd className="tabular font-medium">{lead.score}</dd>
              <dt className="text-muted-foreground">Responsável</dt>
              <dd>{lead.owner_name ?? 'Sem responsável'}</dd>
              <dt className="text-muted-foreground">Nicho e cidade</dt>
              <dd className="break-words">
                {lead.niche} · {lead.city}
              </dd>
            </dl>

            <QueryState query={opportunities}>
              {(all) => {
                const opp = all.find((o) => o.lead_id === leadId);
                return (
                  <>
                    <div className="flex flex-wrap gap-4">
                      <Link href={`/crm?lead=${leadId}`} className={linkClass}>
                        Abrir no CRM <ExternalLink className="size-3.5" aria-hidden="true" />
                      </Link>
                      {lead.status === 'WON' && opp && (
                        <Link href={`/studio?opportunity=${opp.id}`} className={linkClass}>
                          Abrir no Studio <ExternalLink className="size-3.5" aria-hidden="true" />
                        </Link>
                      )}
                    </div>
                    {!opp ? (
                      <EmptyState
                        title="Sem oportunidade registrada"
                        description="Este lead ainda não tem oportunidade no CRM."
                      />
                    ) : (
                      <section
                        aria-labelledby="historico-oportunidade"
                        className="flex flex-col gap-3"
                      >
                        <div>
                          <h3 id="historico-oportunidade" className="font-semibold">
                            {opp.title}
                          </h3>
                          <p className="text-sm text-muted-foreground">
                            {opp.value_amount
                              ? `Proposta de ${formatBRL(opp.value_amount)} (informada por humano)`
                              : 'Sem proposta registrada'}
                          </p>
                        </div>
                        <h4 className="text-sm font-semibold">Atividades</h4>
                        {activities.length === 0 ? (
                          <p className="text-sm text-muted-foreground">
                            Nenhuma atividade registrada.
                          </p>
                        ) : (
                          <ol className="flex flex-col gap-2 border-l border-border pl-4">
                            {activities.map((a) => (
                              <li key={a.id} className="text-sm">
                                <p>{a.summary}</p>
                                <p className="text-xs text-muted-foreground">
                                  {a.author_name ?? 'Automático'} ·{' '}
                                  <time dateTime={a.created_at}>
                                    {formatDateTime(a.created_at)}
                                  </time>
                                </p>
                              </li>
                            ))}
                          </ol>
                        )}
                      </section>
                    )}
                  </>
                );
              }}
            </QueryState>
          </>
        );
      }}
    </QueryState>
  );
}
