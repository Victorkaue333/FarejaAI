'use client';

import {
  CheckCircle2,
  CornerDownRight,
  FileText,
  MessageSquareQuote,
  ShieldCheck,
  ShieldAlert,
} from 'lucide-react';
import { SectionCard } from '@/components/app/section-card';
import { QueryState } from '@/components/app/states';
import { Pill } from '@/components/app/status-badge';
import { usePlaybook } from '@/features/agente/hooks/use-agente';
import type { GuardrailFlag } from '@/lib/api/contracts';
import { isMock } from '@/lib/env';
import { guardrailLabel } from '@/lib/labels';
import { FictitiousNote } from './shared';

const guardrailHelp: Record<GuardrailFlag, string> = {
  PRICE_NOT_IN_CATALOG: 'Valor que não está no catálogo autorizado segura a resposta para revisão.',
  DEADLINE_PROMISE: 'Qualquer promessa de prazo de entrega exige uma pessoa.',
  UNSUPPORTED_CLAIM: 'Afirmação sem citação da base (portfólio, resultados) não é enviada.',
  PERSONAL_DATA: 'Respostas não pedem nem expõem dados pessoais.',
  OFF_TOPIC: 'Assuntos fora da venda de sites ficam para revisão.',
  LOW_CONFIDENCE: 'Confiança abaixo do limiar transfere para humano.',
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

export function PlaybookSection() {
  const playbook = usePlaybook();
  return (
    <div className="flex flex-col gap-4">
      <SectionCard
        title="Playbook comercial"
        description="Regras de venda e tratamento de objeções vindos da base de conhecimento"
        icon={FileText}
      >
        <QueryState query={playbook}>
          {(data) => (
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div>
                  <h3 className="mb-3 font-semibold">Regras de venda</h3>
                  <ul className="flex flex-col gap-2.5">
                    {data.rules.map((rule) => (
                      <li key={rule} className="flex items-start gap-2 text-sm">
                        <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                        {rule}
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3 className="mb-3 flex items-center gap-2 font-semibold">
                    <MessageSquareQuote className="size-4" aria-hidden="true" /> Tratamento de
                    objeções
                  </h3>
                  <ul className="flex flex-col gap-3">
                    {data.objections.map((o) => (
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
                </div>
              </div>
              {isMock() && <FictitiousNote>Conteúdo fictício — modo demonstração</FictitiousNote>}
            </div>
          )}
        </QueryState>
      </SectionCard>
      <Guardrails />
    </div>
  );
}
