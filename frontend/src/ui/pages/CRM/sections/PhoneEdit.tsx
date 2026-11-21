'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useUpdateLeadPhone } from '@/features/crm/hooks/use-crm';
import { describeError } from '@/lib/api/errors';
import type { Lead } from '@/lib/api/provisional';

/**
 * Telefone do lead com correção por uma pessoa (ex.: só tinha fixo). O backend normaliza, aceita celular ou fixo BR,
 * passa a usar o número no WhatsApp sem apagar o histórico e recusa contato com opt-out.
 */
export function PhoneEdit({ lead }: { lead: Lead }) {
  const update = useUpdateLeadPhone();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(lead.phone ?? '');
  const id = `lead-phone-${lead.id}`;
  if (!editing)
    return (
      <div className="flex items-center justify-between gap-2">
        <span className="tabular">{lead.phone ?? '—'}</span>
        {lead.status !== 'OPTED_OUT' && (
          <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setEditing(true)}>
            Corrigir telefone
          </Button>
        )}
      </div>
    );
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        update.mutate({ leadId: lead.id, phone: value }, { onSuccess: () => setEditing(false) });
      }}
    >
      <Label htmlFor={id} className="text-xs">
        Celular ou fixo com DDD
      </Label>
      <div className="flex gap-2">
        <Input
          id={id}
          value={value}
          inputMode="tel"
          maxLength={40}
          placeholder="(55) 99123-4567"
          onChange={(e) => setValue(e.target.value)}
        />
        <Button type="submit" size="sm" disabled={update.isPending || !value.trim()}>
          {update.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
          Salvar
        </Button>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="self-start"
        onClick={() => setEditing(false)}
      >
        Cancelar
      </Button>
      {update.error && (
        <p role="alert" className="rounded-md bg-tint-danger px-2 py-1 text-xs">
          {describeError(update.error)}
        </p>
      )}
    </form>
  );
}
