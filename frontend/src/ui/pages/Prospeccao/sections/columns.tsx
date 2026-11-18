'use client';

import { CircleHelp, Eye, Layers, MessageCircle, Phone } from 'lucide-react';
import { columnHelper, type DataTableColumn } from '@/components/app/data-table';
import { InitialsAvatar } from '@/components/app/initials-avatar';
import { ScoreBadge } from '@/components/app/score-badge';
import { ExclusionReasonBadge, Pill } from '@/components/app/status-badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { canContact } from '@/features/prospeccao/lib/eligibility';
import { isScoreProvisional, nicheLabel, siteStatus } from '@/features/prospeccao/lib/display';
import type { CandidateView, LeadCandidate } from '@/lib/api/contracts';
import { matchConfidenceLabel, matchMethodLabel } from '@/lib/labels';

export interface ColumnActions {
  selected: Set<string>;
  toggle: (placeId: string) => void;
  open: (c: LeadCandidate) => void;
  importOne: (c: LeadCandidate) => void;
  converse: (c: LeadCandidate) => void;
  resolve: (c: LeadCandidate, decision: 'SAME' | 'DIFFERENT') => void;
  busy: boolean;
}

const h = columnHelper<LeadCandidate>();

function IconAction({
  label,
  disabledReason,
  onClick,
  children,
}: {
  label: string;
  disabledReason?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const button = (
    <Button
      size="icon-sm"
      variant="outline"
      aria-label={disabledReason ? `${label} (indisponível)` : label}
      aria-disabled={!!disabledReason}
      onClick={disabledReason ? undefined : onClick}
      className={disabledReason ? 'cursor-not-allowed opacity-50' : undefined}
    >
      {children}
    </Button>
  );
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent className="max-w-64">{disabledReason ?? label}</TooltipContent>
    </Tooltip>
  );
}

export function buildColumns(
  view: CandidateView,
  a: ColumnActions,
): DataTableColumn<LeadCandidate>[] {
  const company = h.accessor('display_name', {
    header: 'Empresa',
    sortFn: 'text',
    cell: (info) => {
      const c = info.row.original;
      return (
        <button
          type="button"
          onClick={() => a.open(c)}
          className="flex items-center gap-2.5 text-left"
        >
          <InitialsAvatar name={c.display_name} className="size-8" />
          <span className="min-w-0">
            <span className="block max-w-56 truncate font-semibold underline-offset-2 hover:underline">
              {c.display_name}
            </span>
            <span className="block max-w-56 truncate text-xs text-muted-foreground">
              {c.formatted_address}
            </span>
          </span>
        </button>
      );
    },
  });
  const niche = h.display({
    id: 'niche',
    header: 'Nicho',
    cell: (info) => <Pill>{nicheLabel(info.row.original)}</Pill>,
  });
  const score = h.accessor('score', {
    header: 'Score',
    sortFn: 'basic',
    cell: (info) => {
      const c = info.row.original;
      return (
        <ScoreBadge
          score={c.score}
          breakdown={c.score_breakdown}
          rulesVersion={c.rules_version}
          provisional={isScoreProvisional(c)}
        />
      );
    },
  });
  const details = h.display({
    id: 'open',
    header: () => <span className="sr-only">Detalhes</span>,
    cell: (info) => (
      <Button size="sm" variant="ghost" onClick={() => a.open(info.row.original)}>
        <Eye aria-hidden="true" /> Detalhes
      </Button>
    ),
  });

  if (view === 'previous') {
    return [
      company,
      niche,
      h.display({
        id: 'reason',
        header: 'Motivo',
        cell: (info) => {
          const reason = info.row.original.exclusion_reason;
          return reason ? <ExclusionReasonBadge reason={reason} /> : null;
        },
      }),
      score,
      details,
    ];
  }

  if (view === 'uncertain') {
    return [
      company,
      h.display({
        id: 'match',
        header: 'Possível correspondência',
        cell: (info) => {
          const m = info.row.original.match;
          return (
            <span className="inline-flex items-center gap-1.5 text-xs">
              <CircleHelp className="size-4" aria-hidden="true" />
              {matchMethodLabel[m.method]} · confiança {matchConfidenceLabel[m.confidence]}
            </span>
          );
        },
      }),
      score,
      h.display({
        id: 'decision',
        header: 'Decisão humana',
        cell: (info) => (
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              variant="outline"
              disabled={a.busy}
              onClick={() => a.resolve(info.row.original, 'SAME')}
            >
              É a mesma empresa
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={a.busy}
              onClick={() => a.resolve(info.row.original, 'DIFFERENT')}
            >
              É outra empresa
            </Button>
          </div>
        ),
      }),
      details,
    ];
  }

  return [
    h.display({
      id: 'select',
      header: () => <span className="sr-only">Selecionar</span>,
      cell: (info) => {
        const c = info.row.original;
        const allowed = canContact(c).allowed && !c.duplicate_of_lead_id;
        return (
          <Checkbox
            checked={a.selected.has(c.place_id)}
            disabled={!allowed}
            onCheckedChange={() => a.toggle(c.place_id)}
            aria-label={`Selecionar ${c.display_name}`}
          />
        );
      },
    }),
    company,
    niche,
    h.display({
      id: 'phone',
      header: 'Telefone',
      cell: (info) => {
        const phone = info.row.original.details?.national_phone_number;
        return phone ? (
          <span className="tabular inline-flex items-center gap-1 whitespace-nowrap">
            <Phone className="size-3.5" aria-hidden="true" />
            {phone}
          </span>
        ) : (
          <span className="text-muted-foreground">não consultado</span>
        );
      },
    }),
    h.display({
      id: 'site',
      header: 'Site',
      cell: (info) => {
        const s = siteStatus(info.row.original);
        return (
          <Pill tone={s.tone} icon={s.icon}>
            {s.label}
          </Pill>
        );
      },
    }),
    score,
    h.display({
      id: 'actions',
      header: 'Ações',
      cell: (info) => {
        const c = info.row.original;
        const e = canContact(c);
        const blocked = e.allowed ? undefined : e.message;
        return (
          <div className="flex items-center gap-1.5">
            <IconAction
              label="Abrir conversa"
              disabledReason={blocked}
              onClick={() => a.converse(c)}
            >
              <MessageCircle aria-hidden="true" />
            </IconAction>
            <IconAction
              label="Enviar para CRM"
              disabledReason={
                blocked ?? (c.duplicate_of_lead_id ? 'Já enviada para o CRM.' : undefined)
              }
              onClick={() => a.importOne(c)}
            >
              <Layers aria-hidden="true" />
            </IconAction>
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={() => a.open(c)}
              aria-label={`Ver detalhes de ${c.display_name}`}
            >
              <Eye aria-hidden="true" />
            </Button>
          </div>
        );
      },
    }),
  ];
}
