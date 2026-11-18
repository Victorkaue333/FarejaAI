'use client';

import { useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { motion } from 'motion/react';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  ArrowRight,
  Bot,
  Clock,
  ListChecks,
  Play,
  PlayCircle,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  User,
} from 'lucide-react';
import { LineChart } from '@/components/app/charts/line-chart';
import {
  ActionIcon,
  DetailSkeleton,
  ProgressStatus,
  SkeletonRegion,
  TableSkeleton,
} from '@/components/app/loading';
import { SectionCard } from '@/components/app/section-card';
import { EmptyState, QueryState } from '@/components/app/states';
import { Pill } from '@/components/app/status-badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import type { SimulationOutcome } from '@/features/agente/api/agente';
import {
  useEvaluationTrend,
  usePermission,
  useRunSimulation,
  useSimulationScenarios,
} from '@/features/agente/hooks/use-agente';
import type { EvaluationPoint } from '@/features/agente/mocks/agente';
import {
  simulationMessageSchema,
  type SimulationMessageInput,
} from '@/features/agente/schemas/knowledge-document';
import { describeError } from '@/lib/api/errors';
import { isMock } from '@/lib/env';
import { fadeIn } from '@/lib/motion';
import { agentActionLabel, guardrailLabel, intentLabel, objectionLabel } from '@/lib/labels';
import { FictitiousNote, PermissionNote, pct, resultKey, scenarioResultStyle } from './shared';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="flex flex-wrap gap-1.5 text-sm">{children}</dd>
    </div>
  );
}

/** Metadados do resultado. O texto da sugestão fica no balão do chat (SuggestionBubble). */
function SimulationResult({ outcome }: { outcome: SimulationOutcome }) {
  if (outcome.kind === 'queued') {
    return (
      <div className="flex flex-col gap-2">
        <Pill tone="progress" icon={Clock}>
          Execução enfileirada
        </Pill>
        <p className="text-sm text-muted-foreground">
          O contrato ainda não tem rota para consultar o resultado desta execução.
        </p>
      </div>
    );
  }
  const { classification, suggestion, decision } = outcome.result;
  return (
    <div className="flex flex-col gap-4">
      {classification && (
        <dl className="grid grid-cols-1 gap-3">
          <Field label="Intenção">
            {intentLabel[classification.intent]} ({pct(classification.intent_confidence)} de
            confiança declarada)
          </Field>
          <Field label="Objeções">
            {classification.objections.length
              ? classification.objections.map((o) => (
                  <Pill key={o.type} tone="attention">
                    {objectionLabel[o.type]} · {pct(o.confidence)}
                  </Pill>
                ))
              : 'Nenhuma'}
          </Field>
        </dl>
      )}
      {suggestion && (
        <>
          <dl className="grid grid-cols-2 gap-3">
            <Field label="Confiança declarada">{pct(suggestion.confidence)}</Field>
            <Field label="Citações da base">{suggestion.citations.length}</Field>
          </dl>
          <dl className="grid grid-cols-1 gap-3">
            <Field label="Sinais de guardrail">
              {suggestion.guardrail_flags.length
                ? suggestion.guardrail_flags.map((f) => (
                    <Pill key={f} tone="attention" icon={ShieldAlert}>
                      {guardrailLabel[f]}
                    </Pill>
                  ))
                : 'Nenhum'}
            </Field>
            <Field label="Ação recomendada pela IA">
              <Pill tone="neutral">{agentActionLabel[suggestion.recommended_action]}</Pill>
            </Field>
            <Field label="Decisão do backend">
              <Pill tone="info" icon={ArrowRight}>
                {agentActionLabel[decision]}
              </Pill>
            </Field>
          </dl>
          <p className="text-xs text-muted-foreground">
            A IA só sugere; o backend decide e pode rebaixar a recomendação, nunca promovê-la. Nesta
            simulação a resposta automática está desabilitada.
          </p>
        </>
      )}
    </div>
  );
}

/** Balão da sugestão: tracejado e rotulado, nunca com cara de mensagem enviada (DESIGN §15). */
function SuggestionBubble({ outcome }: { outcome: SimulationOutcome }) {
  const text = outcome.kind === 'result' ? outcome.result.suggestion?.text : null;
  return (
    <div className="flex max-w-[92%] items-start gap-2 self-start">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-tint-primary">
        <Bot className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0 rounded-lg border border-dashed border-border-strong bg-card px-3 py-2">
        {outcome.kind === 'result' && (
          <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
            <Sparkles className="size-3.5" aria-hidden="true" /> Sugestão da IA — rascunho, não
            enviado
          </p>
        )}
        <p className="text-sm">
          {text ??
            (outcome.kind === 'queued'
              ? 'Teste enfileirado no AI Engine. O contrato ainda não devolve a resposta.'
              : 'A IA não gerou sugestão para esta mensagem.')}
        </p>
      </div>
    </div>
  );
}

/** Simulação de conversa (FR-AI-005). POST /v1/ai/simulations exige papel vendas ou acima. */
export function ConversationLab() {
  const run = useRunSimulation();
  const { allowed, hint } = usePermission('sales');
  const [sent, setSent] = useState<string | null>(null);
  const ids = useId();
  const fieldId = `${ids}-message`;
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<SimulationMessageInput>({
    resolver: zodResolver(simulationMessageSchema),
    defaultValues: { message: '' },
  });
  const onSubmit = handleSubmit((values) => {
    setSent(values.message);
    run.mutate(values.message, { onSuccess: () => reset() });
  });
  const describedBy =
    [errors.message && `${fieldId}-error`, hint && `${ids}-perm`].filter(Boolean).join(' ') ||
    undefined;

  return (
    <SectionCard
      title="Simulação de conversa"
      description="Teste como o agente classifica e responde a uma mensagem de venda"
      icon={PlayCircle}
      className="@container"
    >
      <div className="grid grid-cols-1 gap-4 @lg:grid-cols-[minmax(0,1fr)_13rem]">
        <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-subtle p-3">
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Pill tone="info" icon={ShieldCheck}>
              Ambiente de teste
            </Pill>
            Nenhuma mensagem é enviada a contatos reais.
          </p>
          <div aria-live="polite" className="flex min-h-24 flex-col gap-3">
            {sent ? (
              <div className="flex max-w-[92%] items-start gap-2 self-end">
                <p className="min-w-0 rounded-lg bg-tint-info px-3 py-2 text-sm break-words">
                  <span className="sr-only">Mensagem de teste: </span>
                  {sent}
                </p>
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-card">
                  <User className="size-4" aria-hidden="true" />
                </span>
              </div>
            ) : (
              <p className="m-auto text-center text-sm text-muted-foreground">
                Escreva uma mensagem como se fosse o contato e execute o teste.
              </p>
            )}
            {run.isPending && (
              <ProgressStatus
                // No modo API a chamada só enfileira o teste (POST /v1/ai/simulations).
                label={isMock() ? 'Gerando sugestão da IA' : 'Enfileirando o teste no AI Engine'}
                stage={isMock() ? 'modo demonstração' : undefined}
              />
            )}
            {run.isSuccess && (
              <motion.div {...fadeIn} className="flex min-w-0 flex-col">
                <SuggestionBubble outcome={run.data} />
              </motion.div>
            )}
          </div>
          <form onSubmit={onSubmit} noValidate className="flex flex-col gap-2">
            <Label htmlFor={fieldId} className="sr-only">
              Mensagem de teste
            </Label>
            <Textarea
              id={fieldId}
              rows={2}
              className="bg-card"
              placeholder="Ex.: Quanto custa um site para a minha barbearia?"
              aria-invalid={!!errors.message}
              aria-describedby={describedBy}
              {...register('message')}
            />
            {errors.message && (
              <p id={`${fieldId}-error`} className="text-sm font-medium text-danger">
                {errors.message.message}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <Button type="submit" disabled={run.isPending || !allowed} className="w-fit">
                <ActionIcon icon={Play} busy={run.isPending} />{' '}
                {run.isPending ? 'Executando…' : 'Executar teste'}
              </Button>
              <PermissionNote id={`${ids}-perm`} hint={hint} />
            </div>
            {!isMock() && (
              <p className="text-xs text-muted-foreground">
                No modo API o teste é enfileirado em POST /v1/ai/simulations. O contrato ainda não
                recebe a mensagem digitada: ela não é enviada.
              </p>
            )}
          </form>
        </div>
        <div aria-live="polite" className="flex min-w-0 flex-col gap-2">
          <h3 className="font-semibold">Resultado</h3>
          {run.isPending && <DetailSkeleton bare fields={3} className="mt-1" />}
          {run.isError && (
            <p role="alert" className="text-sm font-medium text-danger">
              {describeError(run.error)}
            </p>
          )}
          {run.isSuccess && (
            <motion.div {...fadeIn} className="flex min-w-0 flex-col gap-2">
              <SimulationResult outcome={run.data} />
            </motion.div>
          )}
          {run.isIdle && (
            <p className="text-sm text-muted-foreground">
              Intenção, objeções, guardrails e a decisão do backend aparecem aqui.
            </p>
          )}
          {isMock() && run.isSuccess && (
            <FictitiousNote>Resultado fictício — modo demonstração</FictitiousNote>
          )}
        </div>
      </div>
    </SectionCard>
  );
}

function RegressionScenarios() {
  const scenarios = useSimulationScenarios();
  return (
    <SectionCard
      title="Cenários de regressão"
      description="Casos críticos que precisam passar antes de qualquer mudança no agente"
      icon={ListChecks}
      bodyClassName="px-0 pb-2"
    >
      <QueryState
        query={scenarios}
        loading={<TableSkeleton rows={4} columns={3} />}
        isEmpty={(d) => d.length === 0}
        empty={<EmptyState title="Nenhum cenário cadastrado" />}
      >
        {(data) => (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <caption className="sr-only">Cenários de regressão e último resultado</caption>
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th scope="col" className="px-5 py-2 font-medium">
                    Cenário
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Ação esperada
                  </th>
                  <th scope="col" className="px-5 py-2 font-medium">
                    Último resultado
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.map((s) => {
                  const [tone, icon, label] = scenarioResultStyle[resultKey(s)];
                  return (
                    <tr key={s.id}>
                      <td className="px-5 py-2.5">
                        <span className="font-medium">{s.title}</span>
                        {s.critical && (
                          <Pill tone="attention" icon={ShieldAlert} className="ml-2 align-middle">
                            Crítico
                          </Pill>
                        )}
                      </td>
                      <td className="px-3 py-2.5">{agentActionLabel[s.expected_action]}</td>
                      <td className="px-5 py-2.5">
                        <Pill tone={tone} icon={icon}>
                          {label}
                        </Pill>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {isMock() && (
              <div className="px-5 pt-3">
                <FictitiousNote />
              </div>
            )}
          </div>
        )}
      </QueryState>
    </SectionCard>
  );
}

/** Série do mock: cenários aprovados e confiança média por dia. No modo API não há rota. */
export function EvaluationTrendChart({ data }: { data: EvaluationPoint[] }) {
  return (
    <div className="flex flex-col gap-2">
      <LineChart
        title="Cenários aprovados e confiança média por dia, em porcentagem (fictício)"
        yMax={100}
        points={data.map((p) => ({
          label: p.day,
          values: { pass: p.pass_rate, conf: p.avg_confidence },
        }))}
        series={[
          {
            key: 'pass',
            label: 'Cenários aprovados (%)',
            strokeClass: 'stroke-chart-1',
            fillClass: 'fill-chart-1',
            area: true,
          },
          {
            key: 'conf',
            label: 'Confiança média (%)',
            strokeClass: 'stroke-chart-2',
            fillClass: 'fill-chart-2',
            dashed: true,
          },
        ]}
      />
      {isMock() && <FictitiousNote>Valores fictícios — modo demonstração</FictitiousNote>}
    </div>
  );
}

export const trendLoading = (
  <SkeletonRegion>
    <Skeleton className="h-56 w-full rounded-lg" />
  </SkeletonRegion>
);

function EvaluationTrend() {
  const trend = useEvaluationTrend();
  return (
    <SectionCard title="Evolução das avaliações" description="Últimos 7 dias" icon={TrendingUp}>
      <QueryState
        query={trend}
        loading={trendLoading}
        isEmpty={(d) => d.length === 0}
        empty={<EmptyState title="Sem avaliações no período" />}
      >
        {(data) => <EvaluationTrendChart data={data} />}
      </QueryState>
    </SectionCard>
  );
}

export function SimulationsSection() {
  return (
    <div className="flex flex-col gap-4">
      <ConversationLab />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <RegressionScenarios />
        <EvaluationTrend />
      </div>
    </div>
  );
}
