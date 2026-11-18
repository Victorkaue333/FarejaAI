import {
  AlertTriangle,
  CheckCircle2,
  CircleHelp,
  CircleMinus,
  Clock,
  FlaskConical,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import type { AiStatus } from '@/lib/api/contracts';
import type { KnowledgeDocument, SimulationScenario } from '@/lib/api/provisional';
import type { Tone } from '@/components/app/status-badge';

type Style = [Tone, LucideIcon, string];

export const engineStyle: Record<AiStatus['engine'], Style> = {
  up: ['success', CheckCircle2, 'No ar'],
  down: ['danger', XCircle, 'Fora do ar'],
};

export const ollamaStyle: Record<AiStatus['ollama'], Style> = {
  reachable: ['success', CheckCircle2, 'Conectado'],
  unreachable: ['danger', XCircle, 'Inacessível'],
  unknown: ['muted', CircleHelp, 'Desconhecido'],
};

export const indexStyle: Record<NonNullable<AiStatus['index']>, Style> = {
  loaded: ['success', CheckCircle2, 'Carregado'],
  empty: ['muted', CircleMinus, 'Vazio'],
  error: ['danger', AlertTriangle, 'Com erro'],
  unknown: ['muted', CircleHelp, 'Desconhecido'],
};

export const indexStatusStyle: Record<KnowledgeDocument['index_status'], Style> = {
  INDEXED: ['success', CheckCircle2, 'Indexado'],
  PENDING: ['progress', Clock, 'Na fila de indexação'],
  FAILED: ['danger', AlertTriangle, 'Erro na indexação'],
};

export const scenarioResultStyle: Record<'PASS' | 'FAIL' | 'NONE', Style> = {
  PASS: ['success', CheckCircle2, 'Passou'],
  FAIL: ['danger', XCircle, 'Falhou'],
  NONE: ['muted', CircleMinus, 'Não executado'],
};

export const resultKey = (s: SimulationScenario) => s.last_result ?? 'NONE';

export const knowledgeKindLabel: Record<KnowledgeDocument['kind'], string> = {
  PLAYBOOK: 'Playbook',
  FAQ: 'Perguntas frequentes',
  SERVICE: 'Serviços',
  POLICY: 'Política',
};

export const pct = (value: number) => `${Math.round(value * 100)}%`;

/** Rótulo obrigatório em qualquer bloco cujo conteúdo vem do mock. */
export function FictitiousNote({
  children = 'Fictício — modo demonstração',
}: {
  children?: string;
}) {
  return (
    <p className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
      <FlaskConical className="size-3.5" aria-hidden="true" />
      {children}
    </p>
  );
}
