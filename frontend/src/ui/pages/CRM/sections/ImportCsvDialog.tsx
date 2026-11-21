'use client';

import { useId, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FileUp, Loader2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { type CsvSource, importLeads, previewLeadImport } from '@/features/crm/api/lead-import';
import { newId } from '@/lib/api/client';
import {
  type ExclusionReason,
  LEAD_IMPORT_FIELDS,
  type LeadImportField,
  type LeadImportMapping,
  type LeadImportPreview,
  type LeadImportReport,
  type LeadImportReportRow,
} from '@/lib/api/contracts';
import { describeError } from '@/lib/api/errors';
import { formatNumber } from '@/lib/format';
import { useDraft } from '@/lib/hooks/use-draft';
import { exclusionReasonLabel } from '@/lib/labels';
import { cn } from '@/lib/utils';

const MAX_BYTES = 2 * 1024 * 1024;
const NONE = '__none__';

const FIELD_LABEL: Record<LeadImportField, string> = {
  name: 'Nome da empresa (obrigatório)',
  phone: 'Telefone / WhatsApp',
  address: 'Endereço',
  district: 'Bairro',
  city: 'Cidade',
  state: 'UF',
  category: 'Categoria / nicho',
  website: 'Site',
  instagram: 'Instagram',
  email: 'E-mail',
  cnpj: 'CNPJ',
  notes: 'Observação',
  place_id: 'Place ID (Google, só para deduplicar)',
};

const REASON_LABEL: Record<string, string> = {
  NAME_MISSING: 'sem nome da empresa',
  NO_CONTACT_OR_LOCATION: 'sem telefone, endereço, site, e-mail ou CNPJ',
  PHONE_INVALID: 'telefone inválido',
  CNPJ_INVALID: 'CNPJ inválido',
  EMAIL_INVALID: 'e-mail inválido',
  MATCH_DOMAIN_PHONE: 'mesmo site e telefone de um lead existente — confira antes',
  MATCH_NAME_ADDRESS: 'mesmo nome e endereço de um lead existente — confira antes',
  SUPPRESSED_CONTACT: 'contato pediu para não ser contatado',
  SUPPRESSED_COMPANY: 'empresa marcada como não contatar',
};
const OUTCOME_LABEL: Record<LeadImportReportRow['outcome'], string> = {
  duplicate: 'Duplicado',
  review: 'Revisão',
  suppressed: 'Suprimido',
  invalid: 'Inválido',
};

export function reasonText(r: LeadImportReportRow) {
  if (r.reason === 'DUPLICATE_IN_FILE') return `repete a linha ${r.first_line ?? '?'} do arquivo`;
  const exclusion = exclusionReasonLabel[r.reason as ExclusionReason];
  return REASON_LABEL[r.reason] ?? (exclusion ? `já no CRM: ${exclusion}` : r.reason);
}

const fmtSize = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : `${formatNumber(Math.round(bytes / 1024))} KB`;

/**
 * FR-LEAD-006: importar planilha CSV para o CRM em 3 passos — arquivo (botão, arrastar e soltar ou
 * colar), mapeamento de colunas com amostra e relatório. O parse é no backend; importar não cria
 * permissão de contato.
 */
export function ImportCsvDialog() {
  const queryClient = useQueryClient();
  const ids = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  // Texto colado sobrevive a fechar o diálogo, recarregar e sessão expirada; some depois de importar.
  const [text, setText] = useDraft('csv-import', '');
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<LeadImportPreview | null>(null);
  const [mapping, setMapping] = useState<LeadImportMapping>({});
  const [segment, setSegment] = useState('');
  const [mappingError, setMappingError] = useState<string | null>(null);
  const [report, setReport] = useState<LeadImportReport | null>(null);
  // Uma chave por tentativa de importação: repetir o clique (ou um retry) não duplica.
  const idemKey = useRef(newId());

  const source = (): CsvSource | null => (file ? { file } : text.trim() ? { text } : null);

  const previewMutation = useMutation({
    mutationFn: (s: CsvSource) => previewLeadImport(s),
    onSuccess: (p) => {
      setPreview(p);
      setMapping(p.suggested_mapping);
      setMappingError(null);
      idemKey.current = newId();
    },
  });
  const importMutation = useMutation({
    mutationFn: (vars: { source: CsvSource; mapping: LeadImportMapping; segment: string }) =>
      importLeads(vars.source, vars.mapping, vars.segment, idemKey.current),
    onSuccess: (r) => {
      setReport(r);
      setText('');
      void queryClient.invalidateQueries({ queryKey: ['crm'] });
    },
  });

  /** `keepText`: fechar antes de importar guarda o que foi colado (o arquivo escolhido não é guardado). */
  function reset(keepText = false) {
    setFile(null);
    if (!keepText) setText('');
    setSourceError(null);
    setPreview(null);
    setMapping({});
    setSegment('');
    setMappingError(null);
    setReport(null);
    previewMutation.reset();
    importMutation.reset();
    if (fileInput.current) fileInput.current.value = '';
  }

  function pick(f: File | undefined) {
    if (!f) return;
    if (f.size > MAX_BYTES) {
      setFile(null);
      setSourceError(`O arquivo ${f.name} tem ${fmtSize(f.size)}; o limite é 2 MB.`);
      return;
    }
    setFile(f);
    setText('');
    setSourceError(null);
  }

  function submitSource() {
    const s = source();
    if (!s) {
      setSourceError('Escolha um arquivo CSV ou cole o conteúdo da planilha.');
      return;
    }
    if ('text' in s && new Blob([s.text]).size > MAX_BYTES) {
      setSourceError('O texto colado passa de 2 MB.');
      return;
    }
    previewMutation.mutate(s);
  }

  function submitMapping() {
    const s = source();
    if (mapping.name == null) {
      setMappingError('Escolha a coluna com o nome da empresa.');
      return;
    }
    if (!s) return;
    importMutation.mutate({ source: s, mapping, segment });
  }

  const step = report ? 3 : preview ? 2 : 1;
  const sourceHelp = `${ids}-source-help`;
  const mappingHelp = `${ids}-mapping-help`;
  const columnName = (i: number | null | undefined) =>
    i == null ? null : (preview?.columns[i]?.name ?? `Coluna ${i + 1}`);

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <FileUp aria-hidden="true" />
        Importar CSV
      </Button>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) reset(true);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Importar leads de CSV</DialogTitle>
            <DialogDescription>
              Passo {step} de 3 —{' '}
              {step === 1
                ? 'envie a planilha'
                : step === 2
                  ? 'confira o mapeamento das colunas'
                  : 'resultado'}
            </DialogDescription>
          </DialogHeader>

          {step === 1 && (
            <div className="flex min-w-0 flex-col gap-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  pick(e.dataTransfer.files[0]);
                }}
                data-testid="csv-dropzone"
                className={cn(
                  'flex flex-col items-center gap-2 rounded-lg border-2 border-dashed border-border p-6 text-center',
                  dragging && 'border-primary bg-accent',
                )}
              >
                <Upload className="size-6 text-muted-foreground" aria-hidden="true" />
                <p className="text-sm text-muted-foreground">
                  Arraste o arquivo .csv para cá (até 2 MB e 5.000 linhas) ou
                </p>
                <input
                  ref={fileInput}
                  id={`${ids}-file`}
                  type="file"
                  accept=".csv,text/csv,text/plain"
                  className="sr-only"
                  tabIndex={-1}
                  aria-label="Arquivo CSV"
                  onChange={(e) => pick(e.target.files?.[0])}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-describedby={sourceHelp}
                  onClick={() => fileInput.current?.click()}
                >
                  Escolher arquivo
                </Button>
                <p aria-live="polite" className="max-w-full text-sm font-medium break-all">
                  {file ? `Arquivo recebido: ${file.name} (${fmtSize(file.size)})` : ''}
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${ids}-text`}>Ou cole aqui o conteúdo da planilha</Label>
                <Textarea
                  id={`${ids}-text`}
                  value={text}
                  rows={5}
                  className="max-h-48 font-mono text-xs"
                  placeholder={'Nome;Telefone;Cidade\nPadaria Exemplo;(11) 90000-0000;São Paulo'}
                  aria-invalid={!!sourceError}
                  aria-describedby={sourceHelp}
                  onChange={(e) => {
                    setText(e.target.value);
                    if (e.target.value) {
                      setFile(null);
                      if (fileInput.current) fileInput.current.value = '';
                    }
                    setSourceError(null);
                  }}
                />
              </div>
              <div id={sourceHelp} aria-live="polite" className="text-xs">
                {sourceError ? (
                  <p className="text-danger">{sourceError}</p>
                ) : previewMutation.isError ? (
                  <p className="text-danger">{describeError(previewMutation.error)}</p>
                ) : (
                  <p className="text-muted-foreground">
                    Vírgula, ponto e vírgula ou tab; UTF-8 ou Windows-1252 (Excel). O arquivo não é
                    guardado.
                  </p>
                )}
              </div>
              <DialogFooter>
                <Button onClick={submitSource} disabled={previewMutation.isPending}>
                  {previewMutation.isPending && (
                    <Loader2 className="animate-spin" aria-hidden="true" />
                  )}
                  Continuar
                </Button>
              </DialogFooter>
            </div>
          )}

          {step === 2 && preview && (
            <div className="flex min-w-0 flex-col gap-4">
              <p className="text-sm text-muted-foreground">
                {formatNumber(preview.total_rows)} linhas · separador{' '}
                {preview.delimiter === 'tab' ? 'tab' : `"${preview.delimiter}"`} ·{' '}
                {preview.encoding === 'utf-8' ? 'UTF-8' : 'Windows-1252'} ·{' '}
                {preview.has_header ? 'com cabeçalho' : 'sem cabeçalho'}
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {LEAD_IMPORT_FIELDS.map((field) => {
                  const id = `${ids}-map-${field}`;
                  const value = mapping[field];
                  return (
                    <div key={field} className="flex min-w-0 flex-col gap-2">
                      <Label htmlFor={id}>{FIELD_LABEL[field]}</Label>
                      <Select
                        value={value == null ? NONE : String(value)}
                        onValueChange={(v) => {
                          setMapping((m) => ({ ...m, [field]: v === NONE ? null : Number(v) }));
                          if (field === 'name') setMappingError(null);
                        }}
                      >
                        <SelectTrigger
                          id={id}
                          className="w-full min-w-0"
                          aria-invalid={field === 'name' && !!mappingError}
                          aria-describedby={field === 'name' ? mappingHelp : undefined}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NONE}>Não importar</SelectItem>
                          {preview.columns.map((c) => (
                            <SelectItem key={c.index} value={String(c.index)}>
                              {c.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  );
                })}
                <div className="flex min-w-0 flex-col gap-2">
                  <Label htmlFor={`${ids}-segment`}>Segmento padrão (opcional)</Label>
                  <Input
                    id={`${ids}-segment`}
                    maxLength={40}
                    value={segment}
                    placeholder="ex.: sem site"
                    onChange={(e) => setSegment(e.target.value)}
                  />
                </div>
              </div>

              <section aria-labelledby={`${ids}-sample`} className="min-w-0">
                <h3 id={`${ids}-sample`} className="text-sm font-medium">
                  Amostra com este mapeamento
                </h3>
                <ul className="mt-2 flex flex-col gap-1 text-sm">
                  {preview.sample_rows.slice(0, 5).map((r) => {
                    const cell = (f: LeadImportField) => {
                      const i = mapping[f];
                      return i == null ? '' : (r.cells[i] ?? '');
                    };
                    const rest = [cell('phone'), cell('city') || cell('address'), cell('category')]
                      .filter(Boolean)
                      .join(' · ');
                    return (
                      <li
                        key={r.line}
                        className="min-w-0 rounded-md border border-border px-3 py-2"
                      >
                        <span className="text-xs text-muted-foreground">Linha {r.line}: </span>
                        <span className="font-medium break-words">
                          {cell('name') || '(sem nome)'}
                        </span>
                        {rest && (
                          <span className="block break-words text-muted-foreground">{rest}</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-2 text-xs text-muted-foreground">
                  Nome vem de “{columnName(mapping.name) ?? '—'}”. Importar não autoriza contato: os
                  leads entram como Novo lead.
                </p>
              </section>

              <div id={mappingHelp} aria-live="polite" className="text-xs">
                {mappingError ? (
                  <p className="text-danger">{mappingError}</p>
                ) : importMutation.isError ? (
                  <p className="text-danger">{describeError(importMutation.error)}</p>
                ) : null}
              </div>
              <DialogFooter>
                <Button variant="ghost" onClick={() => setPreview(null)}>
                  Voltar
                </Button>
                <Button onClick={submitMapping} disabled={importMutation.isPending}>
                  {importMutation.isPending && (
                    <Loader2 className="animate-spin" aria-hidden="true" />
                  )}
                  Importar {formatNumber(preview.total_rows)} linhas
                </Button>
              </DialogFooter>
            </div>
          )}

          {step === 3 && report && <ImportResult report={report} />}
          {step === 3 && (
            <DialogFooter>
              <Button variant="ghost" onClick={() => reset()}>
                Importar outro arquivo
              </Button>
              <Button
                onClick={() => {
                  setOpen(false);
                  reset();
                }}
              >
                Concluir
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ImportResult({ report }: { report: LeadImportReport }) {
  const c = report.counts;
  const tiles: [string, number][] = [
    ['Criados', c.created],
    ['Duplicados', c.duplicates],
    ['Em revisão', c.review],
    ['Suprimidos', c.suppressed],
    ['Inválidos', c.invalid],
  ];
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div role="status" className="text-sm">
        {report.replayed
          ? 'Este arquivo já tinha sido importado; nada foi criado de novo. Resultado da importação original:'
          : `${formatNumber(c.created)} de ${formatNumber(report.total_rows)} linhas viraram leads novos.`}
      </div>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {tiles.map(([label, n]) => (
          <div key={label} className="rounded-md border border-border p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="tabular text-xl font-medium">{formatNumber(n)}</dd>
          </div>
        ))}
      </dl>
      {report.rows.length > 0 && (
        <section aria-label="Linhas não importadas" className="min-w-0">
          <h3 className="text-sm font-medium">Linhas não importadas</h3>
          <ul className="mt-2 flex max-h-60 flex-col gap-1 overflow-y-auto text-sm">
            {report.rows.map((r) => (
              <li key={r.line} className="rounded-md border border-border px-3 py-2 break-words">
                <span className="font-medium">Linha {r.line}</span> — {OUTCOME_LABEL[r.outcome]}:{' '}
                {reasonText(r)}
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="text-xs text-muted-foreground">
        Os leads entram como Novo lead. Contato continua exigindo permissão registrada e o status
        Contato permitido.
      </p>
    </div>
  );
}
