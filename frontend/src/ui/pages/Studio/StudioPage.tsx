'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { KpiCard } from '@/components/app/kpi-card';
import { CardGridSkeleton } from '@/components/app/loading';
import { PageHeader } from '@/components/app/page-header';
import { LoadingSkeleton, QueryState } from '@/components/app/states';
import { useStudioProjects, useStudioTemplates } from '@/features/studio/hooks/use-studio';
import { isMock } from '@/lib/env';
import { formatNumber } from '@/lib/format';
import { ProjectPanel } from './sections/project-panel';
import { ProjectsList } from './sections/projects-list';
import { projectStatusStyle } from './sections/shared';
import { TemplateLibrary } from './sections/template-library';

const kpiTones = {
  DRAFT: 'attention',
  IN_PROGRESS: 'info',
  DELIVERED: 'primary',
} as const;
const KPI_STATUSES = Object.keys(kpiTones) as (keyof typeof kpiTones)[];

function ProjectKpis() {
  const projects = useStudioProjects();
  const grid = 'grid grid-cols-1 gap-4 sm:grid-cols-3';
  return (
    <section aria-labelledby="studio-kpis" className="flex flex-col gap-2">
      <h2 id="studio-kpis" className="sr-only">
        Projetos por status
      </h2>
      <QueryState
        query={projects}
        loading={<CardGridSkeleton count={3} className={grid} cardClassName="h-32" />}
      >
        {(data) => (
          <div className={grid}>
            {KPI_STATUSES.map((status) => {
              const [, icon, label] = projectStatusStyle[status];
              return (
                <KpiCard
                  key={status}
                  label={label}
                  value={formatNumber(data.filter((p) => p.status === status).length)}
                  icon={icon}
                  tone={kpiTones[status]}
                  fictitious={isMock()}
                />
              );
            })}
          </div>
        )}
      </QueryState>
    </section>
  );
}

function StudioContent() {
  const params = useSearchParams();
  const templates = useStudioTemplates();
  const [templateId, setTemplateId] = useState<string | null>(null);
  const template = templates.data?.find((t) => t.id === templateId) ?? null;
  return (
    <>
      <ProjectKpis />
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-12">
        <TemplateLibrary
          selectedId={templateId}
          onSelect={(t) => setTemplateId(t.id)}
          className="xl:col-span-8"
        />
        <ProjectPanel
          template={template}
          initialOpportunityId={params?.get('opportunity') ?? null}
          className="xl:col-span-4"
        />
      </div>
      <ProjectsList />
    </>
  );
}

export function StudioPage() {
  return (
    <>
      <PageHeader
        title="Studio"
        description="Associe um template a uma oportunidade ganha e prepare o site do cliente"
      />
      <Suspense fallback={<LoadingSkeleton rows={6} />}>
        <StudioContent />
      </Suspense>
    </>
  );
}
