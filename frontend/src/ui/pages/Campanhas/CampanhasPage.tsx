'use client';

import { Suspense, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CalendarClock,
  Check,
  CheckCheck,
  Copy,
  ExternalLink,
  Eye,
  Loader2,
  Megaphone,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { PageHeader } from '@/components/app/page-header';
import { SectionCard } from '@/components/app/section-card';
import { EmptyState, LoadingSkeleton, QueryState } from '@/components/app/states';
import { Pill, type Tone } from '@/components/app/status-badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { atLeast } from '@/features/agente/lib/permissions';
import { useSession } from '@/features/auth/hooks/use-session';
import {
  approveCampaign,
  type Campaign,
  type CampaignConfig,
  type CampaignDetail,
  type CampaignLead,
  type CampaignSelection,
  createCampaign,
  getCampaign,
  listCampaigns,
  markManualSent,
  previewCampaign,
  requestDrafts,
  scheduleCampaign,
  type SelectableStatus,
  setCampaignPaused,
  updateCampaignLead,
  type WebsiteFilter,
} from '@/features/campanhas/api/campanhas';
import {
  DEFAULT_CONFIG,
  DEFAULT_JUSTIFICATION,
  exclusionLabel,
  failureLabel,
  fmtWindows,
  FormSchema,
  gapLabel,
  isBlocked,
  isRestorable,
  JUSTIFICATION_MIN,
  noteLabel,
  parseNiches,
  parseWindows,
  pauseLabel,
  waLink,
  campaignScope,
  loadLeadSelection,
  parseLeadIds,
  type LeadSelection,
} from '@/features/campanhas/lib/campanhas-lib';
import { describeError } from '@/lib/api/errors';
import { leadStatusLabel } from '@/lib/labels';
import { FollowupsSection } from './FollowupsSection';

const keys = { list: ['campaigns'] as const, detail: (id: string) => ['campaigns', id] as const };

const statusInfo: Record<Campaign['status'], [Tone, string]> = {
  DRAFT: ['muted', 'Rascunho'],
  APPROVED: ['info', 'Aprovada'],
  SCHEDULED: ['progress', 'Agendada'],
  RUNNING: ['success', 'Enviando'],
  COMPLETED: ['neutral', 'Concluída'],
  CANCELLED: ['muted', 'Cancelada'],
};
const leadInfo: Record<CampaignLead['status'], [Tone, string]> = {
  PENDING_DRAFT: ['muted', 'Gerando texto'],
  DRAFTED: ['attention', 'Para revisar'],
  APPROVED: ['info', 'Aprovado'],
  REJECTED: ['muted', 'Descartado'],
  SENT: ['success', 'Enviado'],
  FAILED: ['danger', 'Não enviado'],
};
const SELECTABLE: SelectableStatus[] = ['NEW', 'RESEARCHED', 'QUALIFIED', 'CONTACT_ALLOWED'];
const WEBSITE: Record<WebsiteFilter, string> = {
  ANY: 'Qualquer',
  NO_WEBSITE: 'Sem site',
  SOCIAL_ONLY: 'Só rede social',
  NO_SITE_OR_SOCIAL: 'Sem site ou só rede social',
};

function useRole() {
  const role = useSession().data?.role;
  return {
    canEdit: Boolean(role && atLeast(role, 'sales')),
    canAdmin: Boolean(role && atLeast(role, 'admin')),
  };
}

/** Campanhas (SCR-023; FR-CAMP-001..003): lista, criação com prévia, revisão, aprovação, painel do dia. */
export function CampanhasPage() {
  return (
    <>
      <PageHeader
        title="Campanhas"
        description="Lote diário por nicho, rascunhos pela IA local, sua aprovação e envio um por vez dentro das janelas"
      />
      <Suspense fallback={<LoadingSkeleton rows={6} />}>
        <CampanhasRouter />
      </Suspense>
    </>
  );
}

function CampanhasRouter() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname() ?? '/campanhas';
  const id = params?.get('id');
  // ?leads=a,b,c (Prospecção, CRM ou conversa): abre "Nova campanha" já com essa lista.
  const leadIds = parseLeadIds(params?.get('leads'));
  const open = (next: string | null) =>
    router.push(next ? `${pathname}?id=${next}` : pathname, { scroll: false });
  return id ? (
    <CampaignView id={id} onBack={() => open(null)} />
  ) : (
    <CampaignList key={leadIds.join(',')} onOpen={open} initialLeadIds={leadIds} />
  );
}

// --- lista ---

function CampaignList({
  onOpen,
  initialLeadIds = [],
}: {
  onOpen: (id: string) => void;
  initialLeadIds?: string[];
}) {
  const query = useQuery({ queryKey: keys.list, queryFn: listCampaigns });
  const { canEdit } = useRole();
  const [creating, setCreating] = useState(initialLeadIds.length > 0);
  return (
    <SectionCard
      title="Suas campanhas"
      description="Cada campanha guarda filtros e limites; o lote é gerado a cada dia"
      icon={Megaphone}
      action={
        canEdit && (
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" /> Nova campanha
          </Button>
        )
      }
    >
      <QueryState
        query={query}
        isEmpty={(d) => d.items.length === 0}
        empty={
          <EmptyState
            title="Nenhuma campanha ainda"
            description="Crie uma campanha com 4 ou 5 nichos: o Fareja escolhe os melhores leads de cada um"
          />
        }
      >
        {(d) => (
          <ul className="divide-y divide-border">
            {d.items.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-medium">{c.name}</p>
                  <p className="text-sm text-muted-foreground">
                    {campaignScope(c.filters)} · {c.daily_cap}/dia · {fmtWindows(c.send_windows)}
                    {c.send_mode === 'MANUAL' ? ' · envio manual' : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <CampaignPills c={c} />
                  <Button variant="outline" size="sm" onClick={() => onOpen(c.id)}>
                    Abrir
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      {creating && (
        <CreateDialog
          onClose={() => setCreating(false)}
          onCreated={onOpen}
          initialLeadIds={initialLeadIds}
        />
      )}
    </SectionCard>
  );
}

function CampaignPills({ c }: { c: Campaign }) {
  const [tone, label] = statusInfo[c.status];
  return (
    <>
      <Pill tone={tone}>{label}</Pill>
      {c.paused && (
        <Pill tone="attention" icon={Pause}>
          Pausada
        </Pill>
      )}
      <span className="text-xs text-muted-foreground">
        {c.channel === 'WHATSAPP' ? 'WhatsApp' : 'Simulado'}
      </span>
    </>
  );
}

// --- criação com prévia ---

function CreateDialog({
  onClose,
  onCreated,
  initialLeadIds = [],
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
  initialLeadIds?: string[];
}) {
  const client = useQueryClient();
  // Lista explícita (seleção da Prospecção/CRM) ou filtros por nicho.
  const [leadIds, setLeadIds] = useState<string[]>(initialLeadIds);
  // Diálogo só existe no cliente (aberto por clique ou por ?leads=): lê o armazenamento direto.
  const [stored] = useState<LeadSelection | null>(loadLeadSelection);
  const listMode = leadIds.length > 0;
  const [name, setName] = useState(
    initialLeadIds.length
      ? `Seleção da Prospecção — ${new Date().toLocaleDateString('pt-BR')}`
      : '',
  );
  const [niches, setNiches] = useState('');
  const [city, setCity] = useState('');
  const [statuses, setStatuses] = useState<SelectableStatus[]>(DEFAULT_CONFIG.filters.statuses);
  const [website, setWebsite] = useState<WebsiteFilter>('ANY');
  const [minScore, setMinScore] = useState('0');
  const [perNiche, setPerNiche] = useState('5');
  const [cap, setCap] = useState('20');
  const [windows, setWindows] = useState('09:00-12:00, 14:00-18:00');
  const [interval, setIntervalMin] = useState('3');
  const [mode, setMode] = useState<'AUTO' | 'MANUAL'>('AUTO');
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<CampaignSelection | null>(null);

  const build = (): CampaignConfig | null => {
    const parsed = FormSchema.safeParse({
      name,
      // lista explícita não usa nichos (o schema só exige um valor para validar o resto)
      niches: listMode ? ['lista'] : parseNiches(niches),
      windows: parseWindows(windows),
      per_niche_limit: Number(perNiche),
      daily_cap: Number(cap),
      min_interval_minutes: Number(interval),
      min_score: Number(minScore),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]!.message);
      return null;
    }
    if (statuses.length === 0) {
      setError('Escolha ao menos um status de lead.');
      return null;
    }
    setError(null);
    const p = parsed.data;
    return {
      ...DEFAULT_CONFIG,
      name: p.name,
      filters: {
        ...(listMode ? { lead_ids: leadIds } : { niches: p.niches }),
        ...(city.trim() && !listMode ? { city: city.trim() } : {}),
        statuses,
        website,
        min_score: p.min_score,
      },
      per_niche_limit: p.per_niche_limit,
      daily_cap: p.daily_cap,
      send_windows: p.windows!,
      min_interval_seconds: Math.round(p.min_interval_minutes * 60),
      send_mode: mode,
    };
  };
  const previewM = useMutation({ mutationFn: previewCampaign, onSuccess: setPreview });
  const createM = useMutation({
    mutationFn: createCampaign,
    onSuccess: (c) => {
      void client.invalidateQueries({ queryKey: keys.list });
      onClose();
      onCreated(c.id);
    },
  });
  const failure = previewM.error ?? createM.error;
  const num = (
    id: string,
    label: string,
    value: string,
    set: (v: string) => void,
    hint?: string,
  ) => (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        inputMode="numeric"
        value={value}
        onChange={(e) => set(e.target.value)}
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Nova campanha diária</DialogTitle>
          <DialogDescription>
            Filtros e limites ficam salvos. Nada é enviado sem a sua aprovação de cada mensagem.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const cfg = build();
            if (cfg) createM.mutate(cfg);
          }}
        >
          <div className="flex flex-col gap-2 sm:col-span-2">
            <Label htmlFor="cmp-name">Nome</Label>
            <Input
              id="cmp-name"
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
              placeholder="Sites — Campinas"
            />
          </div>
          <LeadListOrigin
            leadIds={leadIds}
            stored={stored}
            onUse={(ids) => {
              setLeadIds(ids);
              setPreview(null);
            }}
          />
          {!listMode && (
            <div className="flex flex-col gap-2 sm:col-span-2">
              <Label htmlFor="cmp-niches">Nichos</Label>
              <Textarea
                id="cmp-niches"
                value={niches}
                onChange={(e) => setNiches(e.target.value)}
                aria-describedby="cmp-niches-hint"
                placeholder="Padarias, Barbearias, Pet shops, Oficinas, Clínicas"
              />
              <p id="cmp-niches-hint" className="text-xs text-muted-foreground">
                Separados por vírgula. Vale o segmento da busca que trouxe o lead ou uma etiqueta do
                CRM.
              </p>
            </div>
          )}
          {!listMode && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="cmp-city">Cidade (opcional)</Label>
              <Input id="cmp-city" value={city} onChange={(e) => setCity(e.target.value)} />
            </div>
          )}
          <div className="flex flex-col gap-2">
            <Label htmlFor="cmp-website">Presença digital</Label>
            <Select value={website} onValueChange={(v) => setWebsite(v as WebsiteFilter)}>
              <SelectTrigger id="cmp-website">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(WEBSITE).map(([v, l]) => (
                  <SelectItem key={v} value={v}>
                    {l}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <fieldset className="flex flex-col gap-2 sm:col-span-2">
            <legend className="mb-1 text-sm font-medium">Status do lead</legend>
            <div className="flex flex-wrap gap-4">
              {SELECTABLE.map((s) => (
                <Label key={s} className="font-normal">
                  <Checkbox
                    checked={statuses.includes(s)}
                    onCheckedChange={(c) =>
                      setStatuses((cur) => (c ? [...cur, s] : cur.filter((x) => x !== s)))
                    }
                  />
                  {leadStatusLabel[s]}
                </Label>
              ))}
            </div>
          </fieldset>
          {!listMode &&
            num(
              'cmp-per-niche',
              'Leads por nicho',
              perNiche,
              setPerNiche,
              'Os melhores pelo score.',
            )}
          {num('cmp-score', 'Score mínimo', minScore, setMinScore)}
          {num('cmp-cap', 'Teto por dia', cap, setCap, 'Dividido entre as janelas.')}
          {num('cmp-interval', 'Intervalo entre envios (min)', interval, setIntervalMin)}
          <div className="flex flex-col gap-2">
            <Label htmlFor="cmp-windows">Janelas de envio (horário de Brasília)</Label>
            <Input id="cmp-windows" value={windows} onChange={(e) => setWindows(e.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="cmp-mode">Envio</Label>
            <Select value={mode} onValueChange={(v) => setMode(v as 'AUTO' | 'MANUAL')}>
              <SelectTrigger id="cmp-mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="AUTO">Automático (um por vez, pelo número conectado)</SelectItem>
                <SelectItem value="MANUAL">Manual (eu copio e mando pelo app)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <p
            role="status"
            aria-live="polite"
            className="min-h-5 text-sm font-medium text-danger sm:col-span-2"
          >
            {error ?? (failure ? describeError(failure) : null)}
          </p>
          {preview && <PreviewList preview={preview} />}
          <DialogFooter className="sm:col-span-2">
            <Button
              type="button"
              variant="outline"
              disabled={previewM.isPending}
              onClick={() => {
                const cfg = build();
                if (cfg) previewM.mutate(cfg);
              }}
            >
              {previewM.isPending ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <Eye aria-hidden="true" />
              )}
              {listMode ? 'Conferir quem entra' : 'Ver lista do dia'}
            </Button>
            <Button type="submit" disabled={createM.isPending}>
              {createM.isPending ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <Check aria-hidden="true" />
              )}
              Criar campanha
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Origem da lista: seleção trazida (Prospecção/CRM) ou atalho para a última seleção guardada. */
function LeadListOrigin({
  leadIds,
  stored,
  onUse,
}: {
  leadIds: string[];
  stored: LeadSelection | null;
  onUse: (ids: string[]) => void;
}) {
  if (leadIds.length > 0)
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-tint-primary p-3 text-sm sm:col-span-2">
        <p>
          <span className="font-medium">
            {leadIds.length} {leadIds.length === 1 ? 'lead escolhido' : 'leads escolhidos'}
          </span>{' '}
          entram direto, menos quem não pode receber contato (opt-out, não contatar, cliente,
          conversa com humano, sem celular válido). Confira em “Conferir quem entra”.
        </p>
        <Button type="button" size="sm" variant="ghost" onClick={() => onUse([])}>
          Usar filtros por nicho
        </Button>
      </div>
    );
  if (!stored) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-border p-3 text-sm sm:col-span-2">
      <p>
        Última seleção da Prospecção:{' '}
        <span className="font-medium">
          {stored.lead_ids.length} {stored.lead_ids.length === 1 ? 'empresa' : 'empresas'}
        </span>
      </p>
      <Button type="button" size="sm" variant="outline" onClick={() => onUse(stored.lead_ids)}>
        Usar a última seleção da Prospecção
      </Button>
    </div>
  );
}

function PreviewList({ preview }: { preview: CampaignSelection }) {
  const excluded = Object.entries(preview.excluded).filter(([, n]) => n);
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-subtle p-3 sm:col-span-2">
      <p className="text-sm font-medium">Prévia de hoje</p>
      {preview.niches.map((n) => (
        <div key={n.niche}>
          <p className="text-sm font-medium">
            {n.niche} <span className="text-muted-foreground">({n.leads.length})</span>
          </p>
          {n.leads.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum lead elegível neste nicho</p>
          ) : (
            <ul className="text-sm">
              {n.leads.map((l) => (
                <li key={l.lead_id}>
                  {l.company_name ?? 'Lead sem nome'} · score {l.score ?? '—'}
                  {l.gaps.length ? ` · ${l.gaps.map((g) => gapLabel[g]).join(', ')}` : ''}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
      {preview.excluded_leads ? (
        <ExcludedLeads items={preview.excluded_leads} />
      ) : (
        excluded.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Fora da lista: {excluded.map(([k, n]) => `${n} ${exclusionLabel[k] ?? k}`).join(' · ')}
          </p>
        )
      )}
    </div>
  );
}

/** Lista explícita: quem ficou de fora, um a um, com o motivo. */
function ExcludedLeads({ items }: { items: NonNullable<CampaignSelection['excluded_leads']> }) {
  if (items.length === 0) return null;
  return (
    <div className="text-sm">
      <p className="font-medium">Ficaram de fora ({items.length})</p>
      <ul className="text-muted-foreground">
        {items.map((x) => (
          <li key={x.lead_id}>
            {x.company_name ?? 'Lead sem nome'} — {exclusionLabel[x.reason] ?? x.reason}
          </li>
        ))}
      </ul>
    </div>
  );
}

// --- detalhe: painel do dia, revisão e aprovação ---

function CampaignView({ id, onBack }: { id: string; onBack: () => void }) {
  const query = useQuery({
    queryKey: keys.detail(id),
    queryFn: () => getCampaign(id),
    refetchInterval: (q) =>
      q.state.data &&
      (q.state.data.today.generating > 0 || ['SCHEDULED', 'RUNNING'].includes(q.state.data.status))
        ? 5_000
        : 30_000,
  });
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft aria-hidden="true" /> Campanhas
        </Button>
      </div>
      <QueryState query={query}>{(c) => <CampaignBody c={c} />}</QueryState>
    </div>
  );
}

function CampaignBody({ c }: { c: CampaignDetail }) {
  const client = useQueryClient();
  const { canEdit, canAdmin } = useRole();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [approving, setApproving] = useState(false);
  const refresh = () => void client.invalidateQueries({ queryKey: keys.detail(c.id) });
  const drafts = useMutation({ mutationFn: () => requestDrafts(c.id), onSuccess: refresh });
  const schedule = useMutation({ mutationFn: () => scheduleCampaign(c.id), onSuccess: refresh });
  const pause = useMutation({
    mutationFn: (p: boolean) => setCampaignPaused(c.id, p),
    onSuccess: refresh,
  });
  const failure = drafts.error ?? schedule.error ?? pause.error;
  const scheduled = c.status === 'SCHEDULED' || c.status === 'RUNNING';
  const t = c.today;
  const reviewable = c.leads.filter((l) => l.status === 'DRAFTED');
  const toggle = (rowId: string, on: boolean) =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (on) next.add(rowId);
      else next.delete(rowId);
      return next;
    });

  return (
    <>
      <SectionCard
        title={c.name}
        description={`${campaignScope(c.filters)}${c.filters.lead_ids?.length ? '' : ` · ${c.per_niche_limit} por nicho`} · ${c.daily_cap}/dia · ${fmtWindows(c.send_windows)} · intervalo ${Math.round(c.min_interval_seconds / 60)} min`}
        icon={Megaphone}
        action={
          <div className="flex flex-wrap justify-end gap-2">
            <CampaignPills c={c} />
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          {c.channel === 'SIMULATED' && (
            <p className="flex items-center gap-2 rounded-lg border border-border bg-subtle px-3 py-2 text-sm">
              <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
              Canal simulado: nenhuma mensagem chega ao WhatsApp. Para prospectar de verdade,
              conecte o WhatsApp real (Configurações → WhatsApp) e crie a campanha depois disso.
            </p>
          )}
          {c.paused && (
            <p
              role="status"
              className="flex items-center gap-2 rounded-lg border border-border bg-attention px-3 py-2 text-sm text-attention-foreground"
            >
              <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
              Pausada: {pauseLabel(c.pause_reason)}. Nada é enviado até você retomar.
            </p>
          )}
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            {[
              ['Enviados hoje', `${t.sent}/${t.daily_cap}`],
              ['Agendados', t.scheduled],
              ['Para revisar', t.awaiting_review],
              ['Gerando', t.generating],
              ['Respostas', t.replies],
              ['Opt-outs', t.opt_outs],
              ['Falhas hoje', `${t.failures}/${c.max_daily_failures}`],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-lg border border-border p-3">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="text-xl font-medium tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-sm text-muted-foreground">
            <CalendarClock className="mr-1 inline size-4" aria-hidden="true" />
            {t.next_window
              ? `Próxima janela: ${t.next_window.today ? 'hoje' : 'amanhã'} às ${t.next_window.start}`
              : 'Sem janela configurada'}
            {c.send_mode === 'MANUAL'
              ? ' · envio manual: você copia e manda pelo app'
              : ' · envio automático, um por vez'}
          </p>
          <div className="flex flex-wrap gap-2">
            {canEdit && (
              <Button onClick={() => drafts.mutate()} disabled={drafts.isPending}>
                {drafts.isPending ? (
                  <Loader2 className="animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles aria-hidden="true" />
                )}
                {c.filters.lead_ids?.length ? 'Gerar rascunhos' : 'Gerar lote do dia'}
              </Button>
            )}
            {canAdmin && !scheduled && (
              <Button
                variant="outline"
                onClick={() => schedule.mutate()}
                disabled={schedule.isPending || !c.approved_at}
              >
                <Send aria-hidden="true" /> Agendar envio
              </Button>
            )}
            {canAdmin && (
              <Button
                variant="outline"
                onClick={() => pause.mutate(!c.paused)}
                disabled={pause.isPending}
              >
                {c.paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
                {c.paused ? 'Retomar' : 'Pausar'}
              </Button>
            )}
          </div>
          <p role="status" aria-live="polite" className="min-h-5 text-sm font-medium text-danger">
            {failure ? describeError(failure) : null}
          </p>
          {drafts.data?.excluded_leads && <ExcludedLeads items={drafts.data.excluded_leads} />}
        </div>
      </SectionCard>

      <SectionCard
        title="Mensagens"
        description="Uma por empresa, em primeira pessoa e assinada com o seu nome. Revise antes de aprovar."
        icon={CheckCheck}
        action={
          canAdmin &&
          reviewable.length > 0 && (
            <Button size="sm" disabled={selected.size === 0} onClick={() => setApproving(true)}>
              <Check aria-hidden="true" /> Aprovar selecionados ({selected.size})
            </Button>
          )
        }
      >
        {c.leads.length === 0 ? (
          <EmptyState
            title="Nenhum lead no lote"
            description={
              c.filters.lead_ids?.length
                ? 'Clique em “Gerar rascunhos” para a IA local escrever uma mensagem para cada lead escolhido'
                : 'Clique em “Gerar lote do dia” para escolher os melhores de cada nicho'
            }
          />
        ) : (
          <ul className="flex flex-col gap-3">
            {c.leads.map((l) => (
              <LeadCard
                key={`${l.id}:${l.status}:${l.text ?? ''}`}
                c={c}
                l={l}
                selectable={canAdmin && l.status === 'DRAFTED' && !isBlocked(l)}
                selected={selected.has(l.id)}
                onSelect={(on) => toggle(l.id, on)}
                canEdit={canEdit}
                manualReady={c.send_mode === 'MANUAL' && scheduled && !c.paused}
                onChanged={refresh}
              />
            ))}
          </ul>
        )}
      </SectionCard>
      {c.send_mode === 'AUTO' && (
        <FollowupsSection campaignId={c.id} canEdit={canEdit} canAdmin={canAdmin} />
      )}
      {approving && (
        <ApproveDialog
          campaignId={c.id}
          ids={[...selected]}
          onClose={() => setApproving(false)}
          onDone={() => {
            setSelected(new Set());
            refresh();
          }}
        />
      )}
    </>
  );
}

function LeadCard({
  c,
  l,
  selectable,
  selected,
  onSelect,
  canEdit,
  manualReady,
  onChanged,
}: {
  c: CampaignDetail;
  l: CampaignLead;
  selectable: boolean;
  selected: boolean;
  onSelect: (on: boolean) => void;
  canEdit: boolean;
  manualReady: boolean;
  onChanged: () => void;
}) {
  const [text, setText] = useState(l.text ?? '');
  const [copied, setCopied] = useState(false);
  const patch = useMutation({
    mutationFn: (b: { text?: string; action?: 'REJECT' | 'RESTORE' }) =>
      updateCampaignLead(c.id, l.id, b),
    onSuccess: onChanged,
  });
  const sent = useMutation({ mutationFn: () => markManualSent(c.id, l.id), onSuccess: onChanged });
  const [tone, label] = leadInfo[l.status];
  const editable = canEdit && (l.status === 'DRAFTED' || l.status === 'APPROVED') && !l.sending;
  const dirty = text.trim() !== (l.text ?? '').trim();
  const textId = `msg-${l.id}`;
  const error = patch.error ?? sent.error;
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        {selectable && (
          <Checkbox
            checked={selected}
            onCheckedChange={(v) => onSelect(v === true)}
            aria-label={`Selecionar ${l.company_name ?? 'lead'}`}
          />
        )}
        <p className="font-medium">{l.company_name ?? 'Lead sem nome'}</p>
        <Pill tone={tone}>{l.sending ? 'Enviando…' : label}</Pill>
        <span className="text-xs text-muted-foreground">
          {[
            l.niche,
            l.gaps.map((g) => gapLabel[g]).join(', '),
            `score ${l.score ?? '—'}`,
            leadStatusLabel[l.lead_status],
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
        {l.replied && <Pill tone="success">Respondeu</Pill>}
      </div>
      {l.review_notes.length > 0 && l.status !== 'SENT' && (
        <p
          className={
            isBlocked(l) ? 'text-sm font-medium text-danger' : 'text-sm text-muted-foreground'
          }
        >
          {isBlocked(l) ? 'Corrija antes de aprovar: ' : 'Atenção: '}
          {l.review_notes.map((n) => noteLabel[n] ?? n).join('; ')}
        </p>
      )}
      {l.failure_code && (
        <p className="text-sm font-medium text-danger">{failureLabel(l.failure_code)}</p>
      )}
      {l.status === 'PENDING_DRAFT' ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" /> A IA local está escrevendo
          (o worker precisa estar ligado).
        </p>
      ) : (
        <>
          <Label htmlFor={textId} className="sr-only">
            Mensagem para {l.company_name ?? 'o lead'}
          </Label>
          <Textarea
            id={textId}
            value={text}
            readOnly={!editable}
            onChange={(e) => setText(e.target.value)}
            className="min-h-28"
          />
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {editable && dirty && (
          <Button size="sm" onClick={() => patch.mutate({ text })} disabled={patch.isPending}>
            Salvar texto
          </Button>
        )}
        {canEdit && (l.status === 'DRAFTED' || l.status === 'APPROVED') && !l.sending && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => patch.mutate({ action: 'REJECT' })}
            disabled={patch.isPending}
          >
            <Trash2 aria-hidden="true" /> Descartar
          </Button>
        )}
        {canEdit && isRestorable(l) && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => patch.mutate({ action: 'RESTORE' })}
            disabled={patch.isPending}
          >
            <RotateCcw aria-hidden="true" /> Restaurar
          </Button>
        )}
        {manualReady && l.status === 'APPROVED' && l.text && (
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void navigator.clipboard?.writeText(l.text!).then(() => setCopied(true))
              }
            >
              <Copy aria-hidden="true" /> {copied ? 'Copiado' : 'Copiar texto'}
            </Button>
            {l.phone && (
              <Button size="sm" variant="outline" asChild>
                <a href={waLink(l.phone, l.text)} target="_blank" rel="noreferrer noopener">
                  <ExternalLink aria-hidden="true" /> Abrir no WhatsApp
                </a>
              </Button>
            )}
            <Button size="sm" onClick={() => sent.mutate()} disabled={sent.isPending}>
              <Check aria-hidden="true" /> Marcar como enviado
            </Button>
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {describeError(error)}
        </p>
      )}
    </li>
  );
}

function ApproveDialog({
  campaignId,
  ids,
  onClose,
  onDone,
}: {
  campaignId: string;
  ids: string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [justification, setJustification] = useState(DEFAULT_JUSTIFICATION);
  const [optOut, setOptOut] = useState(false);
  const approve = useMutation({
    mutationFn: () =>
      approveCampaign(campaignId, ids, {
        basis: 'LEGITIMATE_INTEREST',
        justification: justification.trim(),
        opt_out_in_message: true,
      }),
    onSuccess: (r) => {
      onDone();
      if (r.rejected.length === 0) onClose();
    },
  });
  const short = justification.trim().length < JUSTIFICATION_MIN;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Aprovar {ids.length} mensagem(ns)</DialogTitle>
          <DialogDescription>
            Você confirma que conferiu cada texto. Para o primeiro contato, a base legal fica
            registrada por lead (interesse legítimo B2B), com a sua justificativa, na trilha de
            auditoria.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <Label htmlFor="cmp-justification">Justificativa do interesse legítimo</Label>
          <Textarea
            id="cmp-justification"
            value={justification}
            maxLength={1000}
            aria-invalid={short}
            aria-describedby="cmp-justification-hint"
            onChange={(e) => setJustification(e.target.value)}
          />
          <p id="cmp-justification-hint" className="text-xs text-muted-foreground">
            Pelo menos {JUSTIFICATION_MIN} caracteres.
          </p>
        </div>
        <Label className="font-normal">
          <Checkbox checked={optOut} onCheckedChange={(v) => setOptOut(v === true)} />
          Cada mensagem oferece a opção de sair (&ldquo;se não quiser receber, é só avisar&rdquo;)
        </Label>
        {approve.data && approve.data.rejected.length > 0 && (
          <div role="alert" className="text-sm text-danger">
            <p className="font-medium">
              {approve.data.approved.length} aprovada(s); {approve.data.rejected.length} não puderam
              ser aprovadas:
            </p>
            <ul className="list-disc pl-5">
              {approve.data.rejected.map((r) => (
                <li key={r.id}>{r.detail}</li>
              ))}
            </ul>
          </div>
        )}
        {approve.error && (
          <p role="alert" className="text-sm font-medium text-danger">
            {describeError(approve.error)}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={() => approve.mutate()} disabled={short || !optOut || approve.isPending}>
            {approve.isPending ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <Check aria-hidden="true" />
            )}
            Aprovar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
