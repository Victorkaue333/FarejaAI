'use client';

import { useId, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Bot,
  Database,
  FileStack,
  FolderOpen,
  Gauge,
  Layers,
  MessagesSquare,
  Plug,
  RefreshCw,
  Target,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { ActionIcon, CardGridSkeleton, TextSkeleton } from '@/components/app/loading';
import { SectionCard } from '@/components/app/section-card';
import { EmptyState, QueryState } from '@/components/app/states';
import { Pill } from '@/components/app/status-badge';
import { Button } from '@/components/ui/button';
import {
  useAiStatus,
  useEvaluationTrend,
  useKnowledgeDocuments,
  usePermission,
  useSimulationScenarios,
  useTestAiProvider,
} from '@/features/agente/hooks/use-agente';
import {
  collectionsByKind,
  lastUpdated,
  latestVersions,
} from '@/features/agente/lib/knowledge-summary';
import { describeError } from '@/lib/api/errors';
import { isMock } from '@/lib/env';
import { formatNumber, formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { UploadDialog } from './knowledge';
import { PlaybookCard } from './playbook';
import {
  FictitiousNote,
  PermissionNote,
  Unavailable,
  engineStyle,
  indexStatusStyle,
  indexStyle,
  knowledgeKindLabel,
  ollamaStyle,
  scenarioResultStyle,
} from './shared';
import { ConversationLab, EvaluationTrendChart, trendLoading } from './simulations';

export type AgenteTab = 'overview' | 'models' | 'knowledge' | 'playbook' | 'simulations';

// Tons suaves do mock (verde, azul, laranja, amarelo); texto sempre --text/--text-muted (AA testado).
const tint = {
  primary: 'bg-tint-primary',
  info: 'bg-tint-info',
  attention: 'bg-tint-attention',
  highlight: 'bg-tint-highlight',
} as const;

function StatusCard({
  title,
  icon: Icon,
  tone,
  children,
}: {
  title: string;
  icon: LucideIcon;
  tone: keyof typeof tint;
  children: React.ReactNode;
}) {
  const mock = isMock();
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-2 rounded-xl border p-4',
        tint[tone],
        mock ? 'border-dashed border-border-strong' : 'border-border',
      )}
    >
      <div className="flex items-center gap-2">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-card">
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <h3 className="font-semibold">{title}</h3>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">{children}</div>
      {mock && <FictitiousNote>Status fictício — modo demonstração</FictitiousNote>}
    </div>
  );
}

/** Teste do Ollama configurado no servidor (POST /v1/ai/providers/test, admin+). */
function TestConnection() {
  const test = useTestAiProvider();
  const { allowed, hint } = usePermission('admin');
  const hintId = useId();
  return (
    <div className="mt-1 flex flex-col gap-1.5">
      <p className="text-xs text-muted-foreground">
        O endereço do Ollama vem da variável de ambiente do servidor (OLLAMA_BASE_URL) e não pode
        ser editado aqui.
      </p>
      <Button
        variant="outline"
        size="sm"
        onClick={() => test.mutate()}
        disabled={test.isPending || !allowed}
        aria-describedby={hint ? hintId : undefined}
        className="w-fit bg-card"
      >
        <ActionIcon icon={RefreshCw} busy={test.isPending} />
        {test.isPending ? 'Testando…' : 'Testar conexão'}
      </Button>
      <PermissionNote id={hintId} hint={hint} />
      <p aria-live="polite" role="status" className="text-sm font-medium empty:sr-only">
        {test.isSuccess && test.data.message}
        {test.isError && `Falha no teste: ${describeError(test.error)}`}
      </p>
    </div>
  );
}

const grid = 'grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4';

/** Somente o que GET /v1/ai/status devolve: a latência não vem na resposta. */
export function AiStatusCards({ onNavigate }: { onNavigate: (tab: AgenteTab) => void }) {
  const status = useAiStatus();
  return (
    <section aria-labelledby="ai-status-heading" className="flex flex-col gap-3">
      <h2 id="ai-status-heading" className="sr-only">
        Status do motor de IA
      </h2>
      <QueryState
        query={status}
        loading={<CardGridSkeleton count={4} className={grid} cardClassName="h-32" />}
      >
        {(data) => {
          const [engineTone, engineIcon, engineLabel] = engineStyle[data.engine];
          const [ollamaTone, ollamaIcon, ollamaLabel] = ollamaStyle[data.ollama];
          return (
            <div className={grid}>
              <StatusCard title="Ollama" icon={Plug} tone="primary">
                <p className="text-sm text-muted-foreground">Servidor local de modelos</p>
                <div className="flex flex-wrap gap-1.5">
                  <Pill tone={ollamaTone} icon={ollamaIcon}>
                    {ollamaLabel}
                  </Pill>
                  <Pill tone={engineTone} icon={engineIcon}>
                    AI Engine: {engineLabel}
                  </Pill>
                </div>
                <TestConnection />
              </StatusCard>
              <StatusCard title="Modelo atual" icon={Bot} tone="info">
                <p className="font-mono text-base font-semibold break-all">
                  {data.model ?? 'Não informado'}
                </p>
                <p className="text-sm text-muted-foreground">Configurado em OLLAMA_MODEL.</p>
                <Button
                  variant="link"
                  size="sm"
                  className="mt-auto h-auto w-fit p-0"
                  onClick={() => onNavigate('models')}
                >
                  Ver modelos <ArrowRight aria-hidden="true" />
                </Button>
              </StatusCard>
              <StatusCard title="Latência média" icon={Zap} tone="attention">
                <Unavailable reason="O status do AI Engine ainda não informa tempo de resposta." />
              </StatusCard>
              <StatusCard title="Embedding" icon={Layers} tone="highlight">
                <p className="font-mono text-base font-semibold break-all">
                  {data.embed_model ?? 'Não informado'}
                </p>
                {data.index && (
                  <Pill tone={indexStyle[data.index][0]} icon={indexStyle[data.index][1]}>
                    Índice: {indexStyle[data.index][2]}
                  </Pill>
                )}
              </StatusCard>
            </div>
          );
        }}
      </QueryState>
    </section>
  );
}

function MiniStat({
  icon: Icon,
  value,
  label,
  children,
}: {
  icon: LucideIcon;
  value: React.ReactNode;
  label: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-subtle p-3">
      <Icon className="size-5" aria-hidden="true" />
      <p className="tabular font-heading text-xl font-semibold">{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

/** txtai: tudo derivado de GET /v1/knowledge/documents e do `index` de /v1/ai/status. */
function SemanticBase({ onNavigate }: { onNavigate: (tab: AgenteTab) => void }) {
  const docs = useKnowledgeDocuments();
  const status = useAiStatus();
  const [announcement, setAnnouncement] = useState('');
  const index = status.data?.index;
  return (
    <SectionCard
      title="txtai · Base semântica"
      description="Busca semântica e contexto do Agente IA"
      icon={Database}
      className="@container"
      action={
        <Button variant="ghost" size="sm" onClick={() => onNavigate('knowledge')}>
          Abrir<span className="sr-only"> base de conhecimento</span>{' '}
          <ArrowRight aria-hidden="true" />
        </Button>
      }
    >
      <QueryState
        query={docs}
        loading={<TextSkeleton lines={4} />}
        isEmpty={(d) => d.length === 0}
        empty={
          <EmptyState
            title="Nenhum documento enviado"
            description="Envie o playbook, FAQ e serviços na aba Base de conhecimento."
          />
        }
      >
        {(data) => {
          const latest = latestVersions(data);
          const collections = collectionsByKind(latest);
          const updated = lastUpdated(data);
          return (
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 gap-3 @md:grid-cols-3">
                <MiniStat
                  icon={FileStack}
                  value={formatNumber(latest.filter((d) => d.index_status === 'INDEXED').length)}
                  label={`Documentos indexados (de ${formatNumber(latest.length)})`}
                />
                <MiniStat
                  icon={FolderOpen}
                  value={formatNumber(collections.length)}
                  label="Coleções (por tipo de documento)"
                />
                <MiniStat
                  icon={RefreshCw}
                  value={updated ? <time dateTime={updated}>{formatRelative(updated)}</time> : '—'}
                  label="Última versão enviada"
                >
                  {index && (
                    <Pill tone={indexStyle[index][0]} icon={indexStyle[index][1]}>
                      Índice: {indexStyle[index][2]}
                    </Pill>
                  )}
                </MiniStat>
              </div>
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="text-sm font-semibold">Coleções ativas</h3>
                  <UploadDialog onDone={setAnnouncement} />
                </div>
                <p aria-live="polite" role="status" className="text-sm font-medium empty:sr-only">
                  {announcement}
                </p>
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {collections.map((c) => {
                    const [tone, icon, label] = indexStatusStyle[c.status];
                    return (
                      <li
                        key={c.kind}
                        className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
                      >
                        <FolderOpen className="size-4 shrink-0" aria-hidden="true" />
                        <span className="min-w-0 flex-1 font-medium">
                          {knowledgeKindLabel[c.kind]}
                        </span>
                        <span className="tabular text-muted-foreground">
                          {formatNumber(c.count)} {c.count === 1 ? 'doc.' : 'docs.'}
                        </span>
                        <Pill tone={tone} icon={icon}>
                          {label}
                        </Pill>
                      </li>
                    );
                  })}
                </ul>
                <p className="text-xs text-muted-foreground">
                  Enviar um documento já o coloca na fila de indexação. Não há reindexação em lote
                  nesta versão.
                </p>
              </div>
              {isMock() && <FictitiousNote />}
            </div>
          );
        }}
      </QueryState>
    </SectionCard>
  );
}

function SideMetric({
  icon: Icon,
  tone,
  label,
  children,
}: {
  icon: LucideIcon;
  tone: keyof typeof tint;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5 rounded-lg p-3', tint[tone])}>
      <p className="flex items-center gap-1.5 text-sm font-medium">
        <Icon className="size-4 shrink-0" aria-hidden="true" /> {label}
      </p>
      {children}
    </div>
  );
}

/** Cenários aprovados e críticos que falharam (antigo cartão "Última regressão"). */
function RegressionMetric() {
  const scenarios = useSimulationScenarios();
  return (
    <SideMetric icon={Target} tone="highlight" label="Cenários aprovados">
      <QueryState
        query={scenarios}
        loading={<TextSkeleton lines={2} />}
        isEmpty={(d) => d.length === 0}
        empty={<p className="text-xs text-muted-foreground">Nenhum cenário cadastrado.</p>}
      >
        {(data) => {
          const passed = data.filter((s) => s.last_result === 'PASS').length;
          const failing = data.filter((s) => s.critical && s.last_result === 'FAIL');
          const [tone, icon, label] = scenarioResultStyle[failing.length ? 'FAIL' : 'PASS'];
          return (
            <div className="flex flex-col gap-1.5">
              <p className="tabular font-heading text-xl font-semibold">
                {passed} de {data.length}
              </p>
              <Pill tone={tone} icon={icon}>
                Críticos:{' '}
                {failing.length ? `${failing.length} ${label.toLowerCase()}` : 'todos passaram'}
              </Pill>
              {failing.length > 0 && (
                <ul className="list-inside list-disc text-xs">
                  {failing.map((s) => (
                    <li key={s.id}>{s.title}</li>
                  ))}
                </ul>
              )}
            </div>
          );
        }}
      </QueryState>
    </SideMetric>
  );
}

function AgentPerformance({ onNavigate }: { onNavigate: (tab: AgenteTab) => void }) {
  const trend = useEvaluationTrend();
  return (
    <SectionCard
      title="Desempenho do agente"
      description="Qualidade nas simulações (últimos 7 dias)"
      icon={BarChart3}
      className="@container"
      action={
        <Button variant="ghost" size="sm" onClick={() => onNavigate('simulations')}>
          Abrir<span className="sr-only"> simulações</span> <ArrowRight aria-hidden="true" />
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <QueryState
          query={trend}
          loading={trendLoading}
          isEmpty={(d) => d.length === 0}
          empty={<EmptyState title="Sem avaliações no período" />}
        >
          {(data) => <EvaluationTrendChart data={data} />}
        </QueryState>
        <div className="grid grid-cols-1 gap-3 @lg:grid-cols-3">
          <RegressionMetric />
          <SideMetric icon={Gauge} tone="primary" label="Taxa de resolução">
            <Unavailable reason="Sem fonte de dados no contrato da API." />
          </SideMetric>
          <SideMetric icon={MessagesSquare} tone="attention" label="Turnos médios">
            <Unavailable reason="Sem fonte de dados no contrato da API." />
          </SideMetric>
        </div>
        {isMock() && <FictitiousNote />}
      </div>
    </SectionCard>
  );
}

export function OverviewSection({ onNavigate }: { onNavigate: (tab: AgenteTab) => void }) {
  return (
    <div className="flex flex-col gap-4">
      <AiStatusCards onNavigate={onNavigate} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <SemanticBase onNavigate={onNavigate} />
        <AgentPerformance onNavigate={onNavigate} />
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <PlaybookCard />
        <ConversationLab />
      </div>
    </div>
  );
}
