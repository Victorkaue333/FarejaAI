'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Bot, Building2, Smartphone, Tags, UserRound, type LucideIcon } from 'lucide-react';
import { PageHeader } from '@/components/app/page-header';
import { LoadingSkeleton } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { activeTabClass } from '../AgenteIA/sections/playbook';
import { CatalogoSection } from './sections/catalogo';
import { EmpresaSection } from './sections/empresa';
import { PerfilSection } from './sections/perfil';
import { WhatsAppSection } from './sections/whatsapp';

export type SettingsTab = 'perfil' | 'empresa' | 'catalogo' | 'whatsapp';

const tabs: { value: SettingsTab; label: string; icon: LucideIcon }[] = [
  { value: 'perfil', label: 'Perfil', icon: UserRound },
  { value: 'empresa', label: 'Empresa', icon: Building2 },
  { value: 'catalogo', label: 'Catálogo comercial', icon: Tags },
  { value: 'whatsapp', label: 'WhatsApp', icon: Smartphone },
];

/** `?tab=` inválido ou ausente → Perfil. */
export const parseSettingsTab = (value: string | null | undefined): SettingsTab =>
  tabs.find((t) => t.value === value)?.value ?? 'perfil';

function SettingsTabs() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname() ?? '/configuracoes';
  const tab = parseSettingsTab(params?.get('tab'));
  /** URL é a fonte da aba: Voltar/Avançar e recarregar mantêm a seção. */
  const goTo = (next: SettingsTab) => {
    const qs = new URLSearchParams(params?.toString());
    if (next === 'perfil') qs.delete('tab');
    else qs.set('tab', next);
    const search = qs.toString();
    router.push(search ? `${pathname}?${search}` : pathname, { scroll: false });
  };
  return (
    <Tabs value={tab} onValueChange={(v) => goTo(v as SettingsTab)} className="gap-4">
      <div className="relative -mx-1 max-w-full overflow-x-auto px-1 pb-1">
        <TabsList
          aria-label="Seções de configurações"
          className="gap-1 border border-border bg-card p-1 shadow-card group-data-[orientation=horizontal]/tabs:h-auto"
        >
          {tabs.map(({ value, label, icon: Icon }) => (
            <TabsTrigger key={value} value={value} className={cn('px-3 py-1.5', activeTabClass)}>
              <Icon aria-hidden="true" /> {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {/* Só a aba aberta monta: o QR nunca é buscado fora da aba WhatsApp. */}
      <TabsContent value="perfil">{tab === 'perfil' && <PerfilSection />}</TabsContent>
      <TabsContent value="empresa">{tab === 'empresa' && <EmpresaSection />}</TabsContent>
      <TabsContent value="catalogo">{tab === 'catalogo' && <CatalogoSection />}</TabsContent>
      <TabsContent value="whatsapp">{tab === 'whatsapp' && <WhatsAppSection />}</TabsContent>
    </Tabs>
  );
}

export function ConfiguracoesPage() {
  return (
    <>
      <PageHeader
        title="Configurações"
        description="Seu perfil, sua empresa, o catálogo que a IA pode citar e a conexão do WhatsApp"
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/agente">
              <Bot aria-hidden="true" /> Agente IA
            </Link>
          </Button>
        }
      />
      <Suspense fallback={<LoadingSkeleton rows={6} />}>
        <SettingsTabs />
      </Suspense>
    </>
  );
}
