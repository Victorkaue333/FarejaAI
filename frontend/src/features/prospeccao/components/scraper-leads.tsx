'use client';

import { Star } from 'lucide-react';
import { Pill, type Tone } from '@/components/app/status-badge';
import { Button } from '@/components/ui/button';
import type { LeadCandidate, LeadTemperature, ProspectingRun } from '@/lib/api/contracts';
import { formatDateTime, formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { nicheLabel } from '../lib/display';
import { gapsOf, rankLeads, STAGE_LABEL, TEMPERATURE_STYLE } from '../lib/scraper';

export function TemperatureBadge({ temperature }: { temperature: LeadTemperature }) {
  const t = TEMPERATURE_STYLE[temperature];
  return (
    <Pill tone={t.tone} icon={t.icon}>
      {t.label}
    </Pill>
  );
}

function Rating({ c }: { c: LeadCandidate }) {
  const r = c.details?.rating;
  if (r == null) return <span className="text-muted-foreground">sem avaliações</span>;
  return (
    <span className="inline-flex items-center gap-1">
      <Star className="size-3.5" aria-hidden="true" />
      {r.toLocaleString('pt-BR')} ({formatNumber(c.details?.user_rating_count ?? 0)})
    </span>
  );
}

/** "Lead em destaque" do Garimpo: o melhor lead novo da caçada (quente primeiro, maior score). */
export function SpotlightCard({
  lead,
  onOpen,
}: {
  lead: LeadCandidate | null;
  onOpen: (placeId: string) => void;
}) {
  return (
    <section
      aria-labelledby="spotlight-title"
      className="rounded-xl border border-border bg-card p-5 shadow-card"
      data-testid="spotlight"
    >
      <h2 id="spotlight-title" className="text-lg leading-tight font-semibold">
        Lead em destaque
      </h2>
      {!lead ? (
        <p className="mt-2 text-sm text-muted-foreground">
          O melhor lead novo da caçada aparece aqui
        </p>
      ) : (
        <div className="mt-3 flex flex-col gap-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-semibold break-words">{lead.display_name}</p>
              <p className="text-sm text-muted-foreground">{nicheLabel(lead)}</p>
            </div>
            <span className="tabular shrink-0 rounded-md bg-subtle px-2 py-0.5 text-sm font-medium">
              {lead.score}
              <span className="sr-only"> de 100</span>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {lead.temperature && <TemperatureBadge temperature={lead.temperature} />}
            <Rating c={lead} />
          </div>
          {gapsOf(lead).length > 0 && (
            <p className="text-xs">
              <span className="font-medium">Lacunas:</span> {gapsOf(lead).join(' · ')}
            </p>
          )}
          <Button size="sm" variant="outline" onClick={() => onOpen(lead.place_id)}>
            Ver empresa
          </Button>
        </div>
      )}
    </section>
  );
}

/**
 * Faixa de leads ranqueados: é também a alternativa acessível aos pinos do mapa (mesma ordem,
 * mesmos rótulos). Foco/hover destaca o pino; Enter/clique abre o painel da empresa.
 */
export function RankedLeadList({
  candidates,
  selectedId,
  onHighlight,
  onOpen,
}: {
  candidates: LeadCandidate[];
  selectedId: string | null;
  onHighlight: (placeId: string | null) => void;
  onOpen: (placeId: string) => void;
}) {
  const ranked = rankLeads(candidates);
  return (
    <section aria-labelledby="ranked-title" className="flex min-h-0 flex-col gap-3">
      <h2 id="ranked-title" className="text-lg leading-tight font-semibold">
        Leads no mapa{' '}
        <span className="tabular font-normal text-muted-foreground">{ranked.length}</span>
      </h2>
      {ranked.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          As empresas aparecem aqui conforme a coleta avança
        </p>
      ) : (
        <ol
          className="flex max-h-80 flex-col gap-2 overflow-y-auto pr-1"
          data-testid="ranked-leads"
          onMouseLeave={() => onHighlight(null)}
        >
          {ranked.map((c, i) => {
            const t = c.temperature ? TEMPERATURE_STYLE[c.temperature] : null;
            const selected = c.place_id === selectedId;
            return (
              <li key={c.place_id}>
                <button
                  type="button"
                  aria-current={selected ? 'true' : undefined}
                  onClick={() => onOpen(c.place_id)}
                  onFocus={() => onHighlight(c.place_id)}
                  onBlur={() => onHighlight(null)}
                  onMouseEnter={() => onHighlight(c.place_id)}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:bg-subtle focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    selected ? 'border-primary bg-tint-primary' : 'border-border',
                  )}
                >
                  <span className="tabular w-5 shrink-0 text-xs text-muted-foreground">
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{c.display_name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {gapsOf(c).slice(0, 2).join(' · ') || nicheLabel(c)}
                    </span>
                  </span>
                  {t && (
                    // mesma forma do pino no mapa (assinatura da tela): quem lê a lista acha o pino
                    <span className="inline-flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                      <span aria-hidden="true" className={cn('size-3 shrink-0 border-2', t.pin)} />
                      {t.label}
                    </span>
                  )}
                  <span className="tabular w-7 shrink-0 text-right font-medium">{c.score}</span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

const RUN_STATUS: Record<ProspectingRun['status'], { label: string; tone: Tone }> = {
  QUEUED: { label: 'Na fila', tone: 'muted' },
  RUNNING: { label: 'Rodando', tone: 'progress' },
  COMPLETED: { label: 'Pronta', tone: 'success' },
  FAILED: { label: 'Falhou', tone: 'danger' },
  CANCELLED: { label: 'Cancelada', tone: 'muted' },
  BUDGET_EXCEEDED: { label: 'Parou no teto', tone: 'attention' },
};

/** Histórico de caçadas (GET /v1/prospecting/searches): reabrir uma caçada troca o mapa e a lista. */
export function HuntHistory({
  runs,
  currentId,
  onOpen,
}: {
  runs: ProspectingRun[];
  currentId: string | null;
  onOpen: (runId: string) => void;
}) {
  return (
    <section
      aria-labelledby="hunts-title"
      className="rounded-xl border border-border bg-card p-5 shadow-card"
    >
      <h2 id="hunts-title" className="text-lg leading-tight font-semibold">
        Caçadas
      </h2>
      {runs.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">Nenhuma caçada ainda</p>
      ) : (
        <ul className="mt-3 flex max-h-80 flex-col gap-2 overflow-y-auto pr-1">
          {runs.map((r) => {
            const st = RUN_STATUS[r.status];
            const blocked = r.progress?.stage === 'blocked';
            const current = r.id === currentId;
            return (
              <li key={r.id}>
                <button
                  type="button"
                  aria-current={current ? 'true' : undefined}
                  onClick={() => onOpen(r.id)}
                  className={cn(
                    'flex w-full flex-col gap-1 rounded-lg border px-3 py-2 text-left text-sm transition-colors hover:bg-subtle focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    current ? 'border-primary bg-tint-primary' : 'border-border',
                  )}
                >
                  <span className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                    <span className="min-w-0 font-medium">{r.request?.segment ?? 'Busca'}</span>
                    <Pill tone={st.tone}>{blocked ? STAGE_LABEL.blocked : st.label}</Pill>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {r.request?.city ?? 'cidade não informada'} · {formatNumber(r.candidates_count)}{' '}
                    empresas · {formatDateTime(r.created_at)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
