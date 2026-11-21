'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { FileText, Settings, Users } from 'lucide-react';
import { PageHeader } from '@/components/app/page-header';
import { Pill } from '@/components/app/status-badge';
import { EmptyState, QueryState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  type DocumentFilters,
  DOCUMENTS_CAP_PER_KIND,
  documentsTruncated,
} from '@/features/documentos/api/documentos';
import { ContractDialog } from '@/features/documentos/components/ContractDialog';
import { DocumentActions } from '@/features/documentos/components/DocumentActions';
import { useDocuments } from '@/features/documentos/hooks/use-documentos';
import {
  brl,
  CONTRACT_STATUS_LABEL,
  PROPOSAL_STATUS_LABEL,
  statusTone,
} from '@/features/documentos/lib/documentos-lib';
import { proposalsWithContract } from '@/features/documentos/lib/with-contract';
import { formatDateTime } from '@/lib/format';

const ALL = 'all';
const STATUS_OPTIONS = [
  ...Object.entries(PROPOSAL_STATUS_LABEL).map(([v, l]) => ({
    value: `proposal:${v}`,
    label: `Proposta ${l.toLowerCase()}`,
  })),
  ...Object.entries(CONTRACT_STATUS_LABEL).map(([v, l]) => ({
    value: `contract:${v}`,
    label: `Contrato ${l.toLowerCase()}`,
  })),
];
const statusLabel = (kind: string, s: string) =>
  kind === 'proposal'
    ? PROPOSAL_STATUS_LABEL[s as keyof typeof PROPOSAL_STATUS_LABEL]
    : CONTRACT_STATUS_LABEL[s as keyof typeof CONTRACT_STATUS_LABEL];

/** SCR-025 / FR-CRM-006: propostas e contratos da organização, com filtros por tipo, status e cliente. */
export function DocumentosPage() {
  const [kind, setKind] = useState<string>(ALL);
  const [status, setStatus] = useState<string>(ALL);
  const [lead, setLead] = useState<string>(ALL);
  const [contractId, setContractId] = useState<string | null>(null);

  const [statusKind, statusValue] = status === ALL ? [] : status.split(':');
  const filters: DocumentFilters = {
    ...(kind !== ALL && { kind: kind as 'proposal' | 'contract' }),
    ...(statusValue && { status: statusValue, kind: statusKind as 'proposal' | 'contract' }),
    ...(lead !== ALL && { lead_id: lead }),
  };
  const docs = useDocuments(filters);
  // Clientes do filtro e contratos existentes: todos os documentos, sem filtro.
  const all = useDocuments();
  const clients = useMemo(() => {
    const m = new Map<string, string>();
    for (const i of all.data ?? [])
      if (i.client_name && !m.has(i.lead_id)) m.set(i.lead_id, i.client_name);
    return [...m].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  }, [all.data]);

  return (
    <>
      <PageHeader
        title="Documentos"
        description="Propostas e contratos emitidos com a marca da sua empresa"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/configuracoes?tab=marca">
                <Settings aria-hidden="true" /> Marca e documentos
              </Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/crm">
                <Users aria-hidden="true" /> Montar no CRM
              </Link>
            </Button>
          </div>
        }
      />
      <section aria-label="Filtros" className="mb-4 flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="doc-kind">Tipo</Label>
          <Select
            value={kind}
            onValueChange={(v) => {
              setKind(v);
              setStatus(ALL);
            }}
          >
            <SelectTrigger id="doc-kind" className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Todos</SelectItem>
              <SelectItem value="proposal">Propostas</SelectItem>
              <SelectItem value="contract">Contratos</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="doc-status">Status</Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger id="doc-status" className="w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Todos os status</SelectItem>
              {STATUS_OPTIONS.filter((o) => kind === ALL || o.value.startsWith(kind)).map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="doc-client">Cliente</Label>
          <Select value={lead} onValueChange={setLead}>
            <SelectTrigger id="doc-client" className="w-60 max-w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>Todos os clientes</SelectItem>
              {clients.map(([id, name]) => (
                <SelectItem key={id} value={id}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </section>

      <QueryState
        query={docs}
        isEmpty={(d) => d.length === 0}
        empty={
          <EmptyState
            icon={<FileText className="size-5" aria-hidden="true" />}
            title="Nenhum documento aqui"
            description="Monte uma proposta pela gaveta do lead no CRM. Contratos saem de propostas aceitas."
          />
        }
      >
        {(items) => {
          const withContract = proposalsWithContract(all.data ?? items);
          const cut = documentsTruncated(items);
          return (
            <>
              {cut.length > 0 && (
                <p role="note" className="mb-2 text-sm text-muted-foreground">
                  Mostrando só {cut.length === 2 ? 'as' : 'os'} {DOCUMENTS_CAP_PER_KIND} mais
                  recentes de{' '}
                  {cut.map((k) => (k === 'proposal' ? 'propostas' : 'contratos')).join(' e ')}. Use
                  os filtros para encontrar documentos mais antigos.
                </p>
              )}
              <div className="overflow-x-auto rounded-lg border border-border bg-card">
                <table className="w-full min-w-[860px] text-sm">
                  <caption className="sr-only">Propostas e contratos</caption>
                  <thead className="bg-subtle text-left text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-medium">
                        Número
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium">
                        Cliente
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium">
                        Status
                      </th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">
                        Valor
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium">
                        Atualizado
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium">
                        Ações
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((i) => (
                      <tr key={i.id} className="border-t border-border align-top">
                        <td className="px-3 py-2">
                          <span className="font-medium">{i.number ?? 'Proposta (só valor)'}</span>
                          <span className="block text-xs text-muted-foreground">
                            {i.kind === 'proposal'
                              ? 'Proposta'
                              : `Contrato${i.version ? ` · v${i.version}` : ''}`}
                          </span>
                        </td>
                        <td className="px-3 py-2">{i.client_name ?? '—'}</td>
                        <td className="px-3 py-2">
                          <Pill tone={statusTone(i.status)}>{statusLabel(i.kind, i.status)}</Pill>
                        </td>
                        <td className="tabular px-3 py-2 text-right">{brl(i.amount_cents)}</td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {formatDateTime(i.updated_at)}
                        </td>
                        <td className="px-3 py-2">
                          <DocumentActions
                            item={i}
                            onOpenContract={setContractId}
                            hasContract={withContract.has(i.id)}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          );
        }}
      </QueryState>
      <ContractDialog id={contractId} onClose={() => setContractId(null)} />
    </>
  );
}
