'use client';

import { useState } from 'react';
import {
  CheckCircle2,
  CornerDownRight,
  FileText,
  ListChecks,
  MessageSquareQuote,
  Route,
  ShieldAlert,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';
import { SectionCard } from '@/components/app/section-card';
import { QueryState } from '@/components/app/states';
import { Pill } from '@/components/app/status-badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { usePlaybook } from '@/features/agente/hooks/use-agente';
import type { Playbook } from '@/features/agente/mocks/agente';
import type { GuardrailFlag } from '@/lib/api/contracts';
import { isMock } from '@/lib/env';
import { guardrailLabel } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { UploadDialog } from './knowledge';
import { FictitiousNote } from './shared';

const guardrailHelp: Record<GuardrailFlag, string> = {
  PRICE_NOT_IN_CATALOG: 'Valor que não está no catálogo autorizado segura a resposta para revisão.',
  DEADLINE_PROMISE: 'Qualquer promessa de prazo de entrega exige uma pessoa.',
  UNSUPPORTED_CLAIM: 'Afirmação sem citação da base (portfólio, resultados) não é enviada.',
  PERSONAL_DATA: 'Respostas não pedem nem expõem dados pessoais.',
  OFF_TOPIC: 'Assuntos fora da venda de sites ficam para revisão.',
  LOW_CONFIDENCE: 'Confiança abaixo do limiar transfere para humano.',
  DISCOUNT_OR_PROMO:
    'Desconto, gratuidade ou condição especial fora do que o catálogo autoriza exige uma pessoa.',
};

function Guardrails() {
  return (
    <SectionCard
      title="Limites do agente"
      description="A IA nunca inventa preço, prazo ou portfólio (FR-AI-003)"
      icon={ShieldCheck}
    >
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {(Object.keys(guardrailLabel) as GuardrailFlag[]).map((flag) => (
          <li
            key={flag}
            className="flex flex-col gap-1 rounded-lg border border-border bg-subtle p-3"
          >
            <Pill tone="attention" icon={ShieldAlert}>
              {guardrailLabel[flag]}
            </Pill>
            <p className="text-sm text-muted-foreground">{guardrailHelp[flag]}</p>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-sm">
        Quando um desses sinais aparece, o backend não envia a resposta: ela vira rascunho para
        revisão humana ou o atendimento é transferido.
      </p>
    </SectionCard>
  );
}

function CheckList({ items, icon: Icon }: { items: string[]; icon: LucideIcon }) {
  if (!items.length)
    return <p className="text-sm text-muted-foreground">Nenhum item nesta parte do playbook.</p>;
  return (
    <ul className="flex flex-col gap-2.5">
      {items.map((item) => (
        <li key={item} className="flex items-start gap-2 text-sm">
          <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {item}
        </li>
      ))}
    </ul>
  );
}

function Objections({ items }: { items: Playbook['objections'] }) {
  return (
    <ul className="grid grid-cols-1 gap-3 @xl:grid-cols-2">
      {items.map((o) => (
        <li key={o.objection} className="flex flex-col gap-1.5 text-sm">
          <p className="w-fit rounded-lg bg-tint-attention px-3 py-1.5 font-medium">
            “{o.objection}”
          </p>
          <p className="flex items-start gap-2 rounded-lg border border-dashed border-border-strong bg-subtle px-3 py-2">
            <CornerDownRight className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              <span className="sr-only">Resposta sugerida: </span>“{o.reply}”
            </span>
          </p>
        </li>
      ))}
    </ul>
  );
}

const parts = [
  { value: 'rules', label: 'Regras de venda' },
  { value: 'objections', label: 'Tratamento de objeções' },
  { value: 'approach', label: 'Abordagem' },
  { value: 'qualification', label: 'Qualificação' },
] as const;

/** Aba ativa preenchida: texto carbono sobre turquesa (4,96:1); branco reprovaria. */
export const activeTabClass =
  'data-[state=active]:border-transparent data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-primary dark:data-[state=active]:text-primary-foreground';

/**
 * Playbook comercial. O conteúdo estruturado não tem rota no contrato (cai em "Ainda não
 * disponível" no modo API); "Atualizar playbook" envia nova versão do documento PLAYBOOK.
 */
export function PlaybookCard() {
  const playbook = usePlaybook();
  const [announcement, setAnnouncement] = useState('');
  return (
    <SectionCard
      title="Playbook comercial"
      description="Regras, abordagem e tratamento de objeções do agente"
      icon={FileText}
      className="@container"
    >
      <div className="mb-4 flex flex-col gap-1">
        <UploadDialog
          onDone={setAnnouncement}
          defaultKind="PLAYBOOK"
          label="Atualizar playbook"
          variant="outline"
        />
        <p aria-live="polite" role="status" className="min-h-5 text-sm font-medium">
          {announcement}
        </p>
      </div>
      <QueryState query={playbook}>
        {(data) => (
          <div className="flex flex-col gap-4">
            <Tabs defaultValue="rules" className="gap-4">
              <div className="-mx-1 max-w-full overflow-x-auto px-1 pb-1">
                <TabsList
                  aria-label="Partes do playbook"
                  className="flex-wrap justify-start border border-border bg-card group-data-[orientation=horizontal]/tabs:h-auto"
                >
                  {parts.map(({ value, label }) => (
                    <TabsTrigger
                      key={value}
                      value={value}
                      className={cn('flex-none px-3 py-1.5', activeTabClass)}
                    >
                      {label}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </div>
              <TabsContent value="rules">
                <CheckList items={data.rules} icon={CheckCircle2} />
              </TabsContent>
              <TabsContent value="objections">
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                  <MessageSquareQuote className="size-4" aria-hidden="true" /> Exemplos de
                  tratamento de objeções
                </h3>
                <Objections items={data.objections} />
              </TabsContent>
              <TabsContent value="approach">
                <CheckList items={data.approach} icon={Route} />
              </TabsContent>
              <TabsContent value="qualification">
                <CheckList items={data.qualification} icon={ListChecks} />
              </TabsContent>
            </Tabs>
            {isMock() && <FictitiousNote>Conteúdo fictício — modo demonstração</FictitiousNote>}
          </div>
        )}
      </QueryState>
    </SectionCard>
  );
}

export function PlaybookSection() {
  return (
    <div className="flex flex-col gap-4">
      <PlaybookCard />
      <Guardrails />
    </div>
  );
}
