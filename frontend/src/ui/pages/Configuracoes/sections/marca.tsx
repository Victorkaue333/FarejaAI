'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FileText, Loader2, Save } from 'lucide-react';
import { SectionCard } from '@/components/app/section-card';
import { QueryState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  type Brand,
  type BrandInput,
  putBrand,
  uploadLogo,
} from '@/features/documentos/api/documentos';
import { docKeys, useBrand } from '@/features/documentos/hooks/use-documentos';
import { describeError, isApiError } from '@/lib/api/errors';
import { useDraft } from '@/lib/hooks/use-draft';
import {
  canAdmin,
  describedBy,
  DraftNotice,
  Example,
  Field,
  ReadOnlyNote,
  SaveStatus,
  SettingsLayout,
  useRole,
  useUnsaved,
  WhereItem,
  WherePanel,
} from './shared';

/**
 * Marca e documentos (FR-ADMIN-004): logotipo e dados de emissão que saem nas propostas e contratos em PDF.
 * Tudo fica no banco da organização; nada vai para nuvem. Só owner/admin alteram.
 */
export function MarcaSection() {
  const role = useRole();
  const query = useBrand();
  const editable = canAdmin(role);
  return (
    <div className="grid gap-4">
      <ReadOnlyNote role={role} />
      <QueryState query={query}>
        {(brand) => <MarcaBody brand={brand} editable={editable} />}
      </QueryState>
    </div>
  );
}

const HEX = /^#[0-9A-Fa-f]{6}$/;
type BrandDraft = Record<string, string>;

/** O estado do formulário fica aqui para a prévia do cabeçalho acompanhar o que é digitado. */
function MarcaBody({ brand, editable }: { brand: Brand; editable: boolean }) {
  const initial: BrandDraft = Object.fromEntries(
    [...FIELDS.map((f) => f.key), 'primary_color' as const].map((k) => [k, brand[k] ?? '']),
  );
  const [form, setForm, draft] = useDraft('marca', initial);
  // Versão do servidor em que a edição começou (sobrevive à recarga junto do rascunho): vai no PUT.
  const [baseAt, setBaseAt] = useDraft<string | null>('marca:base', brand.updated_at);
  return (
    <SettingsLayout
      aside={
        <WherePanel>
          <WhereItem title="Cabeçalho das propostas e contratos em PDF">
            <Example label="Exemplo: prévia aproximada, o PDF final é gerado no servidor">
              <PdfHeaderPreview
                logo={brand.logo_data_url}
                form={form}
                fallbackColor={brand.primary_color}
              />
            </Example>
          </WhereItem>
          <WhereItem title="Contrato">
            <p className="text-sm text-muted-foreground">
              A razão social qualifica a parte contratada; a cidade é o foro padrão
            </p>
          </WhereItem>
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <FileText className="size-4 shrink-0" aria-hidden="true" />
            <span>
              Os documentos gerados ficam em{' '}
              <Link
                href="/documentos"
                className="font-medium text-link underline underline-offset-4"
              >
                Documentos
              </Link>
            </span>
          </p>
        </WherePanel>
      }
    >
      <LogoCard brand={brand} editable={editable} />
      <BrandForm
        brand={brand}
        editable={editable}
        form={form}
        setForm={setForm}
        draft={draft}
        baseAt={baseAt}
        setBaseAt={setBaseAt}
        onDiscard={() => {
          draft.clear();
          setForm(initial);
          setBaseAt(brand.updated_at);
        }}
      />
    </SettingsLayout>
  );
}

/**
 * Espelha `header()` de backend/src/modules/documents/pdf.ts: logo à esquerda, emissor e contatos à
 * direita, faixa de 3 px e título na cor principal. O papel do PDF é branco também no tema escuro.
 */
function PdfHeaderPreview({
  logo,
  form,
  fallbackColor,
}: {
  logo: string | null;
  form: BrandDraft;
  fallbackColor: string;
}) {
  const color = HEX.test(form.primary_color ?? '') ? form.primary_color : fallbackColor;
  const v = (k: string) => form[k]?.trim() || null;
  const issuer = v('trade_name') ?? v('legal_name') ?? 'Empresa (configure a marca)';
  const contact = [
    v('trade_name') && v('legal_name') !== v('trade_name') ? v('legal_name') : null,
    v('tax_id'),
    [v('city'), v('state')].filter(Boolean).join('/') || null,
    v('email'),
    v('whatsapp') && `WhatsApp ${v('whatsapp')}`,
    v('website'),
  ].filter(Boolean);
  return (
    <div className="grid gap-3 rounded-lg border border-border bg-paper p-4 text-paper-foreground shadow-card">
      <div className="flex items-start justify-between gap-3">
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- data URL do próprio backend
          <img src={logo} alt="" className="h-10 max-w-24 object-contain" />
        ) : (
          <span />
        )}
        <div className="min-w-0 text-right">
          <p className="text-sm font-semibold break-words">{issuer}</p>
          {contact.map((t, i) => (
            <p key={i} className="text-xs break-words text-paper-muted">
              {t}
            </p>
          ))}
        </div>
      </div>
      <div className="h-1 rounded-full" style={{ backgroundColor: color }} />
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-base font-semibold" style={{ color }}>
          Proposta comercial
        </p>
        <p className="text-xs font-medium tabular-nums">PROP-2026-0001</p>
      </div>
    </div>
  );
}

function LogoCard({ brand, editable }: { brand: Brand; editable: boolean }) {
  const client = useQueryClient();
  const upload = useMutation({
    mutationFn: uploadLogo,
    onSuccess: (b) => client.setQueryData(docKeys.brand, b),
  });
  return (
    <SectionCard
      title="Logotipo"
      description="PNG ou JPG, até 1 MB. Aparece no topo das propostas e contratos."
    >
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex h-20 w-40 items-center justify-center rounded-lg border border-dashed border-border bg-card p-2">
          {brand.logo_data_url ? (
            // eslint-disable-next-line @next/next/no-img-element -- data URL do próprio backend
            <img
              src={brand.logo_data_url}
              alt="Logotipo atual"
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <span className="text-xs text-muted-foreground">Sem logotipo</span>
          )}
        </div>
        {editable && (
          <div className="grid gap-2">
            <label htmlFor="brand-logo" className="text-sm font-medium">
              Enviar logotipo
            </label>
            <Input
              id="brand-logo"
              type="file"
              accept="image/png,image/jpeg"
              aria-describedby="brand-logo-status"
              disabled={upload.isPending}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) upload.mutate(f);
                e.target.value = '';
              }}
            />
            <p id="brand-logo-status" role="status" aria-live="polite" className="min-h-5 text-sm">
              {upload.isPending ? (
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Enviando…
                </span>
              ) : upload.isError ? (
                <span className="font-medium text-danger">{describeError(upload.error)}</span>
              ) : upload.isSuccess ? (
                'Logotipo salvo.'
              ) : null}
            </p>
          </div>
        )}
      </div>
    </SectionCard>
  );
}

const FIELDS: {
  key: Exclude<keyof BrandInput, 'expected_updated_at'>;
  label: string;
  hint?: string;
  type?: string;
  wide?: boolean;
}[] = [
  {
    key: 'trade_name',
    label: 'Nome fantasia',
    hint: 'Como a empresa aparece no topo dos documentos.',
  },
  {
    key: 'legal_name',
    label: 'Razão social (ou seu nome completo)',
    hint: 'Usada como parte CONTRATADA.',
  },
  { key: 'tax_id', label: 'CNPJ ou CPF (opcional)', hint: 'Só números ou com pontuação.' },
  { key: 'city', label: 'Cidade', hint: 'Também é o foro padrão dos contratos.' },
  { key: 'state', label: 'UF', hint: 'Duas letras, ex.: SP.' },
  { key: 'email', label: 'E-mail', type: 'email' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'website', label: 'Site', type: 'url', hint: 'Com https://' },
  { key: 'pix_key', label: 'Chave Pix (opcional)', hint: 'Sai na forma de pagamento.' },
];

function BrandForm({
  brand,
  editable,
  form,
  setForm,
  draft,
  baseAt,
  setBaseAt,
  onDiscard,
}: {
  brand: Brand;
  editable: boolean;
  form: BrandDraft;
  setForm: (next: BrandDraft) => void;
  draft: { restored: boolean; clear: () => void };
  baseAt: string | null;
  setBaseAt: (next: string | null) => void;
  onDiscard: () => void;
}) {
  const client = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const markSaved = useUnsaved('marca', form, draft.restored);
  const save = useMutation({
    mutationFn: (input: BrandInput) => putBrand(input),
    onSuccess: (b) => {
      client.setQueryData(docKeys.brand, b);
      setBaseAt(b.updated_at);
    },
    // Outra aba salvou antes: busca a versão atual para as duas saídas do aviso.
    onError: (e) => {
      if (isStale(e)) void client.invalidateQueries({ queryKey: docKeys.brand });
    },
  });
  const stale = isStale(save.error);
  const send = (expected: string | null) =>
    save.mutate({ ...form, expected_updated_at: expected } as BrandInput, {
      onSuccess: () => {
        draft.clear();
        markSaved();
      },
    });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const digits = form.tax_id!.replace(/\D/g, '');
    const problem =
      digits && digits.length !== 11 && digits.length !== 14
        ? 'CNPJ (14 dígitos) ou CPF (11 dígitos).'
        : form.state && !/^[A-Za-z]{2}$/.test(form.state)
          ? 'UF com duas letras.'
          : form.website && !/^https?:\/\//.test(form.website)
            ? 'Site começa com https://'
            : !HEX.test(form.primary_color!)
              ? 'Cor no formato #RRGGBB.'
              : null;
    setError(problem);
    if (!problem) send(baseAt);
  };
  return (
    <SectionCard
      title="Dados de emissão"
      description="Saem no cabeçalho das propostas e na qualificação do contratado no contrato"
    >
      <form onSubmit={submit} noValidate className="grid gap-4">
        {draft.restored && editable && <DraftNotice onDiscard={onDiscard} />}
        <div className="grid gap-4 sm:grid-cols-2">
          {FIELDS.map((f) => {
            const id = `brand-${f.key}`;
            return (
              <Field key={f.key} id={id} label={f.label} hint={f.hint}>
                <Input
                  id={id}
                  type={f.type ?? 'text'}
                  value={form[f.key]}
                  readOnly={!editable}
                  aria-describedby={describedBy(id, Boolean(f.hint))}
                  onChange={(e) => {
                    setForm({ ...form, [f.key]: e.target.value });
                    save.reset();
                  }}
                />
              </Field>
            );
          })}
          <Field id="brand-color" label="Cor principal" hint="Faixas e títulos dos PDFs.">
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label="Escolher cor principal"
                value={HEX.test(form.primary_color!) ? form.primary_color : brand.primary_color}
                disabled={!editable}
                onChange={(e) => setForm({ ...form, primary_color: e.target.value.toUpperCase() })}
                className="h-9 w-12 cursor-pointer rounded-md border border-border bg-transparent"
              />
              <Input
                id="brand-color"
                value={form.primary_color}
                readOnly={!editable}
                aria-describedby="brand-color-hint"
                onChange={(e) => setForm({ ...form, primary_color: e.target.value })}
                className="w-32 font-mono"
              />
            </div>
          </Field>
        </div>
        {editable && (
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <Save aria-hidden="true" />
              )}
              Salvar dados de emissão
            </Button>
            <SaveStatus
              ok={save.isSuccess ? 'Dados de emissão salvos.' : null}
              error={error ?? (save.isError && !stale ? describeError(save.error) : null)}
            />
          </div>
        )}
        {editable && stale && (
          <div role="alert" className="grid gap-3 rounded-md border border-border p-3 text-sm">
            <p>
              Os dados de emissão foram salvos em outra aba ou por outra pessoa depois que você
              começou a editar. O que você digitou continua aqui.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  save.reset();
                  onDiscard();
                }}
              >
                Carregar a versão salva
              </Button>
              <Button
                type="button"
                disabled={save.isPending}
                onClick={() => send(brand.updated_at)}
              >
                Manter o meu e salvar por cima
              </Button>
            </div>
          </div>
        )}
      </form>
    </SectionCard>
  );
}

const isStale = (e: unknown) => isApiError(e) && e.code === 'STALE_WRITE';
