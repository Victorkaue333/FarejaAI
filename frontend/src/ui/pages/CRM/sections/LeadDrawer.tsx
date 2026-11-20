'use client';

import { IdentityHint } from '@/components/app/identity-hint';
import Link from 'next/link';
import {
  Bot,
  CalendarClock,
  FileText,
  Globe,
  History,
  Layers,
  MessageCircle,
  Phone,
  StickyNote,
  type LucideIcon,
} from 'lucide-react';
import { ScoreBreakdownList, scoreTone } from '@/components/app/score-badge';
import { LeadStatusBadge, Pill } from '@/components/app/status-badge';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import type { LeadStatus } from '@/lib/api/contracts';
import type { Activity, Lead, Opportunity } from '@/lib/api/provisional';
import { formatBRL, formatDateTime, formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { MoveMenu } from './MoveMenu';
import { LeadDocuments } from './LeadDocuments';
import { NameReview, NameReviewBadge } from './NameReview';
import { ProposalForm } from './ProposalForm';

const activityIcon: Record<Activity['kind'], LucideIcon> = {
  NOTE: StickyNote,
  CALL: Phone,
  MESSAGE: MessageCircle,
  STAGE_CHANGE: History,
  PROPOSAL: FileText,
  AI_EVENT: Bot,
};

/** SCR-021: detalhe do lead e da oportunidade, com atalhos para Conversas e Studio. */
export function LeadDrawer({
  lead,
  opportunity,
  onClose,
  onMove,
  busy,
}: {
  lead: Lead | null;
  opportunity: Opportunity | null;
  onClose: () => void;
  onMove: (lead: Lead, to: LeadStatus, reason?: string) => void;
  busy: boolean;
}) {
  return (
    <Sheet open={!!lead} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        {lead && (
          <>
            <SheetHeader>
              <SheetTitle className="font-heading text-lg">{lead.company_name}</SheetTitle>
              <IdentityHint source={lead.identity_source} simulated={lead.contact_simulated} />
              <SheetDescription>
                {lead.niche} · {lead.city}
              </SheetDescription>
              <div className="flex flex-wrap gap-1.5 pt-1">
                <LeadStatusBadge status={lead.status} />
                {lead.name_review_required && <NameReviewBadge />}
                {lead.tags.map((t) => (
                  <Pill key={t}>{t}</Pill>
                ))}
              </div>
            </SheetHeader>
            <div className="flex flex-col gap-4 px-4 pb-6">
              <div className="grid grid-cols-2 gap-2">
                {lead.conversation_id ? (
                  <Button asChild variant="outline">
                    <Link href={`/conversas?c=${lead.conversation_id}`}>
                      <MessageCircle aria-hidden="true" /> Abrir conversa
                    </Link>
                  </Button>
                ) : (
                  <Button asChild variant="outline">
                    <Link href={`/conversas?lead=${lead.id}`}>
                      <MessageCircle aria-hidden="true" /> Iniciar conversa
                    </Link>
                  </Button>
                )}
                {lead.status === 'WON' && opportunity ? (
                  <Button asChild>
                    <Link href={`/studio?opportunity=${opportunity.id}`}>
                      <Layers aria-hidden="true" /> Abrir no Studio
                    </Link>
                  </Button>
                ) : (
                  <MoveMenu
                    lead={lead}
                    disabled={busy}
                    size="default"
                    onMove={(to, reason) => onMove(lead, to, reason)}
                  />
                )}
              </div>
              {lead.status === 'WON' && (
                <div className="flex justify-end">
                  <MoveMenu
                    lead={lead}
                    disabled={busy}
                    onMove={(to, reason) => onMove(lead, to, reason)}
                  />
                </div>
              )}

              <NameReview key={`${lead.id}-${lead.confirmed_name ?? ''}`} lead={lead} />

              <section
                aria-labelledby="about-title"
                className="rounded-lg border border-border p-3 text-sm"
              >
                <h3 id="about-title" className="font-semibold">
                  Sobre a empresa
                </h3>
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
                  <dt className="text-muted-foreground">Responsável</dt>
                  <dd>{lead.owner_name ?? 'Sem responsável'}</dd>
                  <dt className="text-muted-foreground">Telefone</dt>
                  <dd className="tabular">
                    {lead.phone ?? '—'}
                    {lead.contact_address_source === 'GOOGLE_PLACES' && (
                      <span className="block text-xs font-normal text-muted-foreground">
                        Número da Google; expira se o cliente não responder.
                      </span>
                    )}
                    {lead.contact_address_source === 'OPENSTREETMAP' && (
                      <span className="block text-xs font-normal text-muted-foreground">
                        Número do OpenStreetMap (dados abertos).
                      </span>
                    )}
                  </dd>
                  <dt className="flex items-center gap-1 text-muted-foreground">
                    <Globe className="size-3.5" aria-hidden="true" /> Site
                  </dt>
                  <dd>
                    {lead.website_uri ? (
                      <a
                        href={lead.website_uri}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="text-link underline underline-offset-2"
                      >
                        {lead.website_uri.replace(/^https?:\/\//, '')}
                        <span className="sr-only"> (abre em nova aba)</span>
                      </a>
                    ) : (
                      'Sem site'
                    )}
                  </dd>
                  <dt className="text-muted-foreground">Atualizado</dt>
                  <dd>{formatDateTime(lead.updated_at)}</dd>
                </dl>
              </section>

              <section
                aria-labelledby="opp-title"
                className="rounded-lg border border-border p-3 text-sm"
              >
                <h3 id="opp-title" className="font-semibold">
                  Oportunidade
                </h3>
                {opportunity ? (
                  <>
                    <p className="mt-1 text-muted-foreground">{opportunity.title}</p>
                    <p className="tabular mt-2 text-xl font-medium">
                      {opportunity.value_amount
                        ? formatBRL(opportunity.value_amount)
                        : 'Sem proposta'}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Valor sempre informado por uma pessoa; a IA não define preço (FR-CRM-003).
                    </p>
                    {opportunity.next_action && (
                      <p className="mt-2 flex items-center gap-2">
                        <CalendarClock className="size-4" aria-hidden="true" />
                        {opportunity.next_action.label} ·{' '}
                        {formatDateTime(opportunity.next_action.due_at)}
                      </p>
                    )}
                  </>
                ) : (
                  <p className="mt-1 text-muted-foreground">
                    Ainda sem oportunidade aberta para este lead
                  </p>
                )}
                {['REPLIED', 'INTERESTED', 'PROPOSAL'].includes(lead.status) && (
                  <ProposalForm
                    lead={lead}
                    confirmedName={
                      lead.identity_source === 'confirmed' ? (lead.confirmed_name ?? null) : null
                    }
                  />
                )}
              </section>

              <LeadDocuments lead={lead} />

              <section
                aria-labelledby="score-title-crm"
                className="rounded-lg border border-border p-3"
              >
                <div className="flex items-center justify-between">
                  <h3 id="score-title-crm" className="text-sm font-semibold">
                    Score
                  </h3>
                  <span
                    className={cn(
                      'tabular rounded-md px-2 py-0.5 text-sm font-semibold',
                      scoreTone(lead.score),
                    )}
                  >
                    {lead.score}/100
                  </span>
                </div>
                <div className="mt-2">
                  <ScoreBreakdownList
                    breakdown={lead.score_breakdown}
                    rulesVersion={lead.rules_version}
                  />
                </div>
              </section>

              {opportunity && opportunity.activities.length > 0 && (
                <section aria-labelledby="hist-title">
                  <h3 id="hist-title" className="text-sm font-semibold">
                    Histórico e automações
                  </h3>
                  <ol className="mt-2 flex flex-col gap-3 border-l border-border pl-4">
                    {opportunity.activities.map((a) => {
                      const Icon = activityIcon[a.kind];
                      return (
                        <li key={a.id} className="relative text-sm">
                          <span className="absolute top-0.5 -left-[25px] flex size-4 items-center justify-center rounded-full bg-card">
                            <Icon className="size-3.5" aria-hidden="true" />
                          </span>
                          <p className="font-medium">{a.summary}</p>
                          <p className="text-xs text-muted-foreground">
                            {a.author_name} · {formatRelative(a.created_at)}
                          </p>
                        </li>
                      );
                    })}
                  </ol>
                </section>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
