'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { AlertTriangle, Ban, Download, FileCheck2, Loader2, Save, Stamp } from 'lucide-react';
import { Pill } from '@/components/app/status-badge';
import { QueryState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { describeError } from '@/lib/api/errors';
import { useDraft } from '@/lib/hooks/use-draft';
import { formatDateTime } from '@/lib/format';
import {
  cancelContract,
  type Contract,
  type ContractPatch,
  downloadPdf,
  issueContract,
  pdfPath,
  signContract,
  updateContract,
} from '../api/documentos';
import { useContract, useRefreshDocs } from '../hooks/use-documentos';
import { brl, CONTRACT_DISCLAIMER, CONTRACT_STATUS_LABEL, statusTone } from '../lib/documentos-lib';

/**
 * FR-CRM-005: contrato RASCUNHO (editável) → EMITIDO (PDF guardado com SHA-256, imutável) → ASSINADO
 * (PDF assinado opcional) → CANCELADO. Alterar depois de emitido reabre o rascunho e gera nova versão.
 */
export function ContractDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
  const query = useContract(id);
  return (
    <Dialog open={Boolean(id)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="font-heading">Contrato de prestação de serviços</DialogTitle>
          <DialogDescription>
            Gerado da proposta aceita. Confira os campos antes de emitir: o contrato emitido não
            muda mais.
          </DialogDescription>
        </DialogHeader>
        <p className="flex items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm font-medium text-danger">
          <AlertTriangle className="size-4 shrink-0" aria-hidden="true" /> {CONTRACT_DISCLAIMER}
        </p>
        {id && (
          <QueryState query={query}>
            {(c) => <ContractBody key={`${c.id}-${c.updated_at}`} contract={c} />}
          </QueryState>
        )}
      </DialogContent>
    </Dialog>
  );
}

const lines = (s: string) =>
  s
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);
const orNull = (s: string) => s.trim() || null;

function ContractBody({ contract: c }: { contract: Contract }) {
  const refresh = useRefreshDocs();
  const f = c.fields;
  const editable = c.status === 'DRAFT' || c.status === 'ISSUED';
  const initialForm = {
    client_name: f.client.name,
    client_tax_id: f.client.tax_id ?? '',
    client_address: f.client.address ?? '',
    client_rep: f.client.representative ?? '',
    contractor_name: f.contractor.name,
    contractor_tax_id: f.contractor.tax_id ?? '',
    object: f.object,
    scope: f.scope.join('\n'),
    lead_time_text: f.lead_time_text,
    revisions: f.revisions,
    maintenance_text: f.maintenance_text ?? '',
    forum_city: f.forum_city,
    forum_state: f.forum_state,
    extra_clauses: f.extra_clauses ?? '',
  };
  // Rascunho preso à versão do servidor (updated_at): se o contrato mudar em outra aba, não sobrescreve.
  const [form, setForm, draft] = useDraft(`contrato:${c.id}:${c.updated_at}`, initialForm);
  const [reason, setReason] = useState('');
  const [signed, setSigned] = useState<File | null>(null);
  const set = (k: keyof typeof form) => (v: string | number) => setForm({ ...form, [k]: v });

  const patch = (): ContractPatch => ({
    client: {
      name: form.client_name.trim(),
      tax_id: orNull(form.client_tax_id.replace(/\D/g, '')),
      address: orNull(form.client_address),
      representative: orNull(form.client_rep),
    },
    contractor: {
      name: form.contractor_name.trim(),
      tax_id: orNull(form.contractor_tax_id.replace(/\D/g, '')),
    },
    object: form.object.trim(),
    scope: lines(form.scope),
    lead_time_text: form.lead_time_text.trim(),
    revisions: form.revisions,
    maintenance_text: orNull(form.maintenance_text),
    forum_city: form.forum_city.trim(),
    forum_state: form.forum_state.trim().toUpperCase(),
    extra_clauses: orNull(form.extra_clauses),
    expected_updated_at: c.updated_at,
  });

  const done = () => {
    draft.clear();
    void refresh();
  };
  const save = useMutation({ mutationFn: () => updateContract(c.id, patch()), onSuccess: done });
  const issue = useMutation({
    mutationFn: async () => {
      await updateContract(c.id, patch());
      return issueContract(c.id);
    },
    onSuccess: done,
  });
  const sign = useMutation({ mutationFn: () => signContract(c.id, signed), onSuccess: done });
  const cancel = useMutation({
    mutationFn: () => cancelContract(c.id, reason.trim()),
    onSuccess: done,
  });
  const download = useMutation({
    mutationFn: (v?: number) =>
      downloadPdf(
        pdfPath.contract(c.id, v),
        v ? `${c.number}-v${v}.pdf` : `${c.number}-rascunho.pdf`,
      ),
  });
  const busy = save.isPending || issue.isPending || sign.isPending || cancel.isPending;
  const err = [save, issue, sign, cancel, download].find((m) => m.isError)?.error;

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-heading text-lg font-semibold">{c.number}</span>
        <Pill tone={statusTone(c.status)}>{CONTRACT_STATUS_LABEL[c.status]}</Pill>
        {c.current_version > 0 && (
          <span className="text-xs text-muted-foreground">versão {c.current_version}</span>
        )}
        <span className="tabular text-muted-foreground">
          {brl(f.total_cents)} · {f.payment_label}
          {f.proposal_number && ` · proposta ${f.proposal_number}`}
        </span>
      </div>

      {draft.restored && editable && (
        <p className="flex flex-wrap items-center gap-2 rounded-md bg-subtle px-3 py-2 text-sm">
          Rascunho recuperado: estas alterações ainda não foram salvas.
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              draft.clear();
              setForm(initialForm);
            }}
          >
            Descartar alterações
          </Button>
        </p>
      )}

      <fieldset disabled={!editable} className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold">Partes</legend>
        <F
          id="ct-client"
          label="Contratante (cliente)"
          value={form.client_name}
          onChange={set('client_name')}
        />
        <F
          id="ct-client-doc"
          label="CPF ou CNPJ do cliente"
          value={form.client_tax_id}
          onChange={set('client_tax_id')}
        />
        <F
          id="ct-client-addr"
          label="Endereço do cliente"
          value={form.client_address}
          onChange={set('client_address')}
        />
        <F
          id="ct-client-rep"
          label="Representante do cliente"
          value={form.client_rep}
          onChange={set('client_rep')}
        />
        <F
          id="ct-contractor"
          label="Contratado"
          value={form.contractor_name}
          onChange={set('contractor_name')}
        />
        <F
          id="ct-contractor-doc"
          label="CPF ou CNPJ do contratado"
          value={form.contractor_tax_id}
          onChange={set('contractor_tax_id')}
        />
      </fieldset>

      <fieldset disabled={!editable} className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold">Objeto, prazo e condições</legend>
        <F
          id="ct-object"
          label="Objeto"
          value={form.object}
          onChange={set('object')}
          className="sm:col-span-2"
        />
        <div className="grid gap-1 sm:col-span-2">
          <Label htmlFor="ct-scope">Escopo (um item por linha)</Label>
          <Textarea
            id="ct-scope"
            rows={5}
            value={form.scope}
            onChange={(e) => set('scope')(e.target.value)}
          />
        </div>
        <F
          id="ct-lead"
          label="Prazo (a partir do recebimento do material)"
          value={form.lead_time_text}
          onChange={set('lead_time_text')}
        />
        <div className="grid gap-1">
          <Label htmlFor="ct-rev">Rodadas de revisão</Label>
          <Input
            id="ct-rev"
            type="number"
            min={0}
            max={20}
            value={form.revisions}
            onChange={(e) =>
              set('revisions')(Math.max(0, Math.min(20, Number(e.target.value) || 0)))
            }
          />
        </div>
        <F
          id="ct-maint"
          label="Hospedagem/manutenção (vazio = não contratada)"
          value={form.maintenance_text}
          onChange={set('maintenance_text')}
          className="sm:col-span-2"
        />
        <F
          id="ct-forum"
          label="Foro (cidade)"
          value={form.forum_city}
          onChange={set('forum_city')}
        />
        <F
          id="ct-forum-uf"
          label="Foro (UF)"
          value={form.forum_state}
          onChange={set('forum_state')}
        />
        <div className="grid gap-1 sm:col-span-2">
          <Label htmlFor="ct-extra">Cláusulas adicionais (opcional)</Label>
          <Textarea
            id="ct-extra"
            rows={3}
            value={form.extra_clauses}
            onChange={(e) => set('extra_clauses')(e.target.value)}
          />
        </div>
      </fieldset>

      {c.versions.length > 0 && (
        <section aria-labelledby="ct-versions" className="grid gap-2 text-sm">
          <h3 id="ct-versions" className="font-semibold">
            Versões emitidas (imutáveis)
          </h3>
          <ul className="grid gap-1">
            {c.versions.map((v) => (
              <li
                key={v.version}
                className="flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2"
              >
                <span className="font-medium">v{v.version}</span>
                <span className="text-muted-foreground">{formatDateTime(v.issued_at)}</span>
                <code className="truncate text-xs text-muted-foreground" title={v.pdf_sha256}>
                  SHA-256 {v.pdf_sha256.slice(0, 16)}…
                </code>
                <Button
                  size="xs"
                  variant="outline"
                  className="ml-auto"
                  onClick={() => download.mutate(v.version)}
                >
                  <Download aria-hidden="true" /> PDF v{v.version}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex flex-wrap gap-2">
        {editable && (
          <>
            <Button variant="outline" onClick={() => save.mutate()} disabled={busy}>
              <Save aria-hidden="true" /> Salvar rascunho
            </Button>
            <Button variant="outline" onClick={() => download.mutate(undefined)} disabled={busy}>
              <Download aria-hidden="true" /> Prévia do PDF
            </Button>
          </>
        )}
        {c.status === 'DRAFT' && (
          <Button onClick={() => issue.mutate()} disabled={busy}>
            {issue.isPending ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Stamp aria-hidden="true" />
            )}
            {c.current_version > 0 ? `Emitir versão ${c.current_version + 1}` : 'Emitir contrato'}
          </Button>
        )}
      </div>

      {c.status === 'ISSUED' && (
        <div className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <div className="grid gap-1">
            <Label htmlFor="ct-signed">PDF assinado pelo cliente (opcional)</Label>
            <Input
              id="ct-signed"
              type="file"
              accept="application/pdf"
              onChange={(e) => setSigned(e.target.files?.[0] ?? null)}
            />
          </div>
          <Button variant="outline" onClick={() => sign.mutate()} disabled={busy}>
            <FileCheck2 aria-hidden="true" /> Marcar como assinado
          </Button>
        </div>
      )}
      {c.status === 'SIGNED' && (
        <p className="text-sm">
          Assinado em {formatDateTime(c.signed_at)}.{' '}
          {c.signed_pdf_sha256 && (
            <Button
              size="xs"
              variant="link"
              onClick={() => void downloadPdf(pdfPath.signed(c.id), `${c.number}-assinado.pdf`)}
            >
              Baixar PDF assinado
            </Button>
          )}
        </p>
      )}

      {c.status !== 'CANCELLED' ? (
        <div className="grid gap-2 border-t border-border pt-4 sm:grid-cols-[1fr_auto] sm:items-end">
          <F id="ct-cancel" label="Motivo do cancelamento" value={reason} onChange={setReason} />
          <Button
            variant="outline"
            onClick={() => cancel.mutate()}
            disabled={busy || reason.trim().length < 3}
          >
            <Ban aria-hidden="true" /> Cancelar contrato
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Cancelado em {formatDateTime(c.cancelled_at)}: {c.cancel_reason}. As versões emitidas
          continuam guardadas.
        </p>
      )}
      <p role="status" aria-live="polite" className="min-h-5 text-sm font-medium text-danger">
        {err ? describeError(err) : null}
      </p>
    </div>
  );
}

function F({
  id,
  label,
  value,
  onChange,
  className,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  className?: string;
}) {
  return (
    <div className={`grid gap-1 ${className ?? ''}`}>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
