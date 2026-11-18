'use client';

import Link from 'next/link';
import { ArrowUpRight, FolderKanban } from 'lucide-react';
import { InitialsAvatar } from '@/components/app/initials-avatar';
import { SectionCard } from '@/components/app/section-card';
import { ListSkeleton } from '@/components/app/loading';
import { EmptyState, QueryState } from '@/components/app/states';
import { Pill } from '@/components/app/status-badge';
import { useOpportunities } from '@/features/crm/hooks/use-crm';
import { useStudioProjects, useStudioTemplates } from '@/features/studio/hooks/use-studio';
import { isMock } from '@/lib/env';
import { formatRelative } from '@/lib/format';
import { projectStatusStyle } from './shared';

export function ProjectsList() {
  const projects = useStudioProjects();
  const templates = useStudioTemplates();
  const opportunities = useOpportunities();
  return (
    <SectionCard
      title="Projetos"
      description="Sites em preparação por cliente"
      icon={FolderKanban}
      bodyClassName="px-2 pb-2 pt-3"
    >
      <QueryState
        query={projects}
        loading={<ListSkeleton rows={3} />}
        isEmpty={(d) => d.length === 0}
        empty={
          <EmptyState
            title="Nenhum projeto ainda"
            description="Escolha um template e uma oportunidade ganha para criar o primeiro."
          />
        }
      >
        {(data) => (
          <>
            <ul className="divide-y divide-border">
              {data.map((p) => {
                const [tone, icon, label] = projectStatusStyle[p.status];
                const template = templates.data?.find((t) => t.id === p.template_id);
                const leadId = opportunities.data?.find((o) => o.id === p.opportunity_id)?.lead_id;
                return (
                  <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3">
                    <InitialsAvatar name={p.company_name} />
                    <div className="min-w-0 flex-1 basis-40">
                      <p className="truncate font-medium">{p.company_name}</p>
                      <p className="truncate text-sm text-muted-foreground">
                        {template?.name ?? 'Template'} · criado{' '}
                        <time dateTime={p.created_at}>{formatRelative(p.created_at)}</time>
                      </p>
                    </div>
                    <Pill tone={tone} icon={icon}>
                      {label}
                    </Pill>
                    {leadId && (
                      <Link
                        href={`/crm?lead=${leadId}`}
                        className="inline-flex items-center gap-1 text-sm font-medium text-link underline underline-offset-4"
                      >
                        Abrir no CRM <ArrowUpRight className="size-4" aria-hidden="true" />
                        <span className="sr-only">({p.company_name})</span>
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
            {isMock() && (
              <p className="px-3 pt-2 text-xs text-muted-foreground">
                Projetos fictícios — modo demonstração.
              </p>
            )}
          </>
        )}
      </QueryState>
    </SectionCard>
  );
}
