'use client';

import { IdentityHint } from '@/components/app/identity-hint';
import { useEffect, useRef, useState, type Ref } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  History,
  Lock,
  Send,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { InitialsAvatar } from '@/components/app/initials-avatar';
import { ActionIcon, SkeletonRegion } from '@/components/app/loading';
import { EmptyState, QueryState } from '@/components/app/states';
import { ConversationStateBadge, LeadStatusBadge, Pill } from '@/components/app/status-badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useSession } from '@/features/auth/hooks/use-session';
import { HUMAN_SEND_STATES } from '@/features/conversas/api/conversas';
import {
  useMessages,
  useReviewSend,
  useSendHumanMessage,
  useSimulateInbound,
} from '@/features/conversas/hooks/use-conversas';
import type { GuardrailFlag } from '@/lib/api/contracts';
import { describeError, isSendOutcomeUncertain } from '@/lib/api/errors';
import type { Conversation, Message } from '@/lib/api/provisional';
import { isMock } from '@/lib/env';
import { formatTime } from '@/lib/format';
import { guardrailLabel } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { ChannelStatus } from './ChannelStatus';
import { CommercialHistory } from './CommercialHistory';

export interface Draft {
  conversationId: string;
  text: string;
  /** Texto original da sugestão copiada; com guardrail, o humano precisa editá-lo antes de enviar. */
  source: string | null;
  flags: GuardrailFlag[];
}

const SHOW_SIMULATOR = isMock() || process.env.NODE_ENV === 'development';

export function ChatPanel({
  conversation: conv,
  draft,
  onDraftChange,
  composerRef,
  onOpenInsights,
  onBack,
  className,
}: {
  conversation: Conversation;
  draft: Draft | null;
  onDraftChange: (draft: Draft | null) => void;
  composerRef: Ref<HTMLTextAreaElement>;
  onOpenInsights: () => void;
  /** Celular: volta da conversa para a lista. */
  onBack: () => void;
  className?: string;
}) {
  const [historyOpen, setHistoryOpen] = useState(false);

  return (
    <section
      aria-labelledby="chat-titulo"
      className={cn('flex min-h-0 min-w-0 flex-col', className)}
    >
      <header className="flex shrink-0 flex-col gap-2 border-b border-border px-3 py-2.5 sm:px-4">
        <div className="flex items-center gap-2 sm:gap-3">
          <Button
            variant="ghost"
            size="icon-sm"
            className="-ml-1 md:hidden"
            onClick={onBack}
            aria-label="Voltar para a lista de conversas"
          >
            <ArrowLeft aria-hidden="true" />
          </Button>
          <InitialsAvatar name={conv.company_name} className="hidden size-10 sm:inline-flex" />
          <div className="min-w-0 flex-1">
            <h2
              id="chat-titulo"
              title={conv.company_name}
              className={cn(
                'truncate leading-tight font-semibold',
                conv.identity_source === 'unidentified' && 'text-muted-foreground italic',
              )}
            >
              {conv.company_name}
            </h2>
            <p className="truncate text-xs text-muted-foreground">
              {conv.contact_name ?? 'Contato sem nome informado'}
              <IdentityHint
                source={conv.identity_source}
                simulated={conv.channel === 'SIMULATED'}
                className="inline before:content-['_·_']"
              />
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => setHistoryOpen(true)}>
            <History aria-hidden="true" />
            <span className="sr-only lg:not-sr-only xl:sr-only 2xl:not-sr-only">
              Histórico comercial
            </span>
          </Button>
          <Button variant="outline" size="sm" className="xl:hidden" onClick={onOpenInsights}>
            <Sparkles aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">Agente IA</span>
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <ConversationStateBadge state={conv.state} className="xl:hidden" />
          <LeadStatusBadge status={conv.lead_status} className="xl:hidden" />
          <span className="ml-auto">
            <ChannelStatus />
          </span>
        </div>
      </header>

      <Timeline conversation={conv} />
      <Composer
        key={conv.id}
        conversation={conv}
        draft={draft?.conversationId === conv.id ? draft : null}
        onDraftChange={onDraftChange}
        composerRef={composerRef}
      />
      {/* Encerrada não recebe mensagem nenhuma, nem simulada. */}
      {SHOW_SIMULATOR && conv.state !== 'CLOSED' && (
        <Simulator key={`sim-${conv.id}`} conversation={conv} />
      )}

      <CommercialHistory conversation={conv} open={historyOpen} onOpenChange={setHistoryOpen} />
    </section>
  );
}

function authorName(m: Message, conv: Conversation) {
  if (m.author === 'AI') return 'Agente IA';
  if (m.author === 'HUMAN') return 'Equipe';
  if (m.author === 'SYSTEM') return 'Sistema';
  return conv.contact_name ?? 'Contato';
}

/** Separador por dia, como em apps de mensagem: "Hoje", "Ontem" ou a data. */
function dayLabel(iso: string) {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(new Date()) - day(new Date(iso))) / 86_400_000);
  if (diff === 0) return 'Hoje';
  if (diff === 1) return 'Ontem';
  return new Date(iso).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

function TimelineSkeleton() {
  return (
    <SkeletonRegion label="Carregando mensagens" className="flex flex-col gap-3">
      {['self-start w-3/5', 'self-end w-1/2', 'self-start w-2/5', 'self-end w-3/5'].map((c) => (
        <Skeleton key={c} className={cn('h-12 rounded-2xl', c)} />
      ))}
    </SkeletonRegion>
  );
}

function Timeline({ conversation: conv }: { conversation: Conversation }) {
  const messages = useMessages(conv.id);
  const scroller = useRef<HTMLDivElement>(null);
  const count = messages.data?.length ?? 0;

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count, conv.id]);

  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto bg-subtle px-3 py-4 sm:px-6">
      <QueryState
        query={messages}
        loading={<TimelineSkeleton />}
        isEmpty={(d) => d.length === 0}
        empty={
          <EmptyState
            title="Nenhuma mensagem ainda"
            description="A conversa foi aberta no canal simulado."
          />
        }
      >
        {(items) => (
          <ol aria-label="Mensagens da conversa" className="flex flex-col gap-1.5">
            {items.map((m, i) => {
              const inbound = m.direction === 'INBOUND';
              const day = dayLabel(m.created_at);
              const newDay = i === 0 || dayLabel(items[i - 1]!.created_at) !== day;
              return (
                <li key={m.id} className="flex flex-col">
                  {newDay && (
                    <span className="my-2 self-center rounded-full border border-border bg-card px-2.5 py-0.5 text-xs text-muted-foreground">
                      {day}
                    </span>
                  )}
                  <div
                    className={cn(
                      'flex max-w-[85%] flex-col gap-0.5 rounded-2xl border px-3 py-1.5 text-sm sm:max-w-[75%]',
                      m.author === 'SYSTEM'
                        ? 'self-center border-dashed border-border bg-card text-muted-foreground'
                        : inbound
                          ? 'self-start rounded-tl-sm border-border bg-card'
                          : m.author === 'AI'
                            ? 'self-end rounded-tr-sm border-border bg-tint-info'
                            : 'self-end rounded-tr-sm border-border bg-tint-primary',
                    )}
                  >
                    {/* Saída mostra quem escreveu (IA ou equipe); a entrada é sempre do contato. */}
                    <span className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
                      {m.author === 'AI' && <Bot className="size-3.5" aria-hidden="true" />}
                      <span className={cn(inbound && 'sr-only')}>{authorName(m, conv)}</span>
                      {m.simulated && <Pill tone="muted">Simulada</Pill>}
                      {m.status === 'OUTCOME_UNKNOWN' && (
                        <Pill tone="attention" icon={AlertTriangle}>
                          Envio não confirmado
                        </Pill>
                      )}
                    </span>
                    <p className="break-words whitespace-pre-wrap">{m.text}</p>
                    {m.status === 'OUTCOME_UNKNOWN' && <SendReview message={m} />}
                    <time
                      dateTime={m.created_at}
                      className="self-end text-[11px] leading-none text-muted-foreground"
                    >
                      {formatTime(m.created_at)}
                    </time>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </QueryState>
    </div>
  );
}

/**
 * Envio que talvez tenha saído (Fase 1.4): quem pode (autor ou admin+) confere no aparelho e registra o
 * resultado. Nada é reenviado daqui; "não saiu" só libera novos envios na conversa.
 */
function SendReview({ message: m }: { message: Message }) {
  const session = useSession();
  const review = useReviewSend();
  const [error, setError] = useState<string | null>(null);
  const s = session.data;
  const canReview =
    !!s &&
    (s.role === 'owner' ||
      s.role === 'admin' ||
      (s.role === 'sales' && m.author_user_id === s.user.id));
  if (!canReview) {
    return (
      <p className="text-xs text-muted-foreground">
        Em verificação: o autor ou um administrador confere no WhatsApp. Não reenvie.
      </p>
    );
  }
  const resolve = (outcome: 'SENT' | 'NOT_SENT') =>
    review.mutate({ messageId: m.id, outcome }, { onError: (err) => setError(describeError(err)) });
  return (
    <div className="flex flex-col gap-1 text-xs">
      <p>Confira no WhatsApp se esta mensagem chegou ao contato. Não reenvie antes disso.</p>
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="xs"
          variant="outline"
          disabled={review.isPending}
          onClick={() => resolve('SENT')}
        >
          Chegou ao contato
        </Button>
        <Button
          size="xs"
          variant="outline"
          disabled={review.isPending}
          onClick={() => resolve('NOT_SENT')}
        >
          Não chegou
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

function Composer({
  conversation: conv,
  draft,
  onDraftChange,
  composerRef,
}: {
  conversation: Conversation;
  draft: Draft | null;
  onDraftChange: (draft: Draft | null) => void;
  composerRef: Ref<HTMLTextAreaElement>;
}) {
  const send = useSendHumanMessage();
  const [status, setStatus] = useState<{
    kind: 'ok' | 'error' | 'uncertain';
    text: string;
  } | null>(null);
  const text = draft?.text ?? '';
  const flags = draft?.flags ?? [];
  const mustEdit = flags.length > 0 && text.trim() === draft?.source?.trim();

  const blocked =
    conv.lead_status === 'OPTED_OUT'
      ? 'O contato pediu para não receber mensagens. O envio está bloqueado.'
      : conv.state === 'CLOSED'
        ? 'Conversa encerrada. Não é possível enviar mensagens.'
        : !HUMAN_SEND_STATES.includes(conv.state)
          ? 'Assuma a conversa para responder. Use “Assumir conversa” no painel Agente IA.'
          : null;

  const hintId = `composer-ajuda-${conv.id}`;

  return (
    <form
      className="flex shrink-0 flex-col gap-2 border-t border-border px-3 py-2.5 sm:px-4"
      onSubmit={(e) => {
        e.preventDefault();
        setStatus(null);
        send.mutate(
          { id: conv.id, text },
          {
            onSuccess: () => {
              onDraftChange(null);
              setStatus({ kind: 'ok', text: 'Mensagem enviada para a fila do canal simulado.' });
            },
            onError: (err) => {
              // Talvez tenha saído: sem "tentar de novo" (o rascunho sai do campo para não reenviar).
              if (isSendOutcomeUncertain(err)) onDraftChange(null);
              setStatus({
                kind: isSendOutcomeUncertain(err) ? 'uncertain' : 'error',
                text: describeError(err),
              });
            },
          },
        );
      }}
    >
      <label htmlFor={`composer-${conv.id}`} className="sr-only">
        Responder como humano
      </label>
      {flags.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-border bg-tint-attention p-2 text-sm">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>
            A sugestão foi sinalizada ({flags.map((f) => guardrailLabel[f]).join(', ')}). Revise e
            edite o texto antes de enviar: não informe preços nem prazos que não estejam aprovados.
          </p>
        </div>
      )}
      <div className="flex items-end gap-2">
        <Textarea
          id={`composer-${conv.id}`}
          ref={composerRef}
          value={text}
          disabled={blocked !== null}
          aria-describedby={hintId}
          maxLength={2000}
          rows={1}
          placeholder={blocked ? 'Envio indisponível' : 'Escreva sua mensagem para o contato'}
          onChange={(e) =>
            onDraftChange({
              conversationId: conv.id,
              text: e.target.value,
              source: draft?.source ?? null,
              flags,
            })
          }
          className="max-h-40 min-h-10 resize-none bg-background"
        />
        <Button
          type="submit"
          className="h-10"
          disabled={blocked !== null || !text.trim() || mustEdit || send.isPending}
        >
          <ActionIcon icon={Send} busy={send.isPending} />
          <span className="sr-only sm:not-sr-only">{send.isPending ? 'Enviando…' : 'Enviar'}</span>
        </Button>
      </div>
      <p id={hintId} className="flex items-start gap-1.5 text-xs text-muted-foreground">
        {blocked && <Lock className="mt-px size-3.5 shrink-0" aria-hidden="true" />}
        {blocked ??
          (mustEdit
            ? 'Edite o texto sugerido antes de enviar.'
            : 'O envio passa pela política do backend antes de chegar ao contato.')}
      </p>
      <div aria-live="polite" role="status" className="text-sm">
        {status && (
          <p
            className={cn(
              'rounded-lg border border-border p-2',
              status.kind === 'error'
                ? 'bg-tint-danger'
                : status.kind === 'uncertain'
                  ? 'bg-tint-attention'
                  : 'bg-tint-primary',
            )}
          >
            {status.kind === 'error' && <span className="font-medium">Mensagem não enviada: </span>}
            {status.kind === 'uncertain' && (
              <span className="font-medium">Envio não confirmado: </span>
            )}
            {status.text}
          </p>
        )}
      </div>
    </form>
  );
}

function Simulator({ conversation: conv }: { conversation: Conversation }) {
  const simulate = useSimulateInbound();
  const [text, setText] = useState('');
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  return (
    <details className="max-h-[45%] shrink-0 overflow-y-auto border-t border-dashed border-border-strong px-3 py-2 text-sm sm:px-4">
      <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
        Simulação (somente desenvolvimento)
      </summary>
      <form
        className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          simulate.mutate(
            { id: conv.id, text },
            {
              onSuccess: () => {
                setText('');
                setStatus({
                  kind: 'ok',
                  text: 'Mensagem simulada registrada. Gere uma nova sugestão para analisá-la.',
                });
              },
              onError: (err) => setStatus({ kind: 'error', text: describeError(err) }),
            },
          );
        }}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <label htmlFor={`simular-${conv.id}`} className="text-xs text-muted-foreground">
            Texto fictício enviado como se fosse o contato
          </label>
          <Input
            id={`simular-${conv.id}`}
            value={text}
            maxLength={2000}
            onChange={(e) => setText(e.target.value)}
            placeholder="Ex.: Quanto custa um site?"
          />
        </div>
        <Button
          type="submit"
          variant="outline"
          size="sm"
          disabled={!text.trim() || simulate.isPending}
        >
          Simular mensagem do contato
        </Button>
      </form>
      <div aria-live="polite" role="status" className="mt-2">
        {status && (
          <p
            className={cn(
              'rounded-lg border border-border p-2',
              status.kind === 'error' ? 'bg-tint-danger' : 'bg-tint-primary',
            )}
          >
            {status.text}
          </p>
        )}
      </div>
    </details>
  );
}
