'use client';

import { useState } from 'react';
import { BadgeCheck, Loader2, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useConfirmLeadName, useDismissNameReview } from '@/features/crm/hooks/use-crm';
import { describeError } from '@/lib/api/errors';
import type { Lead } from '@/lib/api/provisional';

export function NameReviewBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-tint-attention px-2 py-0.5 text-xs font-medium text-foreground">
      <TriangleAlert className="size-3.5" aria-hidden="true" /> Nome a confirmar
    </span>
  );
}

/**
 * ADR-04, complemento 2: o nome do lead é o confirmado por uma pessoa. Nome do WhatsApp e da Google
 * (só enquanto no prazo) são apenas sugestões para preencher o campo.
 */
export function NameReview({ lead }: { lead: Lead }) {
  const confirm = useConfirmLeadName();
  const dismiss = useDismissNameReview();
  const review = !!lead.name_review_required;
  const confirmed = lead.identity_source === 'confirmed' ? (lead.confirmed_name ?? null) : null;
  const [value, setValue] = useState(confirmed ?? '');
  const [editing, setEditing] = useState(review);
  const id = `lead-name-${lead.id}`;
  const candidates: [string, string][] = [];
  for (const [source, name] of [
    ['WhatsApp', lead.name_candidates?.whatsapp],
    ['Google', lead.name_candidates?.google],
  ] as const)
    if (name && name !== value) candidates.push([source, name]);
  const error = confirm.error ?? dismiss.error;

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="rounded-lg border border-border p-3 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${id}-title`} className="font-semibold">
          Nome do lead
        </h3>
        {review ? (
          <NameReviewBadge />
        ) : confirmed ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <BadgeCheck className="size-3.5" aria-hidden="true" /> Nome confirmado
          </span>
        ) : null}
      </div>
      {!editing ? (
        <div className="mt-1 flex items-center justify-between gap-2">
          <p className={confirmed ? 'font-medium' : 'text-muted-foreground'}>
            {confirmed ?? 'Ainda não confirmado por uma pessoa'}
          </p>
          <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setEditing(true)}>
            {confirmed ? 'Editar nome' : 'Confirmar nome'}
          </Button>
        </div>
      ) : (
        <form
          className="mt-2 flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            confirm.mutate(
              { leadId: lead.id, name: value },
              { onSuccess: () => setEditing(false) },
            );
          }}
        >
          {review && (
            <p className="text-xs text-muted-foreground">
              O nome do contato no canal parece suspeito ou diverge da empresa. Confirme como este
              lead deve aparecer.
            </p>
          )}
          {candidates.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted-foreground">Sugestões:</span>
              {candidates.map(([source, candidate]) => (
                <Button
                  key={source}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 max-w-full text-xs"
                  onClick={() => setValue(candidate)}
                >
                  <span className="truncate">{candidate}</span>
                  <span className="text-muted-foreground">({source})</span>
                </Button>
              ))}
            </div>
          )}
          <Label htmlFor={id}>Nome confirmado</Label>
          <div className="flex gap-2">
            <Input
              id={id}
              value={value}
              maxLength={120}
              onChange={(e) => setValue(e.target.value)}
              aria-describedby={`${id}-help`}
            />
            <Button type="submit" disabled={confirm.isPending || !value.trim()}>
              {confirm.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Confirmar
            </Button>
          </div>
          {review && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="self-start"
              disabled={dismiss.isPending}
              onClick={() => dismiss.mutate(lead.id, { onSuccess: () => setEditing(false) })}
            >
              Manter como está
            </Button>
          )}
          <p id={`${id}-help`} aria-live="polite" className="text-xs">
            {error ? (
              <span className="text-danger">{describeError(error)}</span>
            ) : (
              <span className="text-muted-foreground">
                Vale para o CRM e as conversas; não é enviado ao cliente.
              </span>
            )}
          </p>
        </form>
      )}
    </section>
  );
}
