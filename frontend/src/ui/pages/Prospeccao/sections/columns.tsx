'use client';

import { createContext, useContext } from 'react';
import Link from 'next/link';
import {
  CircleHelp,
  ExternalLink,
  Eye,
  Layers,
  MessageCircle,
  MoreVertical,
  Phone,
  UsersRound,
} from 'lucide-react';
import { columnHelper, type DataTableColumn } from '@/components/app/data-table';
import { InitialsAvatar } from '@/components/app/initials-avatar';
import { ScoreBadge } from '@/components/app/score-badge';
import { ExclusionReasonBadge, Pill } from '@/components/app/status-badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { canContact } from '@/features/prospeccao/lib/eligibility';
import {
  cityOf,
  isScoreProvisional,
  nicheLabel,
  siteStatus,
} from '@/features/prospeccao/lib/display';
import type { CandidateView, LeadCandidate } from '@/lib/api/contracts';
import { matchConfidenceLabel, matchMethodLabel } from '@/lib/labels';

export interface RowActions {
  selected: Set<string>;
  toggle: (placeId: string) => void;
  open: (c: LeadCandidate) => void;
  importOne: (c: LeadCandidate) => void;
  converse: (c: LeadCandidate) => void;
  resolve: (c: LeadCandidate, decision: 'SAME' | 'DIFFERENT') => void;
  busy: boolean;
}

/*
 * Estado vivo (seleção, ocupado, handlers) chega às células por contexto: as colunas ficam
 * estáveis por visão e as células não remontam ao marcar uma linha (o foco não se perde).
 */
const RowActionsContext = createContext<RowActions | null>(null);
export const RowActionsProvider = RowActionsContext.Provider;
function useRowActions() {
  const a = useContext(RowActionsContext);
  if (!a) throw new Error('RowActionsProvider ausente');
  return a;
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
  return (
    <Tooltip>
      <TooltipTrigger asChild>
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
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{disabledReason ?? label}</TooltipContent>
    </Tooltip>
  );
}

function CompanyCell({ c }: { c: LeadCandidate }) {
  const a = useRowActions();
  return (
    <button
      type="button"
      onClick={() => a.open(c)}
      className="flex items-center gap-3 rounded-md text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <InitialsAvatar name={c.display_name} className="size-8" />
      <span className="min-w-0">
        <span className="block max-w-52 truncate font-medium underline-offset-2 hover:underline">
          {c.display_name}
        </span>
        <span className="block max-w-52 truncate text-xs text-muted-foreground">{cityOf(c)}</span>
      </span>
    </button>
  );
}

function SelectCell({ c }: { c: LeadCandidate }) {
  const a = useRowActions();
  const allowed = canContact(c).allowed && !c.duplicate_of_lead_id;
  return (
    <Checkbox
      checked={a.selected.has(c.place_id)}
      disabled={!allowed}
      onCheckedChange={() => a.toggle(c.place_id)}
      aria-label={`Selecionar ${c.display_name}`}
    />
  );
}

function DetailsButton({ c }: { c: LeadCandidate }) {
  const a = useRowActions();
  return (
    <Button size="sm" variant="ghost" onClick={() => a.open(c)}>
      <Eye aria-hidden="true" /> Detalhes
    </Button>
  );
}

function MoreMenu({ c }: { c: LeadCandidate }) {
  const a = useRowActions();
  const site = c.details?.website_uri;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label={`Mais ações para ${c.display_name}`}>
          <MoreVertical aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => a.open(c)}>
          <Eye aria-hidden="true" /> Ver detalhes
        </DropdownMenuItem>
        {site && (
          <DropdownMenuItem asChild>
            <a href={site} target="_blank" rel="noreferrer noopener">
              <ExternalLink aria-hidden="true" /> Abrir site
              <span className="sr-only">(abre em nova aba)</span>
            </a>
          </DropdownMenuItem>
        )}
        {c.duplicate_of_lead_id && (
          <DropdownMenuItem asChild>
            <Link href={`/crm?lead=${c.duplicate_of_lead_id}`}>
              <UsersRound aria-hidden="true" /> Ver no CRM
            </Link>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ActionsCell({ c }: { c: LeadCandidate }) {
  const a = useRowActions();
  const e = canContact(c);
  const blocked = e.allowed ? undefined : e.message;
  return (
    <div className="flex items-center gap-1.5">
      <IconAction
        label={`Enviar ${c.display_name} para Conversas`}
        disabledReason={blocked}
        onClick={() => a.converse(c)}
      >
        <MessageCircle aria-hidden="true" />
      </IconAction>
      <IconAction
        label={`Mover ${c.display_name} para o CRM`}
        disabledReason={blocked ?? (c.duplicate_of_lead_id ? 'Já está no CRM.' : undefined)}
        onClick={() => a.importOne(c)}
      >
        <Layers aria-hidden="true" />
      </IconAction>
      <MoreMenu c={c} />
    </div>
  );
}

function DecisionCell({ c }: { c: LeadCandidate }) {
  const a = useRowActions();
  return (
    <div className="flex flex-wrap gap-1.5">
      <Button size="sm" variant="outline" disabled={a.busy} onClick={() => a.resolve(c, 'SAME')}>
        É a mesma empresa
      </Button>
      <Button size="sm" variant="ghost" disabled={a.busy} onClick={() => a.resolve(c, 'DIFFERENT')}>
        É outra empresa
      </Button>
    </div>
  );
}

/** Colunas por visão. Não dependem de estado: use dentro de `RowActionsProvider`. */
export function buildColumns(view: CandidateView): DataTableColumn<LeadCandidate>[] {
  const company = h.accessor('display_name', {
    header: 'Empresa',
    sortFn: 'text',
    cell: (info) => <CompanyCell c={info.row.original} />,
  });
  const niche = h.display({
    id: 'niche',
    header: 'Nicho',
    // categoria, não estado: texto secundário (selo fica só para status)
    cell: (info) => (
      <span className="whitespace-nowrap text-muted-foreground">
        {nicheLabel(info.row.original)}
      </span>
    ),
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
    cell: (info) => <DetailsButton c={info.row.original} />,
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
        cell: (info) => <DecisionCell c={info.row.original} />,
      }),
      details,
    ];
  }

  return [
    h.display({
      id: 'select',
      header: () => <span className="sr-only">Selecionar</span>,
      cell: (info) => <SelectCell c={info.row.original} />,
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
          <span className="text-muted-foreground">
            {info.row.original.details ? 'não informado' : 'não consultado'}
          </span>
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
      cell: (info) => <ActionsCell c={info.row.original} />,
    }),
  ];
}
