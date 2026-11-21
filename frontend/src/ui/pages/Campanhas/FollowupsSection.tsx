'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CheckCheck, Loader2, Save, Trash2 } from 'lucide-react';
import { SectionCard } from '@/components/app/section-card';
import { EmptyState, QueryState } from '@/components/app/states';
import { Pill, type Tone } from '@/components/app/status-badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { noteLabel } from '@/features/campanhas/lib/campanhas-lib';
import {
  approveFollowups,
  discardFollowup,
  type Followup,
  type FollowupApproval,
  getFollowupSettings,
  listFollowups,
  saveFollowupSettings,
  updateFollowupText,
} from '@/features/followups/api/followups';
import { describeError } from '@/lib/api/errors';

const keys = {
  list: (id: string) => ['followups', id] as const,
  settings: (id: string) => ['followups', id, 'settings'] as const,
};

const statusInfo: Record<Followup['status'], [Tone, string]> = {
  DRAFTED: ['attention', 'Para revisar'],
  APPROVED: ['info', 'Aprovado'],
  SENT: ['success', 'Enviado'],
  FAILED: ['danger', 'Não enviado'],
  CANCELLED: ['muted', 'Cancelado'],
  DISCARDED: ['muted', 'Descartado'],
};
const CANCEL_LABEL: Record<string, string> = {
  REPLIED: 'o lead respondeu',
  OPTED_OUT: 'o lead pediu para sair',
  HUMAN: 'a conversa está com uma pessoa',
  STATUS_CHANGED: 'o lead mudou de etapa',
  ALREADY_FOLLOWED_UP: 'já houve outra mensagem depois da primeira',
  CAMPAIGN_ENDED: 'a campanha foi encerrada',
};
const note = (n: string) =>
  n === 'TEMPLATE' ? 'modelo sem IA: revise antes de aprovar' : (noteLabel[n] ?? n);
const reason = (r: string) => CANCEL_LABEL[r] ?? note(r);

/**
 * Follow-ups do dia (FR-CAMP-004): quem não respondeu à 1ª mensagem depois de N dias úteis recebe UM rascunho
 * para você revisar. Nada sai sem aprovação; o envio segue as janelas, o intervalo e o teto da campanha.
 */
export function FollowupsSection({
  campaignId,
  canEdit,
  canAdmin,
}: {
  campaignId: string;
  canEdit: boolean;
  canAdmin: boolean;
}) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: keys.list(campaignId),
    queryFn: () => listFollowups(campaignId),
  });
  const refresh = () => void client.invalidateQueries({ queryKey: keys.list(campaignId) });
  const approve = useMutation({ mutationFn: approveFollowups, onSuccess: refresh });
  const drafted = query.data?.items.filter((f) => f.status === 'DRAFTED') ?? [];

  return (
    <SectionCard
      title="Follow-ups do dia"
      description="Um lembrete curto para quem não respondeu. Nada sai sem a sua aprovação"
      icon={CheckCheck}
      action={
        canAdmin &&
        drafted.length > 0 && (
          <Button
            size="sm"
            disabled={approve.isPending}
            onClick={() => approve.mutate(drafted.map((f) => f.id))}
          >
            {approve.isPending ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Check aria-hidden="true" />
            )}
            Aprovar todos ({drafted.length})
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <FollowupSettingsForm campaignId={campaignId} canEdit={canEdit} />
        <ApprovalResult
          result={approve.data}
          error={approve.isError ? describeError(approve.error) : null}
        />
        <QueryState
          query={query}
          isEmpty={(d) => d.items.length === 0}
          empty={
            <EmptyState
              title="Nenhum follow-up hoje"
              description="Quando um lead ficar sem responder pelo prazo da campanha, o rascunho aparece aqui"
            />
          }
        >
          {(d) => (
            <ul className="flex flex-col gap-3">
              {d.items.map((f) => (
                <FollowupCard
                  key={`${f.id}:${f.status}`}
                  f={f}
                  canEdit={canEdit}
                  canAdmin={canAdmin}
                  onApprove={() => approve.mutate([f.id])}
                  onChanged={refresh}
                />
              ))}
            </ul>
          )}
        </QueryState>
      </div>
    </SectionCard>
  );
}

function ApprovalResult({ result, error }: { result?: FollowupApproval; error: string | null }) {
  return (
    <p role="status" aria-live="polite" className="min-h-5 text-sm">
      {error ? (
        <span className="font-medium text-danger">{error}</span>
      ) : result ? (
        <>
          {result.approved.length} aprovado(s).
          {result.skipped.length > 0 &&
            ` Não aprovados: ${result.skipped.map((s) => reason(s.reason)).join('; ')}.`}
        </>
      ) : null}
    </p>
  );
}

function FollowupSettingsForm({ campaignId, canEdit }: { campaignId: string; canEdit: boolean }) {
  const query = useQuery({
    queryKey: keys.settings(campaignId),
    queryFn: () => getFollowupSettings(campaignId),
  });
  return (
    <QueryState query={query} loading={<div className="h-10" />}>
      {(s) => (
        <DaysForm campaignId={campaignId} initial={s.after_business_days} canEdit={canEdit} />
      )}
    </QueryState>
  );
}

function DaysForm({
  campaignId,
  initial,
  canEdit,
}: {
  campaignId: string;
  initial: number;
  canEdit: boolean;
}) {
  const client = useQueryClient();
  const [days, setDays] = useState(String(initial));
  const save = useMutation({
    mutationFn: (n: number) => saveFollowupSettings(campaignId, n),
    onSuccess: (s) => client.setQueryData(keys.settings(campaignId), s),
  });
  const n = Number(days);
  const valid = days.trim() !== '' && Number.isInteger(n) && n >= 0 && n <= 10;
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) save.mutate(n);
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={`fu-days-${campaignId}`}>Follow-up após N dias úteis (0 = desligado)</Label>
        <Input
          id={`fu-days-${campaignId}`}
          type="number"
          inputMode="numeric"
          min={0}
          max={10}
          className="w-28"
          value={days}
          readOnly={!canEdit}
          aria-invalid={!valid}
          aria-describedby={`fu-days-${campaignId}-hint`}
          onChange={(e) => {
            setDays(e.target.value);
            save.reset();
          }}
        />
      </div>
      {canEdit && (
        <Button type="submit" variant="outline" size="sm" disabled={!valid || save.isPending}>
          {save.isPending ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <Save aria-hidden="true" />
          )}
          Salvar prazo
        </Button>
      )}
      <p id={`fu-days-${campaignId}-hint`} className="basis-full text-xs text-muted-foreground">
        {valid
          ? n === 0
            ? 'Desligado: nenhum follow-up nesta campanha.'
            : `Sábado e domingo não contam. No máximo um follow-up por lead.`
          : 'Use um número de 0 a 10.'}
        {save.isSuccess && ' Prazo salvo.'}
        {save.isError && ` ${describeError(save.error)}`}
      </p>
    </form>
  );
}

function FollowupCard({
  f,
  canEdit,
  canAdmin,
  onApprove,
  onChanged,
}: {
  f: Followup;
  canEdit: boolean;
  canAdmin: boolean;
  onApprove: () => void;
  onChanged: () => void;
}) {
  const [text, setText] = useState(f.text);
  const editable = canEdit && f.status === 'DRAFTED';
  const edit = useMutation({
    mutationFn: () => updateFollowupText(f.id, text),
    onSuccess: onChanged,
  });
  const discard = useMutation({ mutationFn: () => discardFollowup(f.id), onSuccess: onChanged });
  const [tone, label] = statusInfo[f.status];
  const textId = `fu-text-${f.id}`;
  const error = edit.error ?? discard.error;
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">{f.company_name ?? 'Lead sem nome'}</p>
        <Pill tone={tone}>{label}</Pill>
      </div>
      <Label htmlFor={textId} className="sr-only">
        Texto do follow-up
      </Label>
      <Textarea
        id={textId}
        value={text}
        readOnly={!editable}
        onChange={(e) => setText(e.target.value)}
        className="min-h-24"
      />
      {f.review_notes.length > 0 && f.status === 'DRAFTED' && (
        <p className="text-xs text-muted-foreground">
          Revisar: {f.review_notes.map(note).join('; ')}
        </p>
      )}
      {f.cancel_reason && (
        <p className="text-xs text-muted-foreground">Cancelado: {reason(f.cancel_reason)}</p>
      )}
      {f.status === 'FAILED' && f.failure_code && (
        <p className="text-xs text-danger">
          Não enviado ({f.failure_code}). Nunca é reenviado sozinho.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {editable && text !== f.text && (
          <Button
            size="sm"
            variant="outline"
            disabled={edit.isPending}
            onClick={() => edit.mutate()}
          >
            <Save aria-hidden="true" /> Salvar texto
          </Button>
        )}
        {canAdmin && f.status === 'DRAFTED' && text === f.text && (
          <Button size="sm" onClick={onApprove}>
            <Check aria-hidden="true" /> Aprovar
          </Button>
        )}
        {canEdit && (f.status === 'DRAFTED' || f.status === 'APPROVED') && (
          <Button
            size="sm"
            variant="ghost"
            disabled={discard.isPending}
            onClick={() => discard.mutate()}
          >
            <Trash2 aria-hidden="true" /> Descartar
          </Button>
        )}
      </div>
      {error && <p className="text-sm font-medium text-danger">{describeError(error)}</p>}
    </li>
  );
}
