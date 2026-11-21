'use client';

import { useId, useState } from 'react';
import {
  Ban,
  BookOpen,
  Bot,
  CircleCheck,
  Hand,
  Pause,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  ShoppingCart,
  Undo2,
  UserCheck,
  UserX,
  type LucideIcon,
} from 'lucide-react';
import { EmptyState, QueryState } from '@/components/app/states';
import {
  ConversationStateBadge,
  LeadStatusBadge,
  Pill,
  type Tone,
} from '@/components/app/status-badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  useAssumeConversation,
  useInsight,
  useMarkClientRefused,
  useRequestSuggestion,
  useSetAutomation,
} from '@/features/conversas/hooks/use-conversas';
import type { AgentAction, AIClassification, SuggestedReply } from '@/lib/api/contracts';
import { describeError } from '@/lib/api/errors';
import { clearDrafts, useDraft } from '@/lib/hooks/use-draft';
import type { Conversation } from '@/lib/api/provisional';
import {
  agentActionLabel,
  guardrailLabel,
  handoffReasonLabel,
  intentLabel,
  objectionLabel,
} from '@/lib/labels';
import { cn } from '@/lib/utils';

const pct = (n: number) => `${Math.round(n * 100)}%`;

const actionStyle: Record<AgentAction, [Tone, LucideIcon]> = {
  RESPOND: ['success', Send],
  WAIT: ['progress', Pause],
  HANDOFF: ['attention', Hand],
  STOP: ['danger', Ban],
};

/** Por que o humano não pode usar a sugestão agora (null = pode). */
export function suggestionBlockReason(
  conv: Conversation,
  suggestion: SuggestedReply | undefined,
): string | null {
  if (conv.lead_status === 'OPTED_OUT')
    return 'Contato descadastrado: nenhuma mensagem pode ser enviada.';
  if (conv.state === 'CLOSED') return 'Conversa encerrada: não é possível usar a sugestão.';
  if (conv.state === 'HUMAN_PENDING') return 'Assuma a conversa antes de usar a sugestão.';
  if (!suggestion?.text) return 'Não há sugestão disponível. Gere uma nova sugestão.';
  return null;
}

type Feedback = { kind: 'ok' | 'error'; text: string } | null;

/** Motivos curtos para devolver a conversa à IA (o backend exige motivo; fica na auditoria). */
export const RETURN_REASONS = [
  'Dúvida respondida, a IA pode seguir',
  'Cliente pediu para continuar depois',
  'Atendimento humano encerrado',
  'Outro motivo',
] as const;

/** Texto enviado ao backend: opção escolhida + detalhe opcional (até 500). Null = falta o detalhe de "Outro". */
export function returnReason(option: string, detail: string): string | null {
  const extra = detail.trim();
  if (option === 'Outro motivo') return extra ? extra.slice(0, 500) : null;
  return (extra ? `${option}: ${extra}` : option).slice(0, 500);
}

export function InsightsPanel({
  conversation: conv,
  onUseSuggestion,
}: {
  conversation: Conversation;
  onUseSuggestion: (suggestion: SuggestedReply) => void;
}) {
  const insight = useInsight(conv.id);
  const uid = useId(); // o painel pode estar montado duas vezes (coluna e Sheet)
  const suggest = useRequestSuggestion();
  const assume = useAssumeConversation();
  const automation = useSetAutomation();
  const refused = useMarkClientRefused();
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [returning, setReturning] = useState(false);
  const busy = suggest.isPending || assume.isPending || automation.isPending || refused.isPending;

  const report = (ok: string) => ({
    onSuccess: () => setFeedback({ kind: 'ok', text: ok }),
    onError: (e: unknown) => setFeedback({ kind: 'error', text: describeError(e) }),
  });

  const suggestion = insight.data?.suggestion;
  const blockReason = suggestionBlockReason(conv, suggestion);
  const canAssume = ['AI_ACTIVE', 'AUTOMATION_PAUSED', 'HUMAN_PENDING'].includes(conv.state);
  const automationMove =
    conv.state === 'AI_ACTIVE'
      ? {
          to: 'AUTOMATION_PAUSED' as const,
          label: 'Pausar automação',
          icon: Pause,
          done: 'Automação pausada. A IA não envia mensagens nesta conversa.',
        }
      : conv.state === 'AUTOMATION_PAUSED'
        ? {
            to: 'AI_ACTIVE' as const,
            label: 'Retomar automação',
            icon: Play,
            done: 'Automação retomada. A IA voltou a acompanhar a conversa.',
          }
        : conv.state === 'HUMAN_ACTIVE'
          ? {
              to: 'AI_ACTIVE' as const,
              label: 'Devolver à IA',
              icon: Undo2,
              done: 'Conversa devolvida à IA.',
            }
          : null;

  return (
    <section aria-labelledby={`insights-${uid}`} className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id={`insights-${uid}`} className="text-lg leading-tight font-semibold">
            Agente IA
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">Análise da conversa e próximas ações</p>
        </div>
      </div>

      {/* Só dados reais da conversa e do lead; temperatura/score de interesse não existem na API. */}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Atendimento</dt>
        <dd>
          <ConversationStateBadge state={conv.state} />
        </dd>
        <dt className="text-muted-foreground">Status do lead</dt>
        <dd>
          <LeadStatusBadge status={conv.lead_status} />
        </dd>
      </dl>

      {conv.state === 'HUMAN_PENDING' && conv.handoff && (
        <div className="rounded-lg border border-border bg-tint-attention p-3 text-sm">
          <p className="flex items-center gap-2 font-medium">
            <Hand className="size-4" aria-hidden="true" /> Handoff pendente:{' '}
            {handoffReasonLabel[conv.handoff.reason]}
          </p>
          <p className="mt-1 text-muted-foreground">{conv.handoff.summary}</p>
        </div>
      )}

      <QueryState
        query={insight}
        isEmpty={(d) => !d || (!d.classification && !d.suggestion)}
        empty={
          <EmptyState
            title="Sem análise da IA ainda"
            description="Ainda não há análise da IA para esta conversa. Gere uma sugestão para começar."
          />
        }
      >
        {(data) =>
          data && (
            <div className="flex flex-col gap-4">
              {data.outdated && (
                <p className="rounded-lg border border-border bg-subtle p-3 text-sm">
                  Chegou mensagem nova depois desta análise. Gere uma nova sugestão para responder a
                  ela.
                </p>
              )}
              {data.classification && <ClassificationView classification={data.classification} />}
              {data.classification && refusedByClient(conv, data.classification) && (
                <div className="rounded-lg border border-border bg-tint-attention p-3 text-sm">
                  <p className="flex items-center gap-2 font-medium">
                    <UserX className="size-4" aria-hidden="true" /> Cliente recusou?
                  </p>
                  <p className="mt-1 text-muted-foreground">
                    A IA entendeu que o cliente não tem interesse. Se você confirmar, a proposta
                    enviada fica como recusada e o card vai para Perdido no CRM. A conversa é
                    encerrada.
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2"
                    disabled={busy}
                    onClick={() =>
                      refused.mutate(conv.lead_id, {
                        onSuccess: (via) =>
                          setFeedback({
                            kind: 'ok',
                            text:
                              via === 'PROPOSAL'
                                ? 'Proposta marcada como recusada. O card foi para Perdido no CRM.'
                                : 'Lead movido para Perdido no CRM.',
                          }),
                        onError: (e) => setFeedback({ kind: 'error', text: describeError(e) }),
                      })
                    }
                  >
                    Confirmar: mover para Perdido
                  </Button>
                </div>
              )}
              {data.suggestion && <SuggestionView suggestion={data.suggestion} />}
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">Próxima ação recomendada:</span>
                <Pill tone={actionStyle[data.decision][0]} icon={actionStyle[data.decision][1]}>
                  {agentActionLabel[data.decision]}
                </Pill>
              </p>
              {data.ai_available === false && (
                <p className="text-sm text-muted-foreground">
                  IA indisponível: a conversa segue para atendimento humano.
                </p>
              )}
            </div>
          )
        }
      </QueryState>

      <div className="flex flex-col gap-2">
        <Button
          onClick={() => suggestion && onUseSuggestion(suggestion)}
          disabled={blockReason !== null}
          aria-describedby={`usar-sugestao-${uid}`}
        >
          <Send aria-hidden="true" /> Enviar sugestão
        </Button>
        <p id={`usar-sugestao-${uid}`} className="text-xs text-muted-foreground">
          {blockReason ??
            'Copia o texto para a caixa de resposta para você revisar. Nada é enviado automaticamente.'}
        </p>
        <Button
          variant="outline"
          disabled={busy || conv.state === 'CLOSED'}
          onClick={() => {
            setFeedback({ kind: 'ok', text: 'Sugestão solicitada ao Agente IA…' });
            suggest.mutate(conv.id, report('Nova sugestão gerada. Nada foi enviado ao contato.'));
          }}
        >
          <RefreshCw aria-hidden="true" /> Gerar nova sugestão
        </Button>
        {canAssume && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              assume.mutate(
                conv,
                report('Conversa assumida. Você está no controle e pode responder.'),
              )
            }
          >
            <UserCheck aria-hidden="true" /> Assumir conversa
          </Button>
        )}
        {automationMove && (
          <Button
            variant="outline"
            disabled={busy}
            aria-expanded={conv.state === 'HUMAN_ACTIVE' ? returning : undefined}
            onClick={() =>
              // Devolver à IA pede o motivo antes (o backend recusa sem ele).
              conv.state === 'HUMAN_ACTIVE'
                ? setReturning((v) => !v)
                : automation.mutate(
                    { id: conv.id, to: automationMove.to },
                    report(automationMove.done),
                  )
            }
          >
            <automationMove.icon aria-hidden="true" /> {automationMove.label}
          </Button>
        )}
        {returning && conv.state === 'HUMAN_ACTIVE' && (
          <ReturnToAiForm
            key={conv.id}
            conversationId={conv.id}
            busy={busy}
            onCancel={() => setReturning(false)}
            onConfirm={(reason) =>
              automation.mutate(
                { id: conv.id, to: 'AI_ACTIVE', reason },
                {
                  onSuccess: () => {
                    clearDrafts(`:devolver:${conv.id}`);
                    setReturning(false);
                    setFeedback({ kind: 'ok', text: 'Conversa devolvida à IA.' });
                  },
                  onError: (e) => setFeedback({ kind: 'error', text: describeError(e) }),
                },
              )
            }
          />
        )}
      </div>

      <div aria-live="polite" role="status" className="min-h-5 text-sm">
        {feedback && (
          <p
            className={cn(
              'rounded-lg border p-2',
              feedback.kind === 'error'
                ? 'border-border bg-tint-danger'
                : 'border-border bg-tint-primary',
            )}
          >
            {feedback.kind === 'error' && <span className="font-medium">Ação não concluída: </span>}
            {feedback.text}
          </p>
        )}
      </div>
    </section>
  );
}

/** Recusa sem opt-out (opt-out já vira OPTED_OUT sozinho e tem precedência) e lead ainda em aberto. */
export function refusedByClient(conv: Conversation, c: AIClassification) {
  return (
    c.intent === 'NOT_INTERESTED' &&
    !c.signals.opt_out &&
    !['OPTED_OUT', 'LOST', 'WON'].includes(conv.lead_status) &&
    conv.state !== 'CLOSED'
  );
}

function ReturnToAiForm({
  conversationId,
  busy,
  onCancel,
  onConfirm,
}: {
  conversationId: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const uid = useId();
  const [option, setOption] = useState<string>(RETURN_REASONS[0]);
  const [detail, setDetail] = useDraft(`devolver:${conversationId}`, '');
  const reason = returnReason(option, detail);
  return (
    <form
      aria-label="Motivo para devolver à IA"
      className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (reason) onConfirm(reason);
      }}
    >
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 font-medium">Por que devolver à IA?</legend>
        {RETURN_REASONS.map((r) => (
          <label key={r} className="flex items-center gap-2">
            <input
              type="radio"
              name={`motivo-${uid}`}
              value={r}
              checked={option === r}
              onChange={() => setOption(r)}
            />
            {r}
          </label>
        ))}
      </fieldset>
      <Label htmlFor={`detalhe-${uid}`} className="text-xs text-muted-foreground">
        {option === 'Outro motivo' ? 'Descreva o motivo' : 'Detalhe (opcional)'}
      </Label>
      <Textarea
        id={`detalhe-${uid}`}
        value={detail}
        maxLength={400}
        rows={2}
        onChange={(e) => setDetail(e.target.value)}
      />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy || !reason}>
          Confirmar devolução
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}

function ClassificationView({ classification: c }: { classification: AIClassification }) {
  const signals: [boolean, string, LucideIcon, Tone][] = [
    [c.signals.requests_human, 'Pediu atendimento humano', Hand, 'attention'],
    [c.signals.opt_out, 'Pediu para não receber contato', Ban, 'danger'],
    [c.signals.purchase_intent, 'Intenção de compra', ShoppingCart, 'attention'],
  ];
  return (
    <>
      <div className="rounded-lg border border-border p-3">
        <h3 className="text-sm font-semibold">Intenção detectada</h3>
        <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium">{intentLabel[c.intent]}</span>
          <span className="text-sm text-muted-foreground">
            confiança declarada {pct(c.intent_confidence)}
          </span>
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Confiança informada pelo modelo, não é probabilidade calibrada.
        </p>
      </div>

      <div className="rounded-lg border border-border p-3">
        <h3 className="text-sm font-semibold">Objeções</h3>
        {c.objections.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">Nenhuma objeção identificada.</p>
        ) : (
          <ul className="mt-1 flex flex-col gap-2">
            {c.objections.map((o, i) => (
              <li key={i} className="text-sm">
                <span className="font-medium">{objectionLabel[o.type] ?? o.type}</span>{' '}
                <span className="text-muted-foreground">({pct(o.confidence)})</span>
                {o.evidence && (
                  <blockquote className="mt-0.5 border-l-2 border-border-strong pl-2 text-muted-foreground">
                    “{o.evidence}”
                  </blockquote>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-lg border border-border p-3">
        <h3 className="text-sm font-semibold">Sinais</h3>
        <dl className="mt-1 flex flex-col gap-2 text-sm">
          {signals.map(([on, label, icon, tone]) => (
            <div key={label} className="flex items-center justify-between gap-2">
              <dt>{label}</dt>
              <dd>
                {on ? (
                  <Pill tone={tone} icon={icon}>
                    Sim
                  </Pill>
                ) : (
                  <Pill tone="muted">Não</Pill>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </>
  );
}

function SuggestionView({ suggestion: s }: { suggestion: SuggestedReply }) {
  return (
    <div className="rounded-lg border-2 border-dashed border-border-strong bg-subtle p-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Bot className="size-4" aria-hidden="true" /> Sugestão da IA — não enviada
      </h3>
      {s.text ? (
        <blockquote className="mt-2 text-sm break-words whitespace-pre-wrap">{s.text}</blockquote>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">
          A IA não propôs texto para esta mensagem.
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {s.guardrail_flags.map((f) => (
          <Pill key={f} tone="attention" icon={ShieldAlert}>
            {guardrailLabel[f]}
          </Pill>
        ))}
        {s.requires_human_review && (
          <Pill tone="attention" icon={UserCheck}>
            Revisão humana obrigatória
          </Pill>
        )}
        {s.guardrail_flags.length === 0 && !s.requires_human_review && (
          <Pill tone="neutral" icon={CircleCheck}>
            Sem alertas de guardrail
          </Pill>
        )}
      </div>
      <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
        <BookOpen className="size-3.5" aria-hidden="true" />
        {s.citations.length === 1 ? '1 fonte citada' : `${s.citations.length} fontes citadas`} da
        base de conhecimento · confiança {pct(s.confidence)}
      </p>
      {s.rationale && (
        <p className="mt-1 text-xs text-muted-foreground">Justificativa: {s.rationale}</p>
      )}
    </div>
  );
}
