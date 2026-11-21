'use client';

import { createContext, useContext, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, Megaphone, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  campaignFromLeadsHref,
  MAX_LEAD_LIST,
  saveLeadSelection,
} from '@/features/campanhas/lib/campanhas-lib';
import { transitionLead } from '@/features/crm/api/crm';
import { allowedUserTargets } from '@/features/crm/lib/lead-fsm';
import type { LeadStatus } from '@/lib/api/contracts';
import type { Lead } from '@/lib/api/provisional';
import { leadStatusLabel } from '@/lib/labels';

/** Status que ainda entram em campanha (o mesmo atalho da gaveta do lead). */
export const CAMPAIGN_STATUSES: LeadStatus[] = [
  'NEW',
  'RESEARCHED',
  'QUALIFIED',
  'CONTACT_ALLOWED',
];

/** Destinos comuns a todos os selecionados; LOST fica fora (exige motivo por lead). */
export function commonTargets(leads: Lead[]): LeadStatus[] {
  if (leads.length === 0) return [];
  return leads
    .map((l) => allowedUserTargets(l.status).filter((s) => s !== 'LOST'))
    .reduce((acc, next) => acc.filter((s) => next.includes(s)));
}

interface Selection {
  selected: Set<string>;
  toggle: (id: string) => void;
}
const SelectionContext = createContext<Selection | null>(null);
export const SelectionProvider = SelectionContext.Provider;
const useSelection = () => {
  const s = useContext(SelectionContext);
  if (!s) throw new Error('SelectionProvider ausente');
  return s;
};

/** Célula de seleção: lê o contexto, então as colunas memorizadas não são recriadas a cada clique. */
export function SelectLeadCell({ lead }: { lead: Lead }) {
  const s = useSelection();
  return (
    <Checkbox
      checked={s.selected.has(lead.id)}
      onCheckedChange={() => s.toggle(lead.id)}
      aria-label={`Selecionar ${lead.company_name}`}
    />
  );
}

/** Barra de ações em lote da tabela do CRM; age só sobre os selecionados visíveis. */
export function BulkBar({
  leads,
  onClear,
  onNotice,
}: {
  leads: Lead[];
  onClear: () => void;
  onNotice: (n: { kind: 'ok' | 'error'; text: string }) => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [moving, setMoving] = useState(false);
  if (leads.length === 0) return null;

  const eligible = leads.filter((l) => CAMPAIGN_STATUSES.includes(l.status));
  const tooMany = eligible.length > MAX_LEAD_LIST;
  const targets = commonTargets(leads);

  const toCampaign = () => {
    const ids = eligible.map((l) => l.id);
    saveLeadSelection({
      lead_ids: ids,
      label: `${ids.length} lead(s) do CRM`,
      at: new Date().toISOString(),
    });
    router.push(campaignFromLeadsHref(ids));
  };

  const moveAll = async (to: LeadStatus) => {
    setMoving(true);
    let ok = 0;
    const failed: string[] = [];
    // Um por vez: cada transição passa pela FSM do backend; quem falhar não para os outros.
    for (const l of leads) {
      try {
        await transitionLead(l.id, to);
        ok++;
      } catch {
        failed.push(l.company_name);
      }
    }
    setMoving(false);
    await queryClient.invalidateQueries({ queryKey: ['crm'] });
    onClear();
    onNotice(
      failed.length
        ? {
            kind: 'error',
            text: `${ok} movido(s) para ${leadStatusLabel[to]}; ${failed.length} não puderam ser movidos: ${failed.join(', ')}.`,
          }
        : { kind: 'ok', text: `${ok} lead(s) movido(s) para ${leadStatusLabel[to]}.` },
    );
  };

  return (
    <div
      role="region"
      aria-label="Ações em lote"
      className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-subtle p-2 text-sm"
    >
      <span className="px-1 font-medium">{leads.length} selecionado(s)</span>
      <Button
        size="sm"
        disabled={eligible.length === 0 || tooMany || moving}
        title={
          tooMany
            ? `No máximo ${MAX_LEAD_LIST} leads por campanha`
            : eligible.length === 0
              ? 'Só leads novos, pesquisados, qualificados ou com contato permitido entram em campanha'
              : undefined
        }
        onClick={toCampaign}
      >
        <Megaphone aria-hidden="true" /> Criar campanha com {eligible.length} selecionado(s)
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline" disabled={targets.length === 0 || moving}>
            <ArrowRightLeft aria-hidden="true" /> Mover {leads.length} para…
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {targets.map((s) => (
            <DropdownMenuItem key={s} onSelect={() => void moveAll(s)}>
              {leadStatusLabel[s]}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button size="sm" variant="ghost" onClick={onClear} disabled={moving}>
        <X aria-hidden="true" /> Limpar seleção
      </Button>
      {eligible.length < leads.length && eligible.length > 0 && (
        <span className="text-xs text-muted-foreground">
          {leads.length - eligible.length} fora da campanha pelo status
        </span>
      )}
    </div>
  );
}
