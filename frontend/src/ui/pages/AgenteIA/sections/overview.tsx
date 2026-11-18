'use client';

import {
  ArrowRight,
  BookOpen,
  Bot,
  Cpu,
  FileText,
  FlaskConical,
  Layers,
  PlayCircle,
  Plug,
  RefreshCw,
  Server,
  type LucideIcon,
} from 'lucide-react';
import { ActionIcon, CardGridSkeleton, TextSkeleton } from '@/components/app/loading';
import { SectionCard } from '@/components/app/section-card';
import { EmptyState, QueryState } from '@/components/app/states';
import { Pill } from '@/components/app/status-badge';
import { Button } from '@/components/ui/button';
import {
  useAiStatus,
  useKnowledgeDocuments,
  useSimulationScenarios,
  useTestAiProvider,
} from '@/features/agente/hooks/use-agente';
import { describeError } from '@/lib/api/errors';
import { isMock } from '@/lib/env';
import { cn } from '@/lib/utils';
import {
  FictitiousNote,
  engineStyle,
  indexStatusStyle,
  indexStyle,
  ollamaStyle,
  scenarioResultStyle,
} from './shared';

export type AgenteTab = 'overview' | 'models' | 'knowledge' | 'playbook' | 'simulations';

function StatusCard({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: LucideIcon;
  children: React.ReactNode;
}) {
  const mock = isMock();
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-4 shadow-card',
        mock ? 'border-dashed border-border-strong' : 'border-border',
      )}
    >
      <div className="flex items-center gap-2">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-tint-primary">
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <h3 className="font-semibold">{title}</h3>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">{children}</div>
      {mock && <FictitiousNote>Status fictício — modo demonstração</FictitiousNote>}
    </div>
  );
}

const grid = 'grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4';

/** Somente o que GET /v1/ai/status devolve: nada de latência ou nota inventada. */
export function AiStatusCards() {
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
              <StatusCard title="AI Engine" icon={Server}>
                <Pill tone={engineTone} icon={engineIcon}>
                  {engineLabel}
                </Pill>
                <p className="text-sm text-muted-foreground">
                  Serviço interno que classifica e sugere respostas.
                </p>
              </StatusCard>
              <StatusCard title="Ollama" icon={Plug}>
                <Pill tone={ollamaTone} icon={ollamaIcon}>
                  {ollamaLabel}
                </Pill>
                <p className="text-sm text-muted-foreground">Servidor local de modelos.</p>
              </StatusCard>
              <StatusCard title="Modelo de conversa" icon={Bot}>
                <p className="truncate font-mono text-base font-semibold">
                  {data.model ?? 'Não informado'}
                </p>
                <p className="text-sm text-muted-foreground">Configurado em OLLAMA_MODEL.</p>
              </StatusCard>
              <StatusCard title="Embedding e índice" icon={Layers}>
                <p className="truncate font-mono text-base font-semibold">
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

/** Configuração do Ollama é somente leitura (DESIGN §14, FR-AI-001). */
export function OllamaConnection() {
  const test = useTestAiProvider();
  return (
    <SectionCard title="Conexão com o Ollama" description="Configuração somente leitura" icon={Cpu}>
      <p className="text-sm">
        O endereço do Ollama vem da variável de ambiente do servidor (OLLAMA_BASE_URL) e não pode
        ser editado aqui.
      </p>
      <Button
        variant="outline"
        onClick={() => test.mutate()}
        disabled={test.isPending}
        className="mt-3"
      >
        <ActionIcon icon={RefreshCw} busy={test.isPending} />
        {test.isPending ? 'Testando…' : 'Testar conexão'}
      </Button>
      <p aria-live="polite" role="status" className="mt-3 min-h-5 text-sm font-medium">
        {test.isSuccess && test.data.message}
        {test.isError && `Falha no teste: ${describeError(test.error)}`}
      </p>
    </SectionCard>
  );
}

function KnowledgeSummary({ onNavigate }: { onNavigate: (tab: AgenteTab) => void }) {
  const docs = useKnowledgeDocuments();
  return (
    <SectionCard
      title="Base de conhecimento"
      description="Documentos por situação de indexação"
      icon={BookOpen}
      action={
        <Button variant="ghost" size="sm" onClick={() => onNavigate('knowledge')}>
          Abrir<span className="sr-only"> base de conhecimento</span>{' '}
          <ArrowRight aria-hidden="true" />
        </Button>
      }
    >
      <QueryState
        query={docs}
        loading={<TextSkeleton lines={3} />}
        isEmpty={(d) => d.length === 0}
        empty={
          <EmptyState
            title="Nenhum documento enviado"
            description="Envie o playbook, FAQ e serviços na aba Base de conhecimento."
          />
        }
      >
        {(data) => (
          <div className="flex flex-col gap-3">
            <p className="text-sm">
              <span className="tabular font-heading text-2xl font-semibold">{data.length}</span>{' '}
              documentos
            </p>
            <ul className="flex flex-wrap gap-2">
              {(Object.keys(indexStatusStyle) as (keyof typeof indexStatusStyle)[]).map((key) => {
                const [tone, icon, label] = indexStatusStyle[key];
                return (
                  <li key={key}>
                    <Pill tone={tone} icon={icon}>
                      {label}: {data.filter((d) => d.index_status === key).length}
                    </Pill>
                  </li>
                );
              })}
            </ul>
            {isMock() && <FictitiousNote />}
          </div>
        )}
      </QueryState>
    </SectionCard>
  );
}

function LastSimulationSummary({ onNavigate }: { onNavigate: (tab: AgenteTab) => void }) {
  const scenarios = useSimulationScenarios();
  return (
    <SectionCard
      title="Última regressão"
      description="Resultado dos cenários de simulação"
      icon={FlaskConical}
      action={
        <Button variant="ghost" size="sm" onClick={() => onNavigate('simulations')}>
          Abrir<span className="sr-only"> simulações</span> <ArrowRight aria-hidden="true" />
        </Button>
      }
    >
      <QueryState
        query={scenarios}
        loading={<TextSkeleton lines={3} />}
        isEmpty={(d) => d.length === 0}
        empty={<EmptyState title="Nenhum cenário cadastrado" />}
      >
        {(data) => {
          const passed = data.filter((s) => s.last_result === 'PASS').length;
          const failing = data.filter((s) => s.critical && s.last_result === 'FAIL');
          const [tone, icon, label] = scenarioResultStyle[failing.length ? 'FAIL' : 'PASS'];
          return (
            <div className="flex flex-col gap-3">
              <p className="text-sm">
                <span className="tabular font-heading text-2xl font-semibold">
                  {passed} de {data.length}
                </span>{' '}
                cenários aprovados
              </p>
              <Pill tone={tone} icon={icon}>
                Críticos:{' '}
                {failing.length ? `${failing.length} ${label.toLowerCase()}` : 'todos passaram'}
              </Pill>
              {failing.length > 0 && (
                <ul className="list-inside list-disc text-sm text-muted-foreground">
                  {failing.map((s) => (
                    <li key={s.id}>{s.title}</li>
                  ))}
                </ul>
              )}
              {isMock() && <FictitiousNote />}
            </div>
          );
        }}
      </QueryState>
    </SectionCard>
  );
}

const quickLinks: { tab: AgenteTab; label: string; icon: LucideIcon }[] = [
  { tab: 'models', label: 'Ver modelos', icon: Layers },
  { tab: 'knowledge', label: 'Enviar documento', icon: BookOpen },
  { tab: 'playbook', label: 'Revisar playbook', icon: FileText },
  { tab: 'simulations', label: 'Executar simulação', icon: PlayCircle },
];

export function OverviewSection({ onNavigate }: { onNavigate: (tab: AgenteTab) => void }) {
  return (
    <div className="flex flex-col gap-4">
      <AiStatusCards />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <OllamaConnection />
        <KnowledgeSummary onNavigate={onNavigate} />
        <LastSimulationSummary onNavigate={onNavigate} />
      </div>
      <nav aria-label="Atalhos do Agente IA" className="flex flex-wrap gap-2">
        {quickLinks.map(({ tab, label, icon: Icon }) => (
          <Button key={tab} variant="outline" onClick={() => onNavigate(tab)}>
            <Icon aria-hidden="true" /> {label}
          </Button>
        ))}
      </nav>
    </div>
  );
}
