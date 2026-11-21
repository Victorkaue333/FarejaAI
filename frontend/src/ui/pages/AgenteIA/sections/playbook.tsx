'use client';

import { useState } from 'react';
import { FileText, ShieldAlert, ShieldCheck } from 'lucide-react';
import { TextSkeleton } from '@/components/app/loading';
import { SectionCard } from '@/components/app/section-card';
import { EmptyState, QueryState } from '@/components/app/states';
import { Pill } from '@/components/app/status-badge';
import { useKnowledgeDocuments } from '@/features/agente/hooks/use-agente';
import { latestVersions } from '@/features/agente/lib/knowledge-summary';
import type { GuardrailFlag } from '@/lib/api/contracts';
import { isMock } from '@/lib/env';
import { formatRelative } from '@/lib/format';
import { guardrailLabel } from '@/lib/labels';
import { UploadDialog } from './knowledge';
import { FictitiousNote, indexStatusStyle } from './shared';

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
      description="A IA nunca inventa preço, prazo ou portfólio"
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

/** Aba ativa preenchida: texto carbono sobre turquesa (4,96:1); branco reprovaria. */
export const activeTabClass =
  'data-[state=active]:border-transparent data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-primary dark:data-[state=active]:text-primary-foreground';

/**
 * Playbook comercial: os documentos PLAYBOOK da base de conhecimento (a IA usa o texto indexado).
 * "Atualizar playbook" envia nova versão do documento.
 */
export function PlaybookCard() {
  const docs = useKnowledgeDocuments();
  const [announcement, setAnnouncement] = useState('');
  return (
    <SectionCard
      title="Playbook comercial"
      description="Regras, abordagem e tratamento de objeções que o agente consulta"
      icon={FileText}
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
      <QueryState
        query={docs}
        loading={<TextSkeleton lines={3} />}
        isEmpty={(d) => !d.some((doc) => doc.kind === 'PLAYBOOK')}
        empty={
          <EmptyState
            title="Nenhum playbook enviado"
            description="Envie o playbook em texto: a IA cita trechos dele nas sugestões."
          />
        }
      >
        {(data) => (
          <div className="flex flex-col gap-3">
            <ul className="divide-y divide-border rounded-lg border border-border">
              {latestVersions(data)
                .filter((d) => d.kind === 'PLAYBOOK')
                .map((d) => {
                  const [tone, icon, label] = indexStatusStyle[d.index_status];
                  return (
                    <li
                      key={d.id}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
                    >
                      <span className="min-w-0 flex-1 font-medium">{d.title}</span>
                      <span className="tabular text-muted-foreground">
                        v{d.version} ·{' '}
                        <time dateTime={d.updated_at}>{formatRelative(d.updated_at)}</time>
                      </span>
                      <Pill tone={tone} icon={icon}>
                        {label}
                      </Pill>
                    </li>
                  );
                })}
            </ul>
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
