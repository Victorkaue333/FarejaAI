'use client';

import { useState } from 'react';
import { FilePlus2 } from 'lucide-react';
import { Pill } from '@/components/app/status-badge';
import { QueryState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { ContractDialog } from '@/features/documentos/components/ContractDialog';
import { DocumentActions } from '@/features/documentos/components/DocumentActions';
import { ProposalBuilder } from '@/features/documentos/components/ProposalBuilder';
import { useDocuments } from '@/features/documentos/hooks/use-documentos';
import {
  brl,
  CONTRACT_STATUS_LABEL,
  PROPOSAL_STATUS_LABEL,
  statusTone,
} from '@/features/documentos/lib/documentos-lib';
import { proposalsWithContract } from '@/features/documentos/lib/with-contract';
import type { Lead } from '@/lib/api/provisional';

const CAN_PROPOSE = ['REPLIED', 'INTERESTED', 'PROPOSAL', 'WON'];

/** SCR-021/SCR-024: propostas e contratos do lead, com "Montar proposta" (FR-CRM-004/005). */
export function LeadDocuments({ lead }: { lead: Lead }) {
  const docs = useDocuments({ lead_id: lead.id });
  const [building, setBuilding] = useState(false);
  const [contractId, setContractId] = useState<string | null>(null);
  return (
    <section aria-labelledby="docs-title" className="rounded-lg border border-border p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h3 id="docs-title" className="font-semibold">
          Propostas e contratos
        </h3>
        {CAN_PROPOSE.includes(lead.status) && (
          <Button size="sm" onClick={() => setBuilding(true)}>
            <FilePlus2 aria-hidden="true" /> Montar proposta
          </Button>
        )}
      </div>
      <div className="mt-2">
        <QueryState
          query={docs}
          isEmpty={(d) => d.length === 0}
          empty={<p className="text-muted-foreground">Nenhuma proposta montada ainda</p>}
        >
          {(items) => {
            const withContract = proposalsWithContract(items);
            return (
              <ul className="grid gap-2">
                {items.map((i) => (
                  <li key={i.id} className="grid gap-2 rounded-md border border-border p-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{i.number ?? 'Proposta (só valor)'}</span>
                      <Pill tone={statusTone(i.status)}>
                        {i.kind === 'proposal'
                          ? PROPOSAL_STATUS_LABEL[i.status as keyof typeof PROPOSAL_STATUS_LABEL]
                          : CONTRACT_STATUS_LABEL[i.status as keyof typeof CONTRACT_STATUS_LABEL]}
                      </Pill>
                      <span className="tabular ml-auto text-muted-foreground">
                        {brl(i.amount_cents)}
                      </span>
                    </div>
                    <DocumentActions
                      item={i}
                      onOpenContract={setContractId}
                      hasContract={withContract.has(i.id)}
                    />
                  </li>
                ))}
              </ul>
            );
          }}
        </QueryState>
      </div>
      <ProposalBuilder lead={lead} open={building} onOpenChange={setBuilding} />
      <ContractDialog id={contractId} onClose={() => setContractId(null)} />
    </section>
  );
}
