'use client';

import { useState } from 'react';
import {
  Bot,
  CalendarClock,
  CalendarPlus,
  Check,
  FileText,
  History,
  ListTodo,
  MessageCircle,
  Phone,
  StickyNote,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { QueryState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  useAddActivity,
  useAddLeadNote,
  useCompleteActivity,
  useLeadTimeline,
} from '@/features/crm/hooks/use-crm';
import { ACTIVITY_TYPES, activityTypeLabel, localInputToIso } from '@/features/crm/lib/timeline';
import { describeError } from '@/lib/api/errors';
import type { Activity, Lead, Opportunity } from '@/lib/api/provisional';
import { formatDateTime, formatRelative } from '@/lib/format';
import { useDraft } from '@/lib/hooks/use-draft';

const activityIcon: Record<Activity['kind'], LucideIcon> = {
  NOTE: StickyNote,
  CALL: Phone,
  MEETING: Users,
  MESSAGE: MessageCircle,
  TASK: ListTodo,
  STAGE_CHANGE: History,
  PROPOSAL: FileText,
  AI_EVENT: Bot,
};
const NOTE = 'NOTE';

/** SCR-021 / FR-CRM-002: último contato, próxima ação, registro de nota/atividade e histórico do lead. */
export function LeadTimeline({
  lead,
  opportunity,
}: {
  lead: Lead;
  opportunity: Opportunity | null;
}) {
  const timeline = useLeadTimeline(lead.id);
  const complete = useCompleteActivity();
  const next = timeline.data?.next_action ?? null;

  return (
    <>
      <section
        aria-labelledby="follow-title"
        className="rounded-lg border border-border p-3 text-sm"
      >
        <h3 id="follow-title" className="font-semibold">
          Acompanhamento
        </h3>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
          <dt className="text-muted-foreground">Último contato</dt>
          <dd>
            {timeline.isPending
              ? '…'
              : timeline.data?.last_contact_at
                ? formatRelative(timeline.data.last_contact_at)
                : 'Nenhuma mensagem ainda'}
          </dd>
          <dt className="text-muted-foreground">Próxima ação</dt>
          <dd>
            {next ? (
              <span className="flex flex-wrap items-center gap-2">
                <CalendarClock className="size-4" aria-hidden="true" />
                {next.label} · {formatDateTime(next.due_at)}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={complete.isPending}
                  onClick={() =>
                    complete.mutate({
                      opportunityId: next.opportunity_id,
                      activityId: next.activity_id,
                    })
                  }
                >
                  <Check aria-hidden="true" /> Concluir
                </Button>
              </span>
            ) : timeline.isPending ? (
              '…'
            ) : (
              'Nenhuma agendada'
            )}
          </dd>
        </dl>
        {complete.isError && (
          <p role="alert" className="mt-2 text-xs text-danger">
            Não foi possível concluir: {describeError(complete.error)}
          </p>
        )}
        <NoteForm key={`note-${lead.id}`} lead={lead} opportunity={opportunity} />
        {opportunity ? (
          <NextActionForm key={`next-${lead.id}`} opportunity={opportunity} />
        ) : (
          <p className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">
            Ligação, reunião e próxima ação ficam na oportunidade, que abre quando o lead responde.
            Notas valem para qualquer lead.
          </p>
        )}
      </section>

      <section aria-labelledby="hist-title">
        <h3 id="hist-title" className="text-sm font-semibold">
          Histórico
        </h3>
        <QueryState
          query={timeline}
          isEmpty={(d) => d.items.length === 0}
          empty={<p className="mt-2 text-sm text-muted-foreground">Nada registrado ainda.</p>}
        >
          {(d) => (
            <>
              <ol className="mt-2 flex flex-col gap-3 border-l border-border pl-4">
                {d.items.map((a) => {
                  const Icon = activityIcon[a.kind];
                  return (
                    <li key={a.id} className="relative text-sm">
                      <span className="absolute top-0.5 -left-[25px] flex size-4 items-center justify-center rounded-full bg-card">
                        <Icon className="size-3.5" aria-hidden="true" />
                      </span>
                      <p className="font-medium break-words">{a.summary}</p>
                      <p className="text-xs text-muted-foreground">
                        {a.author_name} · {formatRelative(a.created_at)}
                      </p>
                    </li>
                  );
                })}
              </ol>
              {d.truncated && (
                <p className="mt-3 text-xs text-muted-foreground">
                  Mostrando os 50 registros mais recentes; os mais antigos não aparecem aqui.
                </p>
              )}
            </>
          )}
        </QueryState>
      </section>
    </>
  );
}

function NoteForm({ lead, opportunity }: { lead: Lead; opportunity: Opportunity | null }) {
  const [type, setType] = useState<string>(NOTE);
  // Rascunho por lead: sobrevive a fechar a gaveta, recarregar e sessão expirada; some ao salvar.
  const [text, setText] = useDraft(`nota:${lead.id}`, '');
  const note = useAddLeadNote();
  const activity = useAddActivity();
  const busy = note.isPending || activity.isPending;
  const error = note.error ?? activity.error;
  const id = `note-${lead.id}`;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const description = text.trim();
    if (!description) return;
    const done = { onSuccess: () => setText('') };
    if (type === NOTE || !opportunity) note.mutate({ leadId: lead.id, note: description }, done);
    else
      activity.mutate(
        {
          opportunityId: opportunity.id,
          type: type as (typeof ACTIVITY_TYPES)[number],
          description,
        },
        done,
      );
  };

  return (
    <form onSubmit={submit} className="mt-3 flex flex-col gap-2 border-t border-border pt-3">
      <Label htmlFor={`${id}-type`}>Registrar</Label>
      <Select value={type} onValueChange={setType} disabled={!opportunity}>
        <SelectTrigger id={`${id}-type`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NOTE}>Nota</SelectItem>
          {ACTIVITY_TYPES.map((t) => (
            <SelectItem key={t} value={t}>
              {activityTypeLabel[t]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Label htmlFor={`${id}-text`} className="sr-only">
        Texto da nota ou atividade
      </Label>
      <Textarea
        id={`${id}-text`}
        value={text}
        maxLength={5000}
        placeholder="O que aconteceu ou o que vale lembrar"
        onChange={(e) => setText(e.target.value)}
      />
      {error && (
        <p role="alert" className="text-xs text-danger">
          {describeError(error)}
        </p>
      )}
      <Button
        type="submit"
        size="sm"
        variant="outline"
        className="self-end"
        disabled={busy || !text.trim()}
      >
        <StickyNote aria-hidden="true" /> Salvar
      </Button>
    </form>
  );
}

function NextActionForm({ opportunity }: { opportunity: Opportunity }) {
  const [next, setNext] = useDraft(`proxima:${opportunity.id}`, { label: '', when: '' });
  const { label, when } = next;
  const setLabel = (v: string) => setNext((x) => ({ ...x, label: v }));
  const setWhen = (v: string) => setNext((x) => ({ ...x, when: v }));
  const mutation = useAddActivity();
  const id = `next-${opportunity.id}`;
  const dueAt = when ? localInputToIso(when) : null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim() || !dueAt) return;
    mutation.mutate(
      { opportunityId: opportunity.id, type: 'TASK', description: label.trim(), due_at: dueAt },
      {
        onSuccess: () => setNext({ label: '', when: '' }),
      },
    );
  };

  return (
    <form onSubmit={submit} className="mt-3 flex flex-col gap-2 border-t border-border pt-3">
      <Label htmlFor={`${id}-label`}>Próxima ação</Label>
      <Input
        id={`${id}-label`}
        value={label}
        maxLength={200}
        placeholder="Ex.: ligar para apresentar a proposta"
        onChange={(e) => setLabel(e.target.value)}
      />
      <Label htmlFor={`${id}-when`}>Quando</Label>
      <Input
        id={`${id}-when`}
        type="datetime-local"
        value={when}
        onChange={(e) => setWhen(e.target.value)}
      />
      {mutation.isError && (
        <p role="alert" className="text-xs text-danger">
          {describeError(mutation.error)}
        </p>
      )}
      <Button
        type="submit"
        size="sm"
        variant="outline"
        className="self-end"
        disabled={mutation.isPending || !label.trim() || !dueAt}
      >
        <CalendarPlus aria-hidden="true" /> Agendar
      </Button>
    </form>
  );
}
