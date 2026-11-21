'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Bot, Info, Loader2, Save } from 'lucide-react';
import { SectionCard } from '@/components/app/section-card';
import { ErrorState, LoadingSkeleton } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { atLeast } from '@/features/agente/lib/permissions';
import { useSession } from '@/features/auth/hooks/use-session';
import {
  type AgentConfigOverview,
  saveAgentStep,
  updateWebsite,
} from '@/features/configuracoes/api/configuracoes';
import {
  settingsKeys,
  useAgentConfig,
  useOrganization,
} from '@/features/configuracoes/hooks/use-configuracoes';
import { WebsiteSchema } from '@/features/configuracoes/lib/settings-lib';
import { describeError } from '@/lib/api/errors';
import { clearDrafts, useDraft } from '@/lib/hooks/use-draft';
import {
  canAdmin,
  DraftNotice,
  describedBy,
  Field,
  ReadOnlyNote,
  SaveStatus,
  SettingsLayout,
  useRole,
  useUnsaved,
  WhereItem,
  WherePanel,
} from './shared';
import { AgentActivationCard, AgentSetupCard, saveErrorMessage } from './agente-ativacao';

export function EmpresaSection() {
  const role = useRole();
  // Restaurar troca o conteúdo do rascunho: remonta os formulários para lerem o novo conteúdo.
  const [epoch, setEpoch] = useState(0);
  return (
    <SettingsLayout
      aside={
        <WherePanel>
          <WhereItem title="Nome comercial, apresentação e regiões">
            <p className="text-sm text-muted-foreground">
              Contexto do agente de IA: como ele apresenta a empresa nas conversas e nos rascunhos
              de campanha. Passam a valer quando o rascunho do agente é ativado
            </p>
          </WhereItem>
          <WhereItem title="Agente, serviços e ativação">
            <p className="text-sm text-muted-foreground">
              Nome, tom e serviços que o agente apresenta. Ativar simula antes os cenários críticos
              (opt-out, pedido de humano, intenção de compra) e não envia nada a ninguém
            </p>
          </WhereItem>
          <WhereItem title="Site">
            <p className="text-sm text-muted-foreground">
              Sai no cabeçalho das propostas e contratos quando o site da aba Marca e documentos
              estiver vazio. O agente de IA não usa este campo
            </p>
          </WhereItem>
        </WherePanel>
      }
    >
      <ReadOnlyNote role={role} />
      <WebsiteCard editable={canAdmin(role)} />
      <AgentProfileCard key={`perfil-${epoch}`} role={role} />
      <AgentSetupCard key={`agente-${epoch}`} role={role} />
      <AgentActivationCard
        role={role}
        onRestored={() => {
          // O rascunho mudou de conteúdo: o que estava digitado e não salvo deixa de valer.
          clearDrafts('empresa:');
          setEpoch((n) => n + 1);
        }}
      />
    </SettingsLayout>
  );
}

/** Site: core.organizations.website (FR-ADMIN-003). */
function WebsiteCard({ editable }: { editable: boolean }) {
  const org = useOrganization();
  if (org.isPending) return <LoadingSkeleton rows={2} />;
  if (org.isError) return <ErrorState error={org.error} onRetry={() => void org.refetch()} />;
  return <WebsiteForm initial={org.data.website ?? ''} editable={editable} />;
}

function WebsiteForm({ initial, editable }: { initial: string; editable: boolean }) {
  const client = useQueryClient();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const markSaved = useUnsaved('empresa-site', value);
  const save = useMutation({
    mutationFn: updateWebsite,
    onSuccess: (org) => client.setQueryData(settingsKeys.org, org),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = WebsiteSchema.safeParse(value);
    setError(parsed.success ? null : parsed.error.issues[0]!.message);
    if (parsed.success)
      save.mutate(parsed.data === '' ? null : parsed.data, { onSuccess: markSaved });
  };
  return (
    <SectionCard title="Site da empresa" description="Endereço público da sua empresa">
      <form onSubmit={submit} noValidate className="grid gap-4">
        <Field
          id="org-website"
          label="Site"
          hint="Endereço completo, com https://. Deixe vazio se não tiver."
          error={error}
        >
          <Input
            id="org-website"
            type="url"
            inputMode="url"
            placeholder="https://suaempresa.com.br"
            value={value}
            readOnly={!editable}
            aria-invalid={Boolean(error)}
            aria-describedby={describedBy('org-website', true, error)}
            onChange={(e) => {
              setValue(e.target.value);
              save.reset();
            }}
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
              Salvar site
            </Button>
            <SaveStatus
              ok={save.isSuccess ? 'Site salvo.' : null}
              error={save.isError ? describeError(save.error) : null}
            />
          </div>
        )}
      </form>
    </SectionCard>
  );
}

/**
 * Nome comercial, apresentação e regiões: o MESMO dado do onboarding do agente (agent-config, etapas
 * organization e ideal_customer). Não existe segundo cadastro de organização.
 */
function AgentProfileCard({ role }: { role: ReturnType<typeof useRole> }) {
  const session = useSession();
  const canRead = Boolean(role && atLeast(role, 'sales'));
  const agent = useAgentConfig(canRead);
  const header = {
    title: 'Sobre a empresa',
    description: 'O que o agente de IA conta sobre vocês nas conversas',
  };
  if (!role || (canRead && agent.isPending)) return <LoadingSkeleton rows={4} />;
  if (!canRead)
    return (
      <SectionCard {...header}>
        <p className="text-sm">
          Organização: <span className="font-medium">{session.data?.organization.name}</span>
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          A apresentação usada pelo agente fica visível para vendas, administradores e proprietário.
        </p>
      </SectionCard>
    );
  if (agent.isError || !agent.data)
    return <ErrorState error={agent.error} onRetry={() => void agent.refetch()} />;
  return (
    <SectionCard {...header}>
      <AgentProfileForm overview={agent.data} editable={canAdmin(role)} />
    </SectionCard>
  );
}

const MAX_REGIONS = 10;
const splitRegions = (raw: string) =>
  raw
    .split(/[\n;,]/)
    .map((r) => r.trim())
    .filter(Boolean);

function AgentProfileForm({
  overview,
  editable,
}: {
  overview: AgentConfigOverview;
  editable: boolean;
}) {
  const client = useQueryClient();
  const base = overview.draft ?? overview.active;
  const profile = base?.config.profile ?? {};
  const initial = {
    name: profile.company_name ?? '',
    about: profile.company_presentation ?? '',
    regions: (profile.service_regions ?? []).join('\n'),
  };
  // Sem a revisão na chave: num conflito de revisão o que foi digitado continua na tela.
  const [values, setValues, draft] = useDraft('empresa:agente-perfil', initial);
  const { name, about, regions } = values;
  const setName = (name: string) => setValues((v) => ({ ...v, name }));
  const setAbout = (about: string) => setValues((v) => ({ ...v, about }));
  const setRegions = (regions: string) => setValues((v) => ({ ...v, regions }));
  const [error, setError] = useState<string | null>(null);
  const markSaved = useUnsaved('empresa-agente', [name, about, regions]);

  const save = useMutation({
    mutationFn: async () => {
      let revision = overview.draft?.revision;
      const r1 = await saveAgentStep(
        'organization',
        { company_name: name.trim(), company_presentation: about.trim() },
        revision,
      );
      revision = r1.revision;
      const list = splitRegions(regions);
      if (list.join('\n') !== (profile.service_regions ?? []).join('\n')) {
        // ideal_customer grava as duas chaves: reenviar o público-alvo atual para não apagá-lo.
        await saveAgentStep(
          'ideal_customer',
          { target_audience: profile.target_audience ?? null, service_regions: list },
          revision,
        );
      }
    },
    onSettled: () => client.invalidateQueries({ queryKey: settingsKeys.agent }),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const list = splitRegions(regions);
    const problem =
      name.trim().length < 1 || name.trim().length > 80
        ? 'Nome comercial: de 1 a 80 caracteres.'
        : about.trim().length < 1 || about.trim().length > 500
          ? 'Apresentação: de 1 a 500 caracteres.'
          : list.length > MAX_REGIONS
            ? `No máximo ${MAX_REGIONS} regiões.`
            : list.some((r) => r.length > 60)
              ? 'Cada região: até 60 caracteres.'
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

  const status = overview.draft
    ? `Rascunho da versão ${overview.draft.config_version} (ainda não vale para a IA)`
    : overview.active
      ? `Versão ativa ${overview.active.config_version}`
      : 'Ainda não configurado';

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        Estado: <span className="font-medium text-foreground">{status}</span>
      </p>
      {draft.restored && editable && (
        <DraftNotice
          onDiscard={() => {
            draft.clear();
            setValues(initial);
          }}
        />
      )}
      <Field
        id="agent-company"
        label="Nome comercial"
        hint="Como a empresa se apresenta. Até 80 caracteres."
      >
        <Input
          id="agent-company"
          value={name}
          maxLength={80}
          readOnly={!editable}
          aria-describedby="agent-company-hint"
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field
        id="agent-about"
        label="Sobre a empresa"
        hint="O que vocês fazem e para quem. Sem preços, descontos ou instruções ao agente (vão no catálogo). Até 500 caracteres."
      >
        <Textarea
          id="agent-about"
          value={about}
          maxLength={500}
          rows={4}
          readOnly={!editable}
          aria-describedby="agent-about-hint"
          onChange={(e) => setAbout(e.target.value)}
        />
      </Field>
      <Field
        id="agent-regions"
        label="Região de atuação"
        hint="Uma por linha (até 10, com até 60 caracteres cada)."
      >
        <Textarea
          id="agent-regions"
          value={regions}
          rows={3}
          readOnly={!editable}
          aria-describedby="agent-regions-hint"
          onChange={(e) => setRegions(e.target.value)}
        />
      </Field>
      <p className="flex gap-2 rounded-lg border border-border bg-subtle px-3 py-2 text-sm text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>
          Estes campos são os mesmos da etapa &quot;Organização&quot; do agente. Salvar grava um
          rascunho, que só passa a valer para a IA depois de &quot;Simular e ativar&quot;, logo
          abaixo. Até lá, a versão ativa continua valendo.{' '}
          <Link
            href="/agente"
            className="inline-flex items-center gap-1 font-medium text-link underline underline-offset-4"
          >
            <Bot className="size-3.5" aria-hidden="true" /> Abrir Agente IA
          </Link>
        </span>
      </p>
      {editable && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Save aria-hidden="true" />
            )}
            Salvar no rascunho do agente
          </Button>
          <SaveStatus
            ok={save.isSuccess ? 'Salvo no rascunho do agente.' : null}
            error={error ?? (save.isError ? saveErrorMessage(save.error) : null)}
          />
        </div>
      )}
    </form>
  );
}
