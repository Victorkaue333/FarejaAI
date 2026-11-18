'use client';

import { useState } from 'react';
import { motion } from 'motion/react';
import { BookOpen, FileText, Layers, LayoutGrid, PlayCircle, type LucideIcon } from 'lucide-react';
import { PageHeader } from '@/components/app/page-header';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { fadeIn } from '@/lib/motion';
import { KnowledgeSection } from './sections/knowledge';
import { ModelsSection } from './sections/models';
import { OverviewSection, type AgenteTab } from './sections/overview';
import { PlaybookSection } from './sections/playbook';
import { SimulationsSection } from './sections/simulations';

const tabs: { value: AgenteTab; label: string; icon: LucideIcon }[] = [
  { value: 'overview', label: 'Visão geral', icon: LayoutGrid },
  { value: 'models', label: 'Modelos', icon: Layers },
  { value: 'knowledge', label: 'Base de conhecimento', icon: BookOpen },
  { value: 'playbook', label: 'Playbook', icon: FileText },
  { value: 'simulations', label: 'Simulações', icon: PlayCircle },
];

export function AgenteIAPage() {
  // Estado local (sem ?tab=): os atalhos da Visão geral só trocam a aba.
  const [tab, setTab] = useState<AgenteTab>('overview');
  // Sem entrada animada no primeiro carregamento (HTML pré-renderizado nasceria com opacity 0).
  const [switched, setSwitched] = useState(false);
  const goTo = (next: AgenteTab) => {
    setSwitched(true);
    setTab(next);
  };
  const enter = { ...fadeIn, initial: switched ? fadeIn.initial : false } as const;
  return (
    <>
      <PageHeader
        title="Agente IA"
        description="Status do Ollama, base de conhecimento, playbook e simulações"
      />
      <Tabs value={tab} onValueChange={(v) => goTo(v as AgenteTab)} className="gap-4">
        <div className="relative -mx-1 max-w-full overflow-x-auto px-1 pb-1">
          <TabsList aria-label="Seções do Agente IA">
            {tabs.map(({ value, label, icon: Icon }) => (
              <TabsTrigger key={value} value={value} className="px-3">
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
    </>
  );
}
