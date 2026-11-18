'use client';

import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { FileText, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { defaultProposalTitle } from '@/features/crm/api/crm';
import { useRegisterProposal } from '@/features/crm/hooks/use-crm';
import { describeError } from '@/lib/api/errors';
import type { Lead } from '@/lib/api/provisional';

const proposalSchema = z.object({
  title: z.string().trim().min(1, 'Dê um título à proposta.').max(120, 'Use até 120 caracteres.'),
  amount: z.number('Informe o valor em reais.').positive('O valor precisa ser maior que zero.'),
});

/**
 * SCR-024 / FR-CRM-003: o valor da proposta é sempre digitado por uma pessoa. O título começa
 * genérico (ou com o nome confirmado por humano) e é editável; nunca vem da Google (ADR-04).
 */
export function ProposalForm({
  lead,
  confirmedName = null,
}: {
  lead: Lead;
  confirmedName?: string | null;
}) {
  const mutation = useRegisterProposal();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<z.infer<typeof proposalSchema>>({
    resolver: zodResolver(proposalSchema),
    // título acompanha o nome confirmado quando ele chega, sem sobrescrever o que a pessoa digitou
    values: { title: defaultProposalTitle(confirmedName) } as z.infer<typeof proposalSchema>,
    resetOptions: { keepDirtyValues: true },
  });

  const onSubmit = handleSubmit((values) =>
    mutation.mutate(
      { lead, amount: values.amount, title: values.title, confirmedName },
      { onSuccess: () => reset() },
    ),
  );
  const help = `proposal-${lead.id}-help`;

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="mt-3 flex flex-col gap-2 border-t border-border pt-3"
    >
      <Label htmlFor={`proposal-title-${lead.id}`}>Título da proposta</Label>
      <Input
        id={`proposal-title-${lead.id}`}
        maxLength={120}
        aria-invalid={!!errors.title}
        aria-describedby={help}
        {...register('title')}
      />
      <Label htmlFor={`proposal-${lead.id}`}>Registrar proposta (R$)</Label>
      <div className="flex gap-2">
        <Input
          id={`proposal-${lead.id}`}
          type="number"
          inputMode="decimal"
          min={1}
          step="0.01"
          aria-invalid={!!errors.amount}
          aria-describedby={help}
          {...register('amount', { valueAsNumber: true })}
        />
        <Button type="submit" variant="outline" disabled={mutation.isPending}>
          {mutation.isPending ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <FileText aria-hidden="true" />
          )}
          Registrar
        </Button>
      </div>
      <div id={help} aria-live="polite" className="text-xs">
        {errors.title ? (
          <p className="text-danger">{errors.title.message}</p>
        ) : errors.amount ? (
          <p className="text-danger">{errors.amount.message}</p>
        ) : mutation.isError ? (
          <p className="text-danger">{describeError(mutation.error)}</p>
        ) : mutation.isSuccess ? (
          <p>Proposta registrada. Agora o lead pode ir para Proposta.</p>
        ) : (
          <p className="text-muted-foreground">Exigido antes de mover o lead para Proposta.</p>
        )}
      </div>
    </form>
  );
}
