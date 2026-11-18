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
  Sparkles,
  Undo2,
  UserCheck,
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
import {
  useAssumeConversation,
  useInsight,
  useRequestSuggestion,
  useSetAutomation,
} from '@/features/conversas/hooks/use-conversas';
import type { AgentAction, AIClassification, SuggestedReply } from '@/lib/api/contracts';
import { describeError } from '@/lib/api/errors';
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
  const [feedback, setFeedback] = useState<Feedback>(null);
  const busy = suggest.isPending || assume.isPending || automation.isPending;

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
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-tint-highlight">
            <Sparkles className="size-5" aria-hidden="true" />
          </span>
          <div>
            <h2 id={`insights-${uid}`} className="text-lg leading-tight font-semibold">
              Agente IA
            </h2>
            <p className="text-sm text-muted-foreground">Análise da conversa e próximas ações</p>
          </div>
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
          <p className="flex items-center gap-1.5 font-medium">
            <Hand className="size-4" aria-hidden="true" /> Handoff pendente:{' '}
            {handoffReasonLabel[conv.handoff.reason]}
          </p>
          <p className="mt-1 text-muted-foreground">{conv.handoff.summary}</p>
        </div>
      )}

      <QueryState
        query={insight}
        isEmpty={(d) => !d.classification && !d.suggestion}
        empty={
          <EmptyState
            title="Sem análise da IA ainda"
            description="Use “Gerar nova sugestão” para classificar a última mensagem do contato."
          />
        }
      >
        {(data) => (
          <div className="flex flex-col gap-4">
            {data.classification && <ClassificationView classification={data.classification} />}
            {data.suggestion && <SuggestionView suggestion={data.suggestion} />}
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">Decisão do backend:</span>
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
        )}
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
            onClick={() =>
              automation.mutate({ id: conv.id, to: automationMove.to }, report(automationMove.done))
            }
          >
            <automationMove.icon aria-hidden="true" /> {automationMove.label}
          </Button>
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
        <dl className="mt-1 flex flex-col gap-1.5 text-sm">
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
      <h3 className="flex items-center gap-1.5 text-sm font-semibold">
        <Bot className="size-4" aria-hidden="true" /> Sugestão da IA — não enviada
      </h3>
      {s.text ? (
        <blockquote className="mt-2 text-sm break-words whitespace-pre-wrap">{s.text}</blockquote>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">
          A IA não propôs texto para esta mensagem.
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5">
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
      <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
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
