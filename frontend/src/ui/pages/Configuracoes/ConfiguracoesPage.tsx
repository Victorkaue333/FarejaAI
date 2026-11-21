'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  BellRing,
  Bot,
  Building2,
  FileText,
  Smartphone,
  Tags,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { PageHeader } from '@/components/app/page-header';
import { LoadingSkeleton } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { clearDrafts } from '@/lib/hooks/use-draft';
import { AlertasSection } from './sections/alertas';
import { CatalogoSection } from './sections/catalogo';
import { EmpresaSection } from './sections/empresa';
import { MarcaSection } from './sections/marca';
import { PerfilSection } from './sections/perfil';
import { UnsavedContext } from './sections/shared';
import { WhatsAppSection } from './sections/whatsapp';

export type SettingsTab = 'perfil' | 'empresa' | 'catalogo' | 'marca' | 'whatsapp' | 'alertas';

const tabs: { value: SettingsTab; label: string; icon: LucideIcon }[] = [
  { value: 'perfil', label: 'Perfil', icon: UserRound },
  { value: 'empresa', label: 'Empresa', icon: Building2 },
  { value: 'catalogo', label: 'Catálogo comercial', icon: Tags },
  { value: 'marca', label: 'Marca e documentos', icon: FileText },
  { value: 'whatsapp', label: 'WhatsApp', icon: Smartphone },
  { value: 'alertas', label: 'Alertas', icon: BellRing },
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

  // Formulários com alteração não salva (só a aba aberta monta; trocar de aba descarta o que mudou).
  const dirty = useRef(new Set<string>());
  const report = useCallback((key: string, isDirty: boolean) => {
    if (isDirty) dirty.current.add(key);
    else dirty.current.delete(key);
  }, []);
  const [pending, setPending] = useState<SettingsTab | null>(null);
  const triggers = useRef<Partial<Record<SettingsTab, HTMLButtonElement | null>>>({});
  const stayButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!pending) return;
    // Depois do foco padrão do clique/seta na aba (o Radix troca no mousedown e no foco).
    const t = setTimeout(() => stayButton.current?.focus(), 0);
    return () => clearTimeout(t);
  }, [pending]);
  // Foco na aba nova só depois de selecionada: focar aba não selecionada dispara outra troca no Radix.
  const focusTab = useRef(false);
  useEffect(() => {
    if (!focusTab.current) return;
    focusTab.current = false;
    triggers.current[tab]?.focus();
  }, [tab]);
  const request = (next: SettingsTab) => {
    if (next === tab) return;
    if (dirty.current.size > 0) setPending(next);
    else goTo(next);
  };
  const stay = () => {
    setPending(null);
    triggers.current[tab]?.focus();
  };
  const discard = () => {
    if (!pending) return;
    // "Descartar" vale também para o rascunho guardado (useDraft usa a mesma chave do useUnsaved).
    for (const key of dirty.current) clearDrafts(`:${key}`);
    dirty.current.clear();
    setPending(null);
    focusTab.current = true;
    goTo(pending);
  };
  const pendingLabel = tabs.find((t) => t.value === pending)?.label;

  return (
    <Tabs value={tab} onValueChange={(v) => request(v as SettingsTab)} className="gap-6">
      {/* Rolagem horizontal própria no celular; o respiro de 4 px não corta o anel de foco. */}
      <div className="-mx-1 overflow-x-auto p-1">
        <TabsList
          variant="line"
          aria-label="Seções de configurações"
          className="w-max min-w-full justify-start gap-6 rounded-none border-b border-border p-0 group-data-[orientation=horizontal]/tabs:h-auto"
        >
          {tabs.map(({ value, label, icon: Icon }) => (
            <TabsTrigger
              key={value}
              value={value}
              ref={(el) => {
                triggers.current[value] = el;
              }}
              className="flex-none px-1 py-3 after:bg-primary group-data-[orientation=horizontal]/tabs:after:-bottom-px"
            >
              <Icon aria-hidden="true" /> {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {pending && (
        <div
          role="alertdialog"
          aria-labelledby="unsaved-title"
          aria-describedby="unsaved-desc"
          onKeyDown={(e) => {
            if (e.key === 'Escape') stay();
          }}
          className="grid max-w-[40rem] gap-3 rounded-lg border border-attention bg-tint-attention p-4 text-sm"
        >
          <p id="unsaved-title" className="font-semibold">
            Alterações não salvas
          </p>
          <p id="unsaved-desc">
            Se for para {pendingLabel} agora, o que você mudou nesta aba será descartado
          </p>
          <div className="flex flex-wrap gap-2">
            <Button ref={stayButton} variant="outline" size="sm" onClick={stay}>
              Continuar editando
            </Button>
            <Button size="sm" onClick={discard}>
              Descartar e ir para {pendingLabel}
            </Button>
          </div>
        </div>
      )}
      <UnsavedContext value={report}>
        {/* Só a aba aberta monta: o QR nunca é buscado fora da aba WhatsApp. */}
        <TabsContent value="perfil">{tab === 'perfil' && <PerfilSection />}</TabsContent>
        <TabsContent value="empresa">{tab === 'empresa' && <EmpresaSection />}</TabsContent>
        <TabsContent value="catalogo">{tab === 'catalogo' && <CatalogoSection />}</TabsContent>
        <TabsContent value="marca">{tab === 'marca' && <MarcaSection />}</TabsContent>
        <TabsContent value="whatsapp">{tab === 'whatsapp' && <WhatsAppSection />}</TabsContent>
        <TabsContent value="alertas">{tab === 'alertas' && <AlertasSection />}</TabsContent>
      </UnsavedContext>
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
