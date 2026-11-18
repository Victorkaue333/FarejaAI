'use client';

import { useState } from 'react';
import { Check, Eye, LayoutTemplate } from 'lucide-react';
import { motion } from 'motion/react';
import { AnimatedIcon } from '@/components/app/animated-icon';
import { CardGridSkeleton } from '@/components/app/loading';
import { SectionCard } from '@/components/app/section-card';
import { EmptyState, QueryState } from '@/components/app/states';
import { Pill } from '@/components/app/status-badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { TemplatePreview } from '@/features/studio/components/template-preview';
import { useStudioTemplates } from '@/features/studio/hooks/use-studio';
import type { StudioTemplate } from '@/lib/api/provisional';
import { isMock } from '@/lib/env';
import { fadeIn } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { licenseStyle, NicheIcon } from './shared';

function TemplateMeta({ template }: { template: StudioTemplate }) {
  const [tone, icon, label] = licenseStyle[template.license];
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      <span className="inline-flex items-center gap-1">
        <NicheIcon niche={template.niche} /> {template.niche}
      </span>
      <Pill tone={tone} icon={icon}>
        {label}
      </Pill>
    </div>
  );
}

function PreviewDialog({ template, onUse }: { template: StudioTemplate; onUse: () => void }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Eye aria-hidden="true" /> Visualizar<span className="sr-only"> {template.name}</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{template.name}</DialogTitle>
          <DialogDescription>{template.description}</DialogDescription>
        </DialogHeader>
        <TemplateMeta template={template} />
        <TemplatePreview template={template} large />
        <p className="text-xs text-muted-foreground">
          Prévia ilustrativa da estrutura; não é o site final.
        </p>
        <div>
          <h3 className="mb-2 text-sm font-semibold">Páginas incluídas</h3>
          <ul className="flex flex-wrap gap-2">
            {template.pages.map((page) => (
              <li key={page}>
                <Pill>{page}</Pill>
              </li>
            ))}
          </ul>
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button onClick={onUse}>
              <Check aria-hidden="true" /> Usar template
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function TemplateLibrary({
  selectedId,
  onSelect,
  className,
}: {
  selectedId: string | null;
  onSelect: (template: StudioTemplate) => void;
  className?: string;
}) {
  const templates = useStudioTemplates();
  const [niche, setNiche] = useState<string | null>(null);
  return (
    <SectionCard
      title="Biblioteca de templates"
      description="Templates próprios ou licenciados, organizados por nicho"
      icon={LayoutTemplate}
      className={className}
    >
      <QueryState
        query={templates}
        loading={
          <CardGridSkeleton
            count={4}
            className="grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-4 xl:grid-cols-2 2xl:grid-cols-3"
            cardClassName="h-64"
          />
        }
        isEmpty={(d) => d.length === 0}
        empty={
          <EmptyState
            title="Nenhum template disponível"
            description="O catálogo de templates ainda está vazio."
          />
        }
      >
        {(data) => {
          const niches = [...new Set(data.flatMap((t) => (t.niche ? [t.niche] : [])))];
          const visible = data.filter((t) => !niche || t.niche === niche);
          const chips: [string | null, string, number][] = [
            [null, 'Todos', data.length],
            ...niches.map((n): [string, string, number] => [
              n,
              n,
              data.filter((t) => t.niche === n).length,
            ]),
          ];
          return (
            <div className="flex flex-col gap-4">
              <div role="group" aria-label="Filtrar por nicho" className="flex flex-wrap gap-2">
                {chips.map(([value, label, count]) => {
                  const active = niche === value;
                  return (
                    <Button
                      key={label}
                      size="sm"
                      variant={active ? 'default' : 'outline'}
                      aria-pressed={active}
                      onClick={() => setNiche(value)}
                      className="rounded-full"
                    >
                      <NicheIcon niche={value} /> {label} ({count})
                    </Button>
                  );
                })}
              </div>
              <motion.ul
                key={niche ?? 'all'}
                {...fadeIn}
                className="grid grid-cols-1 gap-4 sm:grid-cols-2 2xl:grid-cols-3"
              >
                {visible.map((t) => {
                  const selected = t.id === selectedId;
                  return (
                    <li
                      key={t.id}
                      className={cn(
                        'flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-3',
                        selected ? 'border-border-strong ring-2 ring-ring' : 'border-border',
                      )}
                    >
                      <TemplatePreview template={t} />
                      <div className="min-w-0">
                        <h3 className="font-semibold">{t.name}</h3>
                        <TemplateMeta template={t} />
                      </div>
                      <div className="mt-auto flex flex-wrap gap-2">
                        <PreviewDialog template={t} onUse={() => onSelect(t)} />
                        <Button
                          size="sm"
                          variant={selected ? 'secondary' : 'default'}
                          aria-pressed={selected}
                          onClick={() => onSelect(t)}
                        >
                          <AnimatedIcon icon={Check} playKey={selected} />{' '}
                          {selected ? 'Selecionado' : 'Usar template'}
                          <span className="sr-only"> {t.name}</span>
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </motion.ul>
              {isMock() && (
                <p className="text-xs text-muted-foreground">
                  Catálogo fictício — modo demonstração.
                </p>
              )}
            </div>
          );
        }}
      </QueryState>
    </SectionCard>
  );
}
