'use client';

import { Suspense, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { motion } from 'motion/react';
import { BookOpen, FileText, Layers, LayoutGrid, PlayCircle, type LucideIcon } from 'lucide-react';
import { PageHeader } from '@/components/app/page-header';
import { LoadingSkeleton } from '@/components/app/states';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { fadeIn } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { KnowledgeSection } from './sections/knowledge';
import { ModelsSection } from './sections/models';
import { OverviewSection, type AgenteTab } from './sections/overview';
import { PlaybookSection, activeTabClass } from './sections/playbook';
import { SimulationsSection } from './sections/simulations';

const tabs: { value: AgenteTab; label: string; icon: LucideIcon }[] = [
  { value: 'overview', label: 'Visão geral', icon: LayoutGrid },
  { value: 'models', label: 'Modelos', icon: Layers },
  { value: 'knowledge', label: 'Base de conhecimento', icon: BookOpen },
  { value: 'playbook', label: 'Playbook', icon: FileText },
  { value: 'simulations', label: 'Simulações', icon: PlayCircle },
];

/** `?tab=` inválido ou ausente → Visão geral. */
export const parseTab = (value: string | null | undefined): AgenteTab =>
  tabs.find((t) => t.value === value)?.value ?? 'overview';

function AgenteTabs() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname() ?? '/agente';
  const tab = parseTab(params?.get('tab'));
  // Sem entrada animada no primeiro carregamento (HTML pré-renderizado nasceria com opacity 0).
  const [switched, setSwitched] = useState(false);
  /** URL é a fonte da aba: push para Voltar/Avançar e recarregar manterem a seção. */
  const goTo = (next: AgenteTab) => {
    setSwitched(true);
    const qs = new URLSearchParams(params?.toString());
    if (next === 'overview') qs.delete('tab');
    else qs.set('tab', next);
    const search = qs.toString();
    router.push(search ? `${pathname}?${search}` : pathname, { scroll: false });
  };
  const enter = { ...fadeIn, initial: switched ? fadeIn.initial : false } as const;
  return (
    <Tabs value={tab} onValueChange={(v) => goTo(v as AgenteTab)} className="gap-4">
      <div className="relative -mx-1 max-w-full overflow-x-auto px-1 pb-1">
        <TabsList
          aria-label="Seções do Agente IA"
          className="gap-1 border border-border bg-card p-1 shadow-card group-data-[orientation=horizontal]/tabs:h-auto"
        >
          {tabs.map(({ value, label, icon: Icon }) => (
            <TabsTrigger key={value} value={value} className={cn('px-3 py-1.5', activeTabClass)}>
              <Icon aria-hidden="true" /> {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      <TabsContent value="overview">
        <motion.div {...enter}>
          <OverviewSection onNavigate={goTo} />
        </motion.div>
      </TabsContent>
      <TabsContent value="models">
        <motion.div {...enter}>
          <ModelsSection />
        </motion.div>
      </TabsContent>
      <TabsContent value="knowledge">
        <motion.div {...enter}>
          <KnowledgeSection />
        </motion.div>
      </TabsContent>
      <TabsContent value="playbook">
        <motion.div {...enter}>
          <PlaybookSection />
        </motion.div>
      </TabsContent>
      <TabsContent value="simulations">
        <motion.div {...enter}>
          <SimulationsSection />
        </motion.div>
      </TabsContent>
    </Tabs>
  );
}

export function AgenteIAPage() {
  return (
    <>
      <PageHeader
        title="Agente IA"
        description="Configure o Ollama, a base de conhecimento e o playbook comercial"
      />
      <Suspense fallback={<LoadingSkeleton rows={6} />}>
        <AgenteTabs />
      </Suspense>
    </>
  );
}
