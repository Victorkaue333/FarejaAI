'use client';

import { useState } from 'react';
import { type UseMutationResult, useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { SectionCard } from '@/components/app/section-card';
import { QueryState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type CommercialCatalog, putCatalog } from '@/features/configuracoes/api/configuracoes';
import { settingsKeys, useCatalog } from '@/features/configuracoes/hooks/use-configuracoes';
import {
  CatalogSchema,
  firstIssue,
  slugify,
  toCatalogBody,
} from '@/features/configuracoes/lib/settings-lib';
import { describeError, isApiError } from '@/lib/api/errors';
import { clearDrafts, useDraft } from '@/lib/hooks/use-draft';
import {
  canAdmin,
  DraftNotice,
  Field,
  ReadOnlyNote,
  SaveStatus,
  SettingsLayout,
  useRole,
  useUnsaved,
  WhereItem,
  WherePanel,
} from './shared';

/** Catálogo comercial (FR-ADMIN-001): única fonte de preço, prazo, desconto e gratuidade para a IA. */
export function CatalogoSection() {
  const role = useRole();
  const query = useCatalog();
  const client = useQueryClient();
  // Fica aqui, fora do formulário que remonta a cada revisão: o "Catálogo salvo" continua na tela.
  const save = useMutation({
    mutationFn: putCatalog,
    onSuccess: (saved) => {
      // Antes do setQueryData: a revisão nova remonta o formulário e ele não pode achar o rascunho.
      clearDrafts(':catalogo');
      client.setQueryData(settingsKeys.catalog, saved);
    },
    onError: (e) => {
      if (isRevisionConflict(e)) void client.invalidateQueries({ queryKey: settingsKeys.catalog });
    },
  });
  return (
    <div className="grid gap-4">
      <ReadOnlyNote role={role} />
      <QueryState query={query}>
        {/* Revisão nova (salvou aqui, em outra aba ou o 409 recarregou) remonta o formulário: sem rascunho
            guardado ele mostra o servidor; com rascunho, o recupera e avisa da diferença. */}
        {(catalog) => (
          <CatalogForm
            key={catalog.revision ?? 0}
            catalog={catalog}
            editable={canAdmin(role)}
            save={save}
          />
        )}
      </QueryState>
    </div>
  );
}

interface ServiceDraft {
  service_id: string;
  name: string;
  price_text: string;
  lead_time_text: string;
  aliases: string;
}

const toDraft = (c: CommercialCatalog) => ({
  /** Revisão em que a edição começou; vai no PUT para o servidor recusar (409) se outra aba salvou antes. */
  rev: c.revision ?? 0,
  services: c.services.map<ServiceDraft>((s) => ({
    service_id: s.service_id,
    name: s.name,
    price_text: s.price_text ?? '',
    lead_time_text: s.lead_time_text ?? '',
    aliases: (s.aliases ?? []).join(', '),
  })),
  discountOn: Boolean(c.discount_policy),
  maxPercent: c.discount_policy ? String(c.discount_policy.max_percent) : '',
  condition: c.discount_policy?.condition ?? '',
  freeOffers: (c.free_offers ?? []).map((f) => f.description),
});

function CatalogForm({
  catalog,
  editable,
  save,
}: {
  catalog: CommercialCatalog;
  editable: boolean;
  save: UseMutationResult<CommercialCatalog, Error, CommercialCatalog>;
}) {
  const initial = toDraft(catalog);
  const current = initial.rev;
  const [d, setD, draft] = useDraft('catalogo', initial);
  const [error, setError] = useState<string | null>(null);
  const markSaved = useUnsaved('catalogo', d, draft.restored);
  const discard = () => {
    draft.clear();
    setD(initial);
  };
  const setService = (i: number, patch: Partial<ServiceDraft>) =>
    setD((x) => ({ ...x, services: x.services.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = CatalogSchema.safeParse({
      version: 2,
      services: d.services.map((s) => ({
        service_id: s.service_id.trim() || slugify(s.name),
        name: s.name,
        price_text: s.price_text,
        lead_time_text: s.lead_time_text,
        aliases: s.aliases
          .split(',')
          .map((a) => a.trim())
          .filter(Boolean),
      })),
      discount_policy: d.discountOn
        ? {
            max_percent: d.maxPercent.trim() === '' ? NaN : Number(d.maxPercent.replace(',', '.')),
            condition: d.condition,
          }
        : null,
      free_offers: d.freeOffers.map((description) => ({ description })),
    });
    setError(parsed.success ? null : firstIssue(parsed.error));
    if (parsed.success)
      save.mutate({ ...toCatalogBody(parsed.data), revision: d.rev }, { onSuccess: markSaved });
  };

  const ro = !editable;
  return (
    <SettingsLayout aside={<CatalogPanel services={d.services} />}>
      <form onSubmit={submit} noValidate className="grid gap-4">
        {editable && d.rev !== current ? (
          <div
            role="status"
            className="grid gap-2 rounded-md border border-border bg-tint-attention px-3 py-2 text-sm"
          >
            <p>
              O catálogo foi salvo em outra aba ou por outra pessoa (agora está na revisão {current}
              ; este formulário partiu da revisão {d.rev}). O que está aqui foi mantido.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" onClick={discard}>
                Carregar a revisão {current}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  save.reset();
                  setD((x) => ({ ...x, rev: current }));
                }}
              >
                Manter o meu e salvar por cima
              </Button>
            </div>
          </div>
        ) : (
          draft.restored && editable && <DraftNotice onDiscard={discard} />
        )}
        <SectionCard
          title="Serviços"
          description={`O que a IA pode oferecer, com preço e prazo escritos por vocês${catalog.revision ? ` · revisão ${catalog.revision}` : ''}`}
        >
          {d.services.length === 0 && (
            <p className="text-sm text-muted-foreground">Nenhum serviço cadastrado</p>
          )}
          <ul className="grid gap-3">
            {d.services.map((s, i) => {
              const id = `svc-${i}`;
              return (
                <li
                  key={i}
                  className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-2"
                >
                  <Field id={`${id}-name`} label={`Serviço ${i + 1}: nome`}>
                    <Input
                      id={`${id}-name`}
                      value={s.name}
                      maxLength={120}
                      readOnly={ro}
                      onChange={(e) => setService(i, { name: e.target.value })}
                    />
                  </Field>
                  <Field
                    id={`${id}-id`}
                    label="Identificador"
                    hint="Gerado do nome se ficar vazio."
                  >
                    <Input
                      id={`${id}-id`}
                      value={s.service_id}
                      maxLength={64}
                      readOnly={ro}
                      aria-describedby={`${id}-id-hint`}
                      onChange={(e) => setService(i, { service_id: e.target.value })}
                    />
                  </Field>
                  <Field
                    id={`${id}-price`}
                    label="Preço (texto)"
                    hint='Ex.: "R$ 1.500 ou 12x de R$ 125". Vazio: a equipe confirma.'
                  >
                    <Input
                      id={`${id}-price`}
                      value={s.price_text}
                      maxLength={200}
                      readOnly={ro}
                      aria-describedby={`${id}-price-hint`}
                      onChange={(e) => setService(i, { price_text: e.target.value })}
                    />
                  </Field>
                  <Field
                    id={`${id}-lead`}
                    label="Prazo"
                    hint='Ex.: "15 dias úteis". Nunca uma data.'
                  >
                    <Input
                      id={`${id}-lead`}
                      value={s.lead_time_text}
                      maxLength={120}
                      readOnly={ro}
                      aria-describedby={`${id}-lead-hint`}
                      onChange={(e) => setService(i, { lead_time_text: e.target.value })}
                    />
                  </Field>
                  <Field
                    id={`${id}-aliases`}
                    label="Outros nomes"
                    hint="Separados por vírgula (até 10)."
                    className="sm:col-span-2"
                  >
                    <Input
                      id={`${id}-aliases`}
                      value={s.aliases}
                      readOnly={ro}
                      aria-describedby={`${id}-aliases-hint`}
                      onChange={(e) => setService(i, { aliases: e.target.value })}
                    />
                  </Field>
                  {editable && (
                    <div className="sm:col-span-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setD((x) => ({ ...x, services: x.services.filter((_, j) => j !== i) }))
                        }
                      >
                        <Trash2 aria-hidden="true" /> Remover serviço {i + 1}
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {editable && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3"
              disabled={d.services.length >= 50}
              onClick={() =>
                setD((x) => ({
                  ...x,
                  services: [
                    ...x.services,
                    { service_id: '', name: '', price_text: '', lead_time_text: '', aliases: '' },
                  ],
                }))
              }
            >
              <Plus aria-hidden="true" /> Adicionar serviço
            </Button>
          )}
        </SectionCard>

        <SectionCard
          title="Desconto"
          description="Teto aprovado pelo dono e a condição obrigatória"
        >
          <div className="grid gap-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={d.discountOn}
                disabled={ro}
                onChange={(e) => setD((x) => ({ ...x, discountOn: e.target.checked }))}
              />
              Permitir desconto
            </label>
            {d.discountOn ? (
              <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
                <Field id="disc-max" label="Teto (%)">
                  <Input
                    id="disc-max"
                    inputMode="decimal"
                    value={d.maxPercent}
                    readOnly={ro}
                    onChange={(e) => setD((x) => ({ ...x, maxPercent: e.target.value }))}
                  />
                </Field>
                <Field id="disc-cond" label="Condição" hint='Ex.: "pagamento à vista".'>
                  <Input
                    id="disc-cond"
                    value={d.condition}
                    maxLength={200}
                    readOnly={ro}
                    aria-describedby="disc-cond-hint"
                    onChange={(e) => setD((x) => ({ ...x, condition: e.target.value }))}
                  />
                </Field>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                Sem desconto: a IA nunca oferece desconto.
              </p>
            )}
          </div>
        </SectionCard>

        <SectionCard
          title="Gratuidades"
          description="Só o que estiver aqui pode ser chamado de grátis"
        >
          <ul className="grid gap-2">
            {d.freeOffers.map((f, i) => (
              <li key={i} className="flex items-end gap-2">
                <Field id={`free-${i}`} label={`Gratuidade ${i + 1}`} className="flex-1">
                  <Input
                    id={`free-${i}`}
                    value={f}
                    maxLength={120}
                    readOnly={ro}
                    onChange={(e) =>
                      setD((x) => ({
                        ...x,
                        freeOffers: x.freeOffers.map((v, j) => (j === i ? e.target.value : v)),
                      }))
                    }
                  />
                </Field>
                {editable && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remover gratuidade ${i + 1}`}
                    onClick={() =>
                      setD((x) => ({ ...x, freeOffers: x.freeOffers.filter((_, j) => j !== i) }))
                    }
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {d.freeOffers.length === 0 && (
            <p className="text-sm text-muted-foreground">Nenhuma gratuidade autorizada</p>
          )}
          {editable && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3"
              disabled={d.freeOffers.length >= 20}
              onClick={() => setD((x) => ({ ...x, freeOffers: [...x.freeOffers, ''] }))}
            >
              <Plus aria-hidden="true" /> Adicionar gratuidade
            </Button>
          )}
        </SectionCard>

        {editable && (
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <Save aria-hidden="true" />
              )}
              Salvar catálogo
            </Button>
            <SaveStatus
              ok={save.isSuccess ? `Catálogo salvo (revisão ${save.data.revision ?? '—'}).` : null}
              error={
                error ??
                // O conflito já tem o aviso acima, com as duas saídas.
                (save.isError && !isRevisionConflict(save.error) ? describeError(save.error) : null)
              }
            />
          </div>
        )}
      </form>
    </SettingsLayout>
  );
}

const isRevisionConflict = (e: unknown) => isApiError(e) && e.code === 'CATALOG_REVISION_CONFLICT';

/** Como a IA enxerga o catálogo: os serviços (com o que estiver digitado agora) e a regra de falha fechada. */
function CatalogPanel({ services }: { services: ServiceDraft[] }) {
  const named = services.filter((s) => s.name.trim());
  return (
    <WherePanel>
      <WhereItem title="Conversas e rascunhos da IA">
        <p className="text-sm text-muted-foreground">
          A IA só cita preço, prazo, desconto e gratuidade escritos aqui
        </p>
        <p className="text-sm text-muted-foreground">
          Sem catálogo, a IA manda para revisão humana todo rascunho que cite serviço ou preço.
        </p>
      </WhereItem>
      <WhereItem title="Pacotes que a IA pode oferecer">
        {named.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum serviço com nome</p>
        ) : (
          <ul className="grid gap-2">
            {named.map((s, i) => (
              <li key={i} className="grid gap-1 rounded-lg border border-border p-3">
                <span className="text-sm font-semibold">{s.name}</span>
                <span className="text-sm font-medium tabular-nums">
                  {s.price_text.trim() || 'Preço: a equipe confirma'}
                </span>
                <span className="text-xs text-muted-foreground">
                  {s.lead_time_text.trim() ? `Prazo: ${s.lead_time_text}` : 'Sem prazo cadastrado'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </WhereItem>
    </WherePanel>
  );
}
