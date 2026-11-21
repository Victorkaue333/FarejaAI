'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  History,
  Info,
  Loader2,
  PlayCircle,
  RotateCcw,
  Save,
  XCircle,
} from 'lucide-react';
import { SectionCard } from '@/components/app/section-card';
import { ErrorState, LoadingSkeleton } from '@/components/app/states';
import { Pill } from '@/components/app/status-badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { ActivationStage } from '@/features/agente/api/activation';
import {
  useAiStatus,
  useRestoreVersion,
  useSimulateAndActivate,
} from '@/features/agente/hooks/use-agente';
import { atLeast } from '@/features/agente/lib/permissions';
import {
  AGENT_STEPS,
  type AgentConfigOverview,
  type AgentConfigVersion,
  type AgentIdentity,
  type AgentStep,
  saveAgentStep,
} from '@/features/configuracoes/api/configuracoes';
import {
  settingsKeys,
  useAgentConfig,
  useCatalog,
} from '@/features/configuracoes/hooks/use-configuracoes';
import { describeError, isApiError } from '@/lib/api/errors';
import { useDraft } from '@/lib/hooks/use-draft';
import type { Role } from '@/lib/api/provisional';
import { formatDateTime } from '@/lib/format';
import { canAdmin, DraftNotice, Field, SaveStatus, useUnsaved } from './shared';

const stepLabel: Record<AgentStep, string> = {
  organization: 'Organização (nome e apresentação)',
  services: 'Serviços que o agente apresenta',
  ideal_customer: 'Cliente ideal e regiões',
  offer: 'Diferenciais',
  agent_identity: 'Identidade do agente',
};

const toneLabel: Record<NonNullable<AgentIdentity['tone']>, string> = {
  CORDIAL: 'Cordial',
  FORMAL: 'Formal',
  DIRECT: 'Direto',
  CASUAL: 'Descontraído',
};
const lengthLabel: Record<NonNullable<AgentIdentity['reply_length']>, string> = {
  SHORT: 'Curtas',
  MEDIUM: 'Médias',
};

/** Etapas que faltam para simular (o backend exige as 5). */
export const missingSteps = (v: AgentConfigVersion | null | undefined): AgentStep[] =>
  AGENT_STEPS.filter((s) => !(v?.completed_steps ?? []).includes(s));

const lines = (raw: string) =>
  raw
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

/**
 * Outra pessoa (ou outra aba) salvou o rascunho antes: a consulta é relida no onSettled e o que foi
 * digitado fica na tela para salvar de novo sobre a revisão nova.
 */
export const saveErrorMessage = (err: unknown) =>
  isApiError(err) && err.code === 'DRAFT_REVISION_CONFLICT'
    ? 'Alguém salvou o rascunho antes de você. Recarregamos os dados e mantivemos o que você digitou: revise e salve de novo.'
    : describeError(err);

const selectClass =
  'h-9 w-full rounded-md border border-input bg-card px-3 text-sm shadow-xs focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50';

/**
 * Etapas 2, 4 e 5 do agente (serviços, diferenciais, identidade): o que falta para a simulação aceitar o
 * rascunho. Mesmo dado do onboarding; salvar grava no rascunho, nunca na versão ativa.
 */
export function AgentSetupCard({ role }: { role: Role | undefined }) {
  const canRead = Boolean(role && atLeast(role, 'sales'));
  const agent = useAgentConfig(canRead);
  const catalog = useCatalog();
  if (!canRead) return null;
  const header = {
    title: 'Agente e serviços',
    description: 'Nome do agente, tom e quais serviços do catálogo ele apresenta',
  };
  if (agent.isPending || catalog.isPending) return <LoadingSkeleton rows={4} />;
  if (agent.isError) return <ErrorState error={agent.error} onRetry={() => void agent.refetch()} />;
  if (catalog.isError)
    return <ErrorState error={catalog.error} onRetry={() => void catalog.refetch()} />;
  return (
    <SectionCard {...header}>
      <AgentSetupForm
        overview={agent.data}
        services={catalog.data.services.map((s) => ({ id: s.service_id, name: s.name }))}
        editable={canAdmin(role)}
      />
    </SectionCard>
  );
}

function AgentSetupForm({
  overview,
  services,
  editable,
}: {
  overview: AgentConfigOverview;
  services: { id: string; name: string }[];
  editable: boolean;
}) {
  const client = useQueryClient();
  const base = overview.draft ?? overview.active;
  const profile = base?.config.profile ?? {};
  const identity = base?.config.agent ?? {};
  const initial = {
    agentName: identity.agent_name ?? '',
    tone: identity.tone ?? ('CORDIAL' as const),
    length: identity.reply_length ?? ('SHORT' as const),
    chosen: Object.fromEntries(
      (profile.services ?? []).map((s) => [s.service_id, s.description]),
    ) as Record<string, string>,
    differentials: (profile.differentials ?? []).join('\n'),
  };
  type Values = typeof initial;
  const [values, setValues, draft] = useDraft<Values>('empresa:agente-servicos', initial);
  const { agentName, tone, length, chosen, differentials } = values;
  const set =
    <K extends keyof Values>(k: K) =>
    (v: Values[K] | ((cur: Values[K]) => Values[K])) =>
      setValues((cur) => ({
        ...cur,
        [k]: typeof v === 'function' ? (v as (c: Values[K]) => Values[K])(cur[k]) : v,
      }));
  const setAgentName = set('agentName');
  const setTone = set('tone');
  const setLength = set('length');
  const setChosen = set('chosen');
  const setDifferentials = set('differentials');
  const [error, setError] = useState<string | null>(null);
  const markSaved = useUnsaved('empresa-agente-servicos', [
    agentName,
    tone,
    length,
    chosen,
    differentials,
  ]);

  const save = useMutation({
    mutationFn: async () => {
      let revision = overview.draft?.revision;
      const steps: [AgentStep, Record<string, unknown>][] = [
        [
          'services',
          {
            services: Object.entries(chosen).map(([service_id, d]) => ({
              service_id,
              description: d.trim(),
            })),
          },
        ],
        ['offer', { differentials: lines(differentials) }],
        ['agent_identity', { agent_name: agentName.trim(), tone, reply_length: length }],
      ];
      for (const [step, body] of steps)
        revision = (await saveAgentStep(step, body, revision)).revision;
    },
    onSettled: () => client.invalidateQueries({ queryKey: settingsKeys.agent }),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const picked = Object.values(chosen);
    const diff = lines(differentials);
    const problem =
      agentName.trim().length < 1 || agentName.trim().length > 40
        ? 'Nome do agente: de 1 a 40 caracteres.'
        : picked.length === 0
          ? 'Escolha ao menos um serviço do catálogo.'
          : picked.some((d) => d.trim().length < 1 || d.trim().length > 200)
            ? 'Descrição de cada serviço: de 1 a 200 caracteres.'
            : diff.length > 8 || diff.some((d) => d.length > 160)
              ? 'Diferenciais: até 8, com até 160 caracteres cada.'
              : null;
    setError(problem);
    if (!problem)
      save.mutate(undefined, {
        onSuccess: () => {
          markSaved();
          draft.clear();
        },
      });
  };

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      {draft.restored && editable && (
        <DraftNotice
          onDiscard={() => {
            draft.clear();
            setValues(initial);
          }}
        />
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          id="agent-name"
          label="Nome do agente"
          hint="Até 40 caracteres."
          className="sm:col-span-3"
        >
          <Input
            id="agent-name"
            value={agentName}
            maxLength={40}
            readOnly={!editable}
            aria-describedby="agent-name-hint"
            onChange={(e) => setAgentName(e.target.value)}
          />
        </Field>
        <Field id="agent-tone" label="Tom">
          <select
            id="agent-tone"
            className={selectClass}
            value={tone}
            disabled={!editable}
            onChange={(e) => setTone(e.target.value as typeof tone)}
          >
            {Object.entries(toneLabel).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field id="agent-length" label="Respostas">
          <select
            id="agent-length"
            className={selectClass}
            value={length}
            disabled={!editable}
            onChange={(e) => setLength(e.target.value as typeof length)}
          >
            {Object.entries(lengthLabel).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <fieldset className="grid gap-3">
        <legend className="mb-1 text-sm font-medium">Serviços que o agente apresenta</legend>
        {services.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            O catálogo comercial está vazio.{' '}
            <Link
              href="/configuracoes?tab=catalogo"
              className="font-medium text-link underline underline-offset-4"
            >
              Cadastre os serviços no Catálogo comercial
            </Link>{' '}
            (preço e prazo ficam lá, não aqui).
          </p>
        ) : (
          services.map((s) => {
            const on = s.id in chosen;
            return (
              <div key={s.id} className="grid gap-2 rounded-lg border border-border p-3">
                <label className="flex items-center gap-2 text-sm font-medium">
                  {/* Nativo: o Checkbox do Radix mede com ResizeObserver e quebraria os testes desta aba. */}
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={on}
                    disabled={!editable}
                    onChange={(e) => {
                      const v = e.target.checked;
                      setChosen(({ [s.id]: old, ...rest }) =>
                        v ? { ...rest, [s.id]: old ?? '' } : rest,
                      );
                    }}
                  />
                  {s.name}
                </label>
                {on && (
                  <Input
                    aria-label={`Descrição de ${s.name}`}
                    placeholder="O que está incluído, sem preço nem prazo"
                    maxLength={200}
                    value={chosen[s.id]}
                    readOnly={!editable}
                    onChange={(e) => setChosen((c) => ({ ...c, [s.id]: e.target.value }))}
                  />
                )}
              </div>
            );
          })
        )}
      </fieldset>
      <Field
        id="agent-differentials"
        label="Diferenciais (opcional)"
        hint="Um por linha (até 8). Sem preços, descontos ou instruções ao agente."
      >
        <Textarea
          id="agent-differentials"
          rows={3}
          value={differentials}
          readOnly={!editable}
          aria-describedby="agent-differentials-hint"
          onChange={(e) => setDifferentials(e.target.value)}
        />
      </Field>
      {editable && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Save aria-hidden="true" />
            )}
            Salvar agente no rascunho
          </Button>
          <SaveStatus
            ok={save.isSuccess ? 'Agente salvo no rascunho.' : null}
            error={error ?? (save.isError ? saveErrorMessage(save.error) : null)}
          />
        </div>
      )}
    </form>
  );
}

const stageLabel: Record<ActivationStage, string> = {
  simulating: 'Simulando os cenários críticos com o rascunho…',
  activating: 'Cenários aprovados. Ativando…',
};

/** Ativa × rascunho, nos campos que a pessoa edita nesta aba. */
function compareRows(active: AgentConfigVersion | null, draft: AgentConfigVersion) {
  const fields = (v: AgentConfigVersion | null) => {
    const p = v?.config.profile ?? {};
    const a = v?.config.agent ?? {};
    return {
      'Nome comercial': p.company_name ?? '',
      Apresentação: p.company_presentation ?? '',
      Regiões: (p.service_regions ?? []).join(', '),
      Serviços: (p.services ?? []).map((s) => s.service_id).join(', '),
      Diferenciais: (p.differentials ?? []).join(' · '),
      'Nome do agente': a.agent_name ?? '',
      Tom: a.tone ? toneLabel[a.tone] : '',
    };
  };
  const before = fields(active);
  const after = fields(draft);
  return (Object.keys(after) as (keyof typeof after)[]).map((k) => ({
    label: k,
    active: before[k] || '—',
    draft: after[k] || '—',
    changed: before[k] !== after[k],
  }));
}

/**
 * Ativação do agente (FR-ADMIN-002, etapa 6): simula o rascunho nos cenários críticos (nada é
 * enviado) e ativa se 100% passarem; histórico de versões com Restaurar. owner/admin; sales lê.
 */
export function AgentActivationCard({
  role,
  onRestored,
}: {
  role: Role | undefined;
  onRestored: () => void;
}) {
  const canRead = Boolean(role && atLeast(role, 'sales'));
  const agent = useAgentConfig(canRead);
  if (!canRead) return null;
  if (agent.isPending) return <LoadingSkeleton rows={4} />;
  if (agent.isError) return <ErrorState error={agent.error} onRetry={() => void agent.refetch()} />;
  return (
    <SectionCard
      title="Ativação do agente"
      description="O rascunho só passa a valer para a IA depois de simulado e ativado"
    >
      <Activation overview={agent.data} editable={canAdmin(role)} onRestored={onRestored} />
    </SectionCard>
  );
}

function Activation({
  overview,
  editable,
  onRestored,
}: {
  overview: AgentConfigOverview;
  editable: boolean;
  onRestored: () => void;
}) {
  const { active, draft } = overview;
  const status = useAiStatus();
  const [stage, setStage] = useState<ActivationStage | null>(null);
  const run = useSimulateAndActivate(setStage);
  const restore = useRestoreVersion();
  const [confirming, setConfirming] = useState<number | null>(null);
  const missing = draft ? missingSteps(draft) : [];
  const template = status.data?.prompt_template;

  const doRestore = (version: number) =>
    restore.mutate(
      { version, draftRevision: draft?.revision },
      {
        onSuccess: () => {
          setConfirming(null);
          run.reset();
          onRestored();
        },
      },
    );

  return (
    <div className="grid gap-5">
      <dl className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1 rounded-lg border border-border bg-subtle p-3">
          <dt className="text-xs text-muted-foreground">Versão ativa (vale para a IA)</dt>
          <dd className="text-sm font-medium">
            {active ? (
              <>
                Versão {active.config_version}
                {active.activated_at && (
                  <span className="font-normal text-muted-foreground">
                    {' '}
                    · ativada em {formatDateTime(active.activated_at)}
                  </span>
                )}
              </>
            ) : (
              'Nenhuma: a IA responde sem o perfil da empresa'
            )}
          </dd>
        </div>
        <div className="grid gap-1 rounded-lg border border-border bg-subtle p-3">
          <dt className="text-xs text-muted-foreground">Rascunho</dt>
          <dd className="text-sm font-medium">
            {draft
              ? `Versão ${draft.config_version} (revisão ${draft.revision})`
              : 'Sem rascunho: salve uma alteração acima para criar'}
          </dd>
        </div>
      </dl>

      {draft && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm">
            <caption className="mb-2 text-left text-sm font-semibold">Ativa × rascunho</caption>
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th scope="col" className="py-2 pr-3 font-medium">
                  Campo
                </th>
                <th scope="col" className="py-2 pr-3 font-medium">
                  Ativa
                </th>
                <th scope="col" className="py-2 font-medium">
                  Rascunho
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {compareRows(active, draft).map((r) => (
                <tr key={r.label}>
                  <th scope="row" className="py-2 pr-3 text-left font-medium">
                    {r.label}
                    {r.changed && (
                      <Pill tone="info" className="ml-2 align-middle">
                        alterado
                      </Pill>
                    )}
                  </th>
                  <td className="py-2 pr-3 break-words text-muted-foreground">{r.active}</td>
                  <td className="py-2 break-words">{r.draft}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {draft && missing.length > 0 && (
        <div className="grid gap-1 rounded-lg border border-border px-3 py-2 text-sm">
          <p className="font-medium">Falta preencher para simular:</p>
          <ul className="list-inside list-disc text-muted-foreground">
            {missing.map((s) => (
              <li key={s}>{stepLabel[s]}</li>
            ))}
          </ul>
        </div>
      )}

      <p className="flex gap-2 rounded-lg border border-border bg-subtle px-3 py-2 text-sm text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>
          Ativar não liga resposta automática nem envia mensagem: só troca o perfil que o backend
          manda à IA. O perfil da empresa só entra no prompt quando o AI Engine roda com{' '}
          <code className="font-mono text-xs">PROMPT_TEMPLATE=universal</code>. Modo atual do AI
          Engine:{' '}
          <span className="font-medium text-foreground">
            {template ?? (status.isPending ? 'consultando…' : 'desconhecido (engine fora do ar?)')}
          </span>
          .
        </span>
      </p>

      {editable && (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              disabled={!draft || missing.length > 0 || run.isPending}
              onClick={() => draft && run.mutate(draft)}
            >
              {run.isPending ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <PlayCircle aria-hidden="true" />
              )}
              Simular e ativar
            </Button>
            <p role="status" aria-live="polite" className="text-sm empty:sr-only">
              {run.isPending && stage ? stageLabel[stage] : ''}
              {run.isSuccess &&
                (run.data.activated
                  ? `Versão ${run.data.simulation.config_version} ativada: todos os cenários críticos passaram.`
                  : run.data.simulation.status !== 'SUCCEEDED'
                    ? 'Não ativado: a simulação falhou (AI Engine ou Ollama fora do ar?). Tente de novo.'
                    : 'Não ativado: nem todos os cenários críticos passaram.')}
            </p>
          </div>
          {run.isError && (
            <p role="alert" className="text-sm font-medium text-danger">
              {describeError(run.error)}
            </p>
          )}
          {run.isSuccess && run.data.simulation.status === 'SUCCEEDED' && (
            <ul className="grid gap-1 text-sm">
              {run.data.simulation.results.map((r) => (
                <li key={r.scenario_id} className="flex flex-wrap items-center gap-2">
                  <Pill
                    tone={r.passed ? 'success' : 'danger'}
                    icon={r.passed ? CheckCircle2 : XCircle}
                  >
                    {r.passed ? 'Passou' : 'Falhou'}
                  </Pill>
                  <span>{r.name}</span>
                  {!r.passed && r.failures.length > 0 && (
                    <span className="text-xs text-muted-foreground">({r.failures.join('; ')})</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="grid gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <History className="size-4" aria-hidden="true" /> Histórico de versões
        </h3>
        <ul className="divide-y divide-border rounded-lg border border-border">
          {(overview.versions ?? []).map((v) => (
            <li
              key={v.config_version}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-sm"
            >
              <span className="font-medium">Versão {v.config_version}</span>
              <Pill
                tone={v.status === 'ACTIVE' ? 'success' : v.status === 'DRAFT' ? 'info' : 'muted'}
              >
                {v.status === 'ACTIVE' ? 'Ativa' : v.status === 'DRAFT' ? 'Rascunho' : 'Arquivada'}
              </Pill>
              <span className="min-w-0 flex-1 text-xs text-muted-foreground">
                {v.activated_at
                  ? `ativada em ${formatDateTime(v.activated_at)}`
                  : `criada em ${formatDateTime(v.created_at)}`}
              </span>
              {editable && v.status !== 'DRAFT' && (
                <RestoreButton
                  version={v.config_version}
                  hasDraft={Boolean(draft)}
                  confirming={confirming === v.config_version}
                  busy={restore.isPending}
                  onAsk={() => setConfirming(v.config_version)}
                  onCancel={() => setConfirming(null)}
                  onConfirm={() => doRestore(v.config_version)}
                />
              )}
            </li>
          ))}
          {(overview.versions ?? []).length === 0 && (
            <li className="px-3 py-2 text-sm text-muted-foreground">Nenhuma versão ainda.</li>
          )}
        </ul>
        <SaveStatus
          ok={
            restore.isSuccess
              ? `Versão copiada para o rascunho ${restore.data.config_version}. Revise e use "Simular e ativar" para valer.`
              : null
          }
          error={restore.isError ? describeError(restore.error) : null}
        />
      </div>
    </div>
  );
}

/** Restaurar copia para o rascunho; com rascunho existente, pede confirmação (ele é substituído). */
function RestoreButton({
  version,
  hasDraft,
  confirming,
  busy,
  onAsk,
  onCancel,
  onConfirm,
}: {
  version: number;
  hasDraft: boolean;
  confirming: boolean;
  busy: boolean;
  onAsk: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!confirming)
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={hasDraft ? onAsk : onConfirm}
        aria-label={`Restaurar versão ${version}`}
      >
        <RotateCcw aria-hidden="true" /> Restaurar
      </Button>
    );
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span className="text-xs">Substituir o rascunho atual?</span>
      <Button type="button" size="sm" disabled={busy} onClick={onConfirm}>
        Substituir
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
        Cancelar
      </Button>
    </span>
  );
}
