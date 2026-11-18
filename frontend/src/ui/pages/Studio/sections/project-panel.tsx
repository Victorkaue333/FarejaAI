'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, ArrowUpRight, Construction, FolderPlus, Target } from 'lucide-react';
import {
  ActionIcon,
  DetailSkeleton,
  ProgressStatus,
  useDelayedFlag,
} from '@/components/app/loading';
import { SectionCard } from '@/components/app/section-card';
import { EmptyState, QueryState } from '@/components/app/states';
import { Pill } from '@/components/app/status-badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useOpportunities } from '@/features/crm/hooks/use-crm';
import { TemplatePreview } from '@/features/studio/components/template-preview';
import { useCreateStudioProject } from '@/features/studio/hooks/use-studio';
import { projectFormSchema, type ProjectFormInput } from '@/features/studio/schemas/project';
import { newId } from '@/lib/api/client';
import { describeError, isApiError } from '@/lib/api/errors';
import type { Opportunity, StudioTemplate } from '@/lib/api/provisional';
import { NicheIcon } from './shared';

function ProjectForm({
  won,
  template,
  initialOpportunityId,
}: {
  won: Opportunity[];
  template: StudioTemplate | null;
  initialOpportunityId: string | null;
}) {
  const initial = won.find((o) => o.id === initialOpportunityId);
  const create = useCreateStudioProject();
  // Mesma chave enquanto a tentativa não for respondida pelo servidor (retry seguro).
  const [idempotencyKey, setIdempotencyKey] = useState(() => newId());
  const [templateMissing, setTemplateMissing] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const preparing = useDelayedFlag(create.isPending);
  const {
    control,
    register,
    handleSubmit,
    setValue,

    formState: { errors },
  } = useForm<ProjectFormInput>({
    resolver: zodResolver(projectFormSchema),
    defaultValues: {
      opportunity_id: initial?.id ?? '',
      company_name: initial?.lead.company_name ?? '',
    },
  });
  const opportunityId = useWatch({ control, name: 'opportunity_id' });
  const selected = won.find((o) => o.id === opportunityId);

  const onSubmit = handleSubmit((values) => {
    if (!template) {
      setTemplateMissing(true);
      return;
    }
    setAnnouncement('');
    create.mutate(
      { input: { ...values, template_id: template.id }, idempotencyKey },
      {
        onSuccess: (project) => {
          setAnnouncement(
            `Projeto de ${project.company_name} criado com o template ${template.name}. Status: Briefing pendente.`,
          );
          setIdempotencyKey(newId());
        },
        onError: (error) => {
          if (isApiError(error)) setIdempotencyKey(newId());
        },
      },
    );
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {initialOpportunityId && !initial && (
        <p role="note" className="rounded-lg border border-border bg-tint-attention p-3 text-sm">
          A oportunidade do link não está como Ganho no CRM. Escolha uma oportunidade ganha abaixo.
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="project-opportunity">Oportunidade ganha</Label>
        <Controller
          control={control}
          name="opportunity_id"
          render={({ field }) => (
            <Select
              value={field.value}
              onValueChange={(value) => {
                field.onChange(value);
                const lead = won.find((o) => o.id === value)?.lead;
                if (lead) setValue('company_name', lead.company_name, { shouldValidate: true });
              }}
            >
              <SelectTrigger
                id="project-opportunity"
                className="w-full"
                aria-invalid={!!errors.opportunity_id}
                aria-describedby={errors.opportunity_id ? 'project-opportunity-error' : undefined}
              >
                <SelectValue placeholder="Escolha uma oportunidade" />
              </SelectTrigger>
              <SelectContent>
                {won.map((o) => (
                  <SelectItem key={o.id} value={o.id}>
                    {o.lead.company_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
        {errors.opportunity_id && (
          <p id="project-opportunity-error" className="text-sm font-medium text-danger">
            {errors.opportunity_id.message}
          </p>
        )}
        {selected && (
          <Link
            href={`/crm?lead=${selected.lead_id}`}
            className="inline-flex w-fit items-center gap-1 text-sm font-medium text-link underline underline-offset-4"
          >
            Abrir no CRM <ArrowUpRight className="size-4" aria-hidden="true" />
          </Link>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium">Template</p>
        {template ? (
          <div className="flex items-center gap-3 rounded-lg border border-border p-2">
            <div className="w-24 shrink-0">
              <TemplatePreview template={template} />
            </div>
            <div className="min-w-0">
              <p className="font-medium">{template.name}</p>
              <p className="inline-flex items-center gap-1 text-sm text-muted-foreground">
                <NicheIcon niche={template.niche} /> {template.niche}
              </p>
              <p className="text-xs text-muted-foreground">
                Para trocar, escolha outro na biblioteca.
              </p>
            </div>
          </div>
        ) : templateMissing ? (
          <p role="alert" className="flex items-center gap-1.5 text-sm font-medium text-danger">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            Escolha um template na biblioteca antes de criar o projeto.
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            Nenhum template escolhido. Use “Usar template” na biblioteca.
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="project-company">Nome da empresa</Label>
        <Input
          id="project-company"
          aria-invalid={!!errors.company_name}
          aria-describedby={errors.company_name ? 'project-company-error' : undefined}
          {...register('company_name')}
        />
        {errors.company_name && (
          <p id="project-company-error" className="text-sm font-medium text-danger">
            {errors.company_name.message}
          </p>
        )}
      </div>

      {template && template.pages.length > 0 && (
        <div>
          <p className="mb-2 text-sm font-medium">Páginas do site</p>
          <ul className="flex flex-wrap gap-2">
            {template.pages.map((page) => (
              <li key={page}>
                <Pill>{page}</Pill>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex items-start gap-2 rounded-lg border border-dashed border-border-strong bg-subtle p-3 text-sm">
        <Construction className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-medium">Editor e exportação chegam depois (FR-STUDIO-001, Pós-MVP)</p>
          <p className="text-muted-foreground">
            Agora o Studio só associa a oportunidade ao template e cria o projeto.
          </p>
        </div>
      </div>

      <Button type="submit" disabled={create.isPending} className="w-full sm:w-fit">
        <ActionIcon icon={FolderPlus} busy={create.isPending} />{' '}
        {create.isPending ? 'Criando…' : 'Criar projeto'}
      </Button>
      {preparing && (
        // A API não informa etapas da criação: status indeterminado, sem porcentagem.
        <ProgressStatus
          label="Preparando o projeto"
          stage="associando a oportunidade ao template"
        />
      )}
      <div aria-live="polite" role="status" className="text-sm font-medium">
        {announcement}
      </div>
      {create.isError && (
        <p role="alert" className="rounded-lg border border-border bg-tint-danger p-3 text-sm">
          {describeError(create.error)}
        </p>
      )}
    </form>
  );
}

export function ProjectPanel({
  template,
  initialOpportunityId,
  className,
}: {
  template: StudioTemplate | null;
  initialOpportunityId: string | null;
  className?: string;
}) {
  const opportunities = useOpportunities();
  return (
    <SectionCard
      title="Projeto selecionado"
      description="Associe uma oportunidade ganha a um template"
      icon={Target}
      className={className}
    >
      <QueryState
        query={opportunities}
        loading={<DetailSkeleton fields={3} />}
        isEmpty={(d) => !d.some((o) => o.lead.status === 'WON')}
        empty={
          <EmptyState
            title="Nenhuma oportunidade ganha"
            description="O Studio só cria projetos para oportunidades marcadas como Ganho no CRM."
            action={
              <Button asChild variant="outline" size="sm">
                <Link href="/crm">Ir para o CRM</Link>
              </Button>
            }
          />
        }
      >
        {(data) => (
          <ProjectForm
            won={data.filter((o) => o.lead.status === 'WON')}
            template={template}
            initialOpportunityId={initialOpportunityId}
          />
        )}
      </QueryState>
    </SectionCard>
  );
}
