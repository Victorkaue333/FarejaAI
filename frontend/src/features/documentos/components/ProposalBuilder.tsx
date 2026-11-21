'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Check, Copy, Download, FilePlus2, Loader2, Plus, Send, Trash2 } from 'lucide-react';
import { QueryState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { describeError } from '@/lib/api/errors';
import { clearDrafts, useDraft } from '@/lib/hooks/use-draft';
import type { Lead } from '@/lib/api/provisional';
import {
  buildProposal,
  type CatalogOptions,
  downloadPdf,
  pdfPath,
  type Proposal,
  type ProposalLine,
  setProposalStatus,
} from '../api/documentos';
import { useCatalogOptions, useRefreshDocs } from '../hooks/use-documentos';
import { brl, parseReais, type Payment, paymentLabel, totals } from '../lib/documentos-lib';

interface Picked {
  includes: string;
  lead_time_text: string;
  quantity: number;
  price: string;
}
interface FreeItem {
  description: string;
  price: string;
}
type Method = Payment['method'];

/**
 * SCR-024 / FR-CRM-004: monta a proposta escolhendo pacotes do catálogo. Preço vem do catálogo; só item
 * livre (ou serviço sem valor único no catálogo) tem preço digitado pela pessoa. Desconto só com política.
 */
export function ProposalBuilder({
  lead,
  open,
  onOpenChange,
}: {
  lead: Lead;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const options = useCatalogOptions(open);
  const [formKey, setFormKey] = useState(0);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="font-heading">Montar proposta</DialogTitle>
          <DialogDescription>
            Escolha os pacotes do catálogo. O PDF sai com a marca e os dados de emissão da sua
            empresa (Configurações → Marca e documentos).
          </DialogDescription>
        </DialogHeader>
        {open && (
          <QueryState query={options}>
            {(o) => (
              <BuilderForm
                key={formKey}
                lead={lead}
                options={o}
                onClose={() => onOpenChange(false)}
                onDiscard={() => {
                  clearDrafts(draftScope(lead.id));
                  setFormKey((k) => k + 1);
                }}
              />
            )}
          </QueryState>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Rascunho da proposta por lead: fechar a janela, recarregar ou a sessão expirar não perde o que foi montado. */
const draftScope = (leadId: string) => `proposta:${leadId}:`;

function BuilderForm({
  lead,
  options,
  onClose,
  onDiscard,
}: {
  lead: Lead;
  options: CatalogOptions;
  onClose: () => void;
  onDiscard: () => void;
}) {
  const k = (field: string) => draftScope(lead.id) + field;
  const refresh = useRefreshDocs();
  const confirmed = lead.identity_source === 'confirmed' ? (lead.confirmed_name ?? '') : '';
  // ADR-04 (compl. 2): número copiado da Google não vira dado permanente do documento.
  const ownPhone = lead.contact_address_source && lead.contact_address_source !== 'GOOGLE_PLACES';
  const [client, setClient, clientDraft] = useDraft(k('client'), {
    name: confirmed,
    contact_name: '',
    phone: ownPhone ? (lead.phone ?? '') : '',
    email: '',
  });
  const [picked, setPicked, pickedDraft] = useDraft<Record<string, Picked>>(k('picked'), {});
  const [free, setFree, freeDraft] = useDraft<FreeItem[]>(k('free'), []);
  const [method, setMethod, methodDraft] = useDraft<Method>(k('method'), 'ENTRADA_SALDO');
  const [entry, setEntry, entryDraft] = useDraft(k('entry'), 50);
  const [parts, setParts, partsDraft] = useDraft(k('parts'), 3);
  const [discount, setDiscount, discountDraft] = useDraft(k('discount'), 0);
  const [validDays, setValidDays, validDraft] = useDraft(k('valid'), 15);
  const [notes, setNotes, notesDraft] = useDraft(k('notes'), '');
  const restored = [
    clientDraft,
    pickedDraft,
    freeDraft,
    methodDraft,
    entryDraft,
    partsDraft,
    discountDraft,
    validDraft,
    notesDraft,
  ].some((d) => d.restored);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Proposal | null>(null);

  const payment: Payment =
    method === 'A_VISTA'
      ? { method }
      : method === 'ENTRADA_SALDO'
        ? { method, entry_percent: entry }
        : { method, installments: parts };

  const lines: (ProposalLine | null)[] = [
    ...options.services
      .filter((s) => picked[s.service_id])
      .map((s) => {
        const p = picked[s.service_id]!;
        const price = s.unit_price_cents ?? parseReais(p.price);
        return price === null
          ? null
          : {
              service_id: s.service_id,
              description: s.name,
              includes: p.includes
                .split('\n')
                .map((x) => x.trim())
                .filter(Boolean),
              lead_time_text: p.lead_time_text.trim() || null,
              quantity: p.quantity,
              unit_price_cents: price,
              recurring: s.recurring,
            };
      }),
    ...free.map((f) => {
      const price = parseReais(f.price);
      return !f.description.trim() || price === null
        ? null
        : {
            service_id: null,
            description: f.description.trim(),
            includes: [],
            lead_time_text: null,
            quantity: 1,
            unit_price_cents: price,
            recurring: false,
          };
    }),
  ];
  const valid = lines.filter((l): l is ProposalLine => l !== null);
  const t = totals(valid, discount);

  const create = useMutation({
    mutationFn: () =>
      buildProposal(lead, {
        client: {
          name: client.name.trim() || null,
          contact_name: client.contact_name.trim() || null,
          phone: client.phone.trim() || null,
          email: client.email.trim() || null,
        },
        lines: valid,
        discount_percent: discount,
        payment,
        valid_days: validDays,
        notes: notes.trim() || null,
      }),
    onSuccess: (p) => {
      clearDrafts(draftScope(lead.id));
      setResult(p);
      void refresh();
    },
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const problem = !client.name.trim()
      ? 'Informe o nome do cliente (ou confirme o nome do lead).'
      : lines.length === 0
        ? 'Escolha ao menos um pacote ou adicione um item.'
        : lines.some((l) => l === null)
          ? 'Confira os itens: cada um precisa de descrição e valor em reais.'
          : null;
    setError(problem);
    if (!problem) create.mutate();
  };

  if (result) return <ProposalReady proposal={result} onClose={onClose} />;

  const toggle = (id: string, on: boolean) => {
    const s = options.services.find((x) => x.service_id === id)!;
    setPicked((cur) => {
      const next = { ...cur };
      if (on)
        next[id] = {
          includes: s.includes.join('\n'),
          lead_time_text: s.lead_time_text ?? '',
          quantity: 1,
          price: '',
        };
      else delete next[id];
      return next;
    });
  };

  return (
    <form onSubmit={submit} noValidate className="grid gap-5">
      {restored && (
        <p className="flex flex-wrap items-center gap-2 rounded-md bg-subtle px-3 py-2 text-sm">
          Rascunho recuperado: esta proposta ainda não foi gerada.
          <Button type="button" size="sm" variant="ghost" onClick={onDiscard}>
            Descartar rascunho
          </Button>
        </p>
      )}
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold">Cliente</legend>
        <TextField
          id="pb-client"
          label="Nome da empresa"
          value={client.name}
          onChange={(v) => setClient({ ...client, name: v })}
          hint={confirmed ? 'Nome confirmado do lead.' : 'Digite o nome confirmado com o cliente.'}
        />
        <TextField
          id="pb-contact"
          label="Contato (opcional)"
          value={client.contact_name}
          onChange={(v) => setClient({ ...client, contact_name: v })}
        />
        <TextField
          id="pb-phone"
          label="Telefone (opcional)"
          value={client.phone}
          onChange={(v) => setClient({ ...client, phone: v })}
        />
        <TextField
          id="pb-email"
          label="E-mail (opcional)"
          value={client.email}
          onChange={(v) => setClient({ ...client, email: v })}
        />
      </fieldset>

      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-semibold">Pacotes do catálogo</legend>
        {options.services.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Catálogo vazio: cadastre os serviços em Configurações → Catálogo comercial.
          </p>
        )}
        {options.services.map((s) => {
          const p = picked[s.service_id];
          const id = `pb-svc-${s.service_id}`;
          return (
            <div key={s.service_id} className="rounded-lg border border-border p-3">
              <div className="flex items-start gap-3">
                <Checkbox
                  id={id}
                  checked={Boolean(p)}
                  onCheckedChange={(v) => toggle(s.service_id, v === true)}
                  className="mt-0.5"
                />
                <label htmlFor={id} className="flex-1 cursor-pointer text-sm">
                  <span className="font-medium">{s.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {s.price_text ?? 'Preço a confirmar'} · {s.lead_time_text ?? 'prazo a combinar'}
                  </span>
                </label>
              </div>
              {p && (
                <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_10rem]">
                  <div className="grid gap-1">
                    <Label htmlFor={`${id}-inc`}>O que inclui (um item por linha)</Label>
                    <Textarea
                      id={`${id}-inc`}
                      rows={4}
                      value={p.includes}
                      onChange={(e) =>
                        setPicked({ ...picked, [s.service_id]: { ...p, includes: e.target.value } })
                      }
                    />
                  </div>
                  <div className="grid content-start gap-3">
                    <TextField
                      id={`${id}-lt`}
                      label="Prazo"
                      value={p.lead_time_text}
                      onChange={(v) =>
                        setPicked({ ...picked, [s.service_id]: { ...p, lead_time_text: v } })
                      }
                    />
                    {s.unit_price_cents === null ? (
                      <TextField
                        id={`${id}-price`}
                        label="Valor (R$)"
                        value={p.price}
                        inputMode="decimal"
                        onChange={(v) =>
                          setPicked({ ...picked, [s.service_id]: { ...p, price: v } })
                        }
                      />
                    ) : (
                      <p className="text-sm">
                        <span className="text-muted-foreground">Valor do catálogo</span>
                        <span className="tabular block font-medium">
                          {brl(s.unit_price_cents)}
                          {s.recurring && '/mês'}
                        </span>
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {free.map((f, i) => (
          <div
            key={i}
            className="grid items-end gap-3 rounded-lg border border-dashed border-border p-3 sm:grid-cols-[1fr_8rem_auto]"
          >
            <TextField
              id={`pb-free-${i}`}
              label="Item livre"
              value={f.description}
              onChange={(v) =>
                setFree(free.map((x, j) => (j === i ? { ...x, description: v } : x)))
              }
            />
            <TextField
              id={`pb-free-${i}-price`}
              label="Valor (R$)"
              value={f.price}
              inputMode="decimal"
              onChange={(v) => setFree(free.map((x, j) => (j === i ? { ...x, price: v } : x)))}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Remover item livre ${i + 1}`}
              onClick={() => setFree(free.filter((_, j) => j !== i))}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="justify-self-start"
          onClick={() => setFree([...free, { description: '', price: '' }])}
        >
          <Plus aria-hidden="true" /> Item livre (valor digitado)
        </Button>
      </fieldset>

      <fieldset className="grid gap-3 sm:grid-cols-3">
        <legend className="mb-2 text-sm font-semibold">Pagamento e validade</legend>
        <div className="grid gap-1">
          <Label htmlFor="pb-method">Forma de pagamento</Label>
          <Select value={method} onValueChange={(v) => setMethod(v as Method)}>
            <SelectTrigger id="pb-method" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ENTRADA_SALDO">Entrada + saldo na entrega</SelectItem>
              <SelectItem value="PARCELADO">Parcelado</SelectItem>
              <SelectItem value="A_VISTA">À vista</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {method === 'ENTRADA_SALDO' && (
          <NumberField
            id="pb-entry"
            label="Entrada (%)"
            value={entry}
            min={1}
            max={99}
            onChange={setEntry}
          />
        )}
        {method === 'PARCELADO' && (
          <NumberField
            id="pb-parts"
            label="Parcelas"
            value={parts}
            min={2}
            max={12}
            onChange={setParts}
          />
        )}
        <NumberField
          id="pb-valid"
          label="Validade (dias)"
          value={validDays}
          min={1}
          max={90}
          onChange={setValidDays}
        />
        {options.discount_policy ? (
          <NumberField
            id="pb-discount"
            label={`Desconto (%) — até ${options.discount_policy.max_percent}%`}
            hint={`Condição: ${options.discount_policy.condition}`}
            value={discount}
            min={0}
            max={options.discount_policy.max_percent}
            onChange={setDiscount}
          />
        ) : (
          <p className="text-xs text-muted-foreground sm:col-span-3">
            Sem política de desconto no catálogo: a proposta sai com o preço cheio.
          </p>
        )}
      </fieldset>

      <div className="grid gap-1">
        <Label htmlFor="pb-notes">Observações (opcional)</Label>
        <Textarea
          id="pb-notes"
          rows={2}
          maxLength={2000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>

      <div className="sticky -bottom-6 -mx-6 -mb-6 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-popover px-6 py-4">
        <div className="text-sm" aria-live="polite">
          <p className="tabular text-lg font-medium">Total {brl(t.total_cents)}</p>
          <p className="text-xs text-muted-foreground">
            {t.total_cents > 0 ? paymentLabel(t.total_cents, payment) : 'Escolha os pacotes'}
            {t.monthly_cents > 0 && ` · mensalidade ${brl(t.monthly_cents)}/mês`}
          </p>
          {(error || create.isError) && (
            <p role="alert" className="mt-1 text-xs font-medium text-danger">
              {error ?? describeError(create.error)}
            </p>
          )}
        </div>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : (
            <FilePlus2 aria-hidden="true" />
          )}
          Gerar proposta
        </Button>
      </div>
    </form>
  );
}

/** Proposta gerada: baixar PDF, copiar a mensagem do WhatsApp e marcar como enviada. */
export function ProposalReady({ proposal, onClose }: { proposal: Proposal; onClose?: () => void }) {
  const refresh = useRefreshDocs();
  const [p, setP] = useState(proposal);
  const [copied, setCopied] = useState(false);
  const download = useMutation({
    mutationFn: () => downloadPdf(pdfPath.proposal(p.id), `${p.number ?? 'proposta'}.pdf`),
  });
  const sent = useMutation({
    mutationFn: () => setProposalStatus(p.id, 'SENT'),
    onSuccess: (next) => {
      setP(next);
      download.reset();
      void refresh();
    },
  });
  const copy = async () => {
    await navigator.clipboard.writeText(p.whatsapp_message ?? '');
    setCopied(true);
  };
  return (
    <div className="grid gap-4">
      <div className="rounded-lg border border-border bg-subtle p-4">
        <p className="text-sm text-muted-foreground">Proposta gerada</p>
        <p className="font-heading text-xl font-semibold">{p.number}</p>
        <p className="tabular text-sm">
          {brl(p.details?.total_cents ?? Math.round(p.amount * 100))} · {p.details?.payment_label}
        </p>
      </div>
      {p.whatsapp_message && (
        <div className="grid gap-1">
          <Label htmlFor="pb-wa">Mensagem para o WhatsApp</Label>
          <Textarea id="pb-wa" readOnly rows={7} value={p.whatsapp_message} className="text-sm" />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => download.mutate()} disabled={download.isPending}>
          <Download aria-hidden="true" /> Baixar PDF
        </Button>
        <Button type="button" variant="outline" onClick={() => void copy()}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? 'Mensagem copiada' : 'Copiar mensagem para WhatsApp'}
        </Button>
        {p.status === 'DRAFT' && (
          <Button
            type="button"
            variant="outline"
            onClick={() => sent.mutate()}
            disabled={sent.isPending}
          >
            <Send aria-hidden="true" /> Marcar como enviada
          </Button>
        )}
        {onClose && (
          <Button type="button" variant="ghost" onClick={onClose}>
            Fechar
          </Button>
        )}
      </div>
      <p role="status" aria-live="polite" className="min-h-5 text-sm">
        {download.isError
          ? describeError(download.error)
          : sent.isError
            ? describeError(sent.error)
            : p.status === 'SENT'
              ? 'Marcada como enviada.'
              : 'Envie o PDF e a mensagem pelo WhatsApp e marque como enviada.'}
      </p>
    </div>
  );
}

function TextField({
  id,
  label,
  value,
  onChange,
  hint,
  inputMode,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode'];
}) {
  return (
    <div className="grid gap-1">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={value}
        inputMode={inputMode}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

function NumberField({
  id,
  label,
  value,
  min,
  max,
  onChange,
  hint,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  hint?: string;
}) {
  return (
    <div className="grid gap-1">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={value}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => onChange(Math.min(max, Math.max(min, Number(e.target.value) || min)))}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}
