'use client';

import { useState } from 'react';
import { ArrowRightLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { allowedUserTargets } from '@/features/crm/lib/lead-fsm';
import { LEAD_STATUSES, type LeadStatus } from '@/lib/api/contracts';
import type { Lead } from '@/lib/api/provisional';
import { leadStatusLabel } from '@/lib/labels';

/**
 * Alternativa por teclado e menu ao arrastar no kanban (DESIGN §11). Lista primeiro os
 * passos permitidos pela tabela do funil; os demais ficam disponíveis, mas quem decide é o
 * backend (resposta 409 explicada ao usuário).
 */
export function MoveMenu({
  lead,
  onMove,
  disabled,
  size = 'sm',
}: {
  lead: Lead;
  onMove: (to: LeadStatus, reason?: string) => void;
  disabled?: boolean;
  size?: 'sm' | 'default';
}) {
  const [lostOpen, setLostOpen] = useState(false);
  const [reason, setReason] = useState('');
  const allowed = allowedUserTargets(lead.status);
  const others = LEAD_STATUSES.filter(
    (s) => s !== lead.status && !allowed.includes(s) && s !== 'OPTED_OUT',
  );

  const choose = (to: LeadStatus) => {
    if (to === 'LOST') {
      setReason('');
      setLostOpen(true);
    } else onMove(to);
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size={size}
            variant="outline"
            disabled={disabled || lead.status === 'OPTED_OUT'}
            aria-label={`Mover ${lead.company_name} de estágio`}
          >
            <ArrowRightLeft aria-hidden="true" /> Mover
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel>Próximos passos permitidos</DropdownMenuLabel>
          {allowed.length === 0 && (
            <DropdownMenuItem disabled>Nenhum (estado terminal)</DropdownMenuItem>
          )}
          {allowed.map((s) => (
            <DropdownMenuItem key={s} onSelect={() => choose(s)}>
              {leadStatusLabel[s]}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
            Outros estados (o servidor valida)
          </DropdownMenuLabel>
          {others.map((s) => (
            <DropdownMenuItem key={s} onSelect={() => choose(s)}>
              {leadStatusLabel[s]}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={lostOpen} onOpenChange={setLostOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Marcar {lead.company_name} como perdido</DialogTitle>
            <DialogDescription>
              O motivo é obrigatório e fica no histórico do lead.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`lost-${lead.id}`}>Motivo</Label>
            <Textarea
              id={`lost-${lead.id}`}
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setLostOpen(false)}>
              Cancelar
            </Button>
            <Button
              disabled={!reason.trim()}
              onClick={() => {
                setLostOpen(false);
                onMove('LOST', reason.trim());
              }}
            >
              Confirmar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
