'use client';

import Link from 'next/link';
import {
  Ban,
  ExternalLink,
  Globe,
  Info,
  MapPin,
  MessageCircle,
  Phone,
  Send,
  Star,
} from 'lucide-react';
import {
  PROVISIONAL_SCORE_HINT,
  ScoreBreakdownList,
  scoreTone,
} from '@/components/app/score-badge';
import { ActionIcon, Spinner } from '@/components/app/loading';
import { ExclusionReasonBadge, Pill } from '@/components/app/status-badge';
import { Button } from '@/components/ui/button';
import type { LeadCandidate } from '@/lib/api/contracts';
import { formatDateTime } from '@/lib/format';
import { matchConfidenceLabel, matchMethodLabel, prospectingStatusLabel } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { canContact } from '../lib/eligibility';
import { isScoreProvisional, isSimulatedPlace, nicheLabel, siteStatus } from '../lib/display';

export function CompanyPanel({
  candidate,
  onImport,
  onOpenConversation,
  onFetchDetails,
  importing = false,
  fetchingDetails = false,
}: {
  candidate: LeadCandidate;
  onImport: () => void;
  onOpenConversation: () => void;
  onFetchDetails: () => void;
  importing?: boolean;
  fetchingDetails?: boolean;
}) {
  const eligibility = canContact(candidate);
  const site = siteStatus(candidate);
  const imported = candidate.prospecting_status === 'NEW' && !!candidate.duplicate_of_lead_id;
  const provisional = isScoreProvisional(candidate);
  const simulated = isSimulatedPlace(candidate) || candidate.place_id.startsWith('ficticio');

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {candidate.exclusion_reason ? (
          <ExclusionReasonBadge reason={candidate.exclusion_reason} />
        ) : (
          <Pill tone={candidate.prospecting_status === 'NEW' ? 'success' : 'neutral'}>
            {prospectingStatusLabel[candidate.prospecting_status]}
          </Pill>
        )}
        {imported && <Pill tone="info">Lead criado no CRM</Pill>}
        <Pill tone="neutral">{nicheLabel(candidate)}</Pill>
      </div>

      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        {candidate.formatted_address ?? 'Endereço não informado'}
      </p>

      <section aria-labelledby="score-title" className="rounded-lg border border-border p-3">
        <div className="flex items-center justify-between gap-2">
          <h3 id="score-title" className="text-sm font-semibold">
            Score de presença digital
          </h3>
          <span
            className={cn(
              'tabular rounded-md px-2 py-0.5 text-sm font-semibold',
              scoreTone(candidate.score),
            )}
          >
            {candidate.score}/100
          </span>
        </div>
        {provisional && (
          <p className="mt-2 flex items-start gap-1.5 rounded-md bg-tint-info p-2 text-xs">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>
              <strong>Score provisório.</strong> {PROVISIONAL_SCORE_HINT}
            </span>
          </p>
        )}
        <div className="mt-2">
          <ScoreBreakdownList
            breakdown={candidate.score_breakdown}
            rulesVersion={candidate.rules_version}
          />
        </div>
      </section>

      <section aria-labelledby="presence-title" className="rounded-lg border border-border p-3">
        <h3 id="presence-title" className="text-sm font-semibold">
          Presença digital
        </h3>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
          <dt className="flex items-center gap-1.5 text-muted-foreground">
            <Globe className="size-4" aria-hidden="true" /> Site
          </dt>
          <dd>
            <Pill tone={site.tone} icon={site.icon}>
              {site.label}
            </Pill>
            {candidate.details?.website_uri && (
              <a
                href={candidate.details.website_uri}
                target="_blank"
                rel="noreferrer noopener"
                className="ml-2 inline-flex items-center gap-1 text-link underline underline-offset-2"
              >
                abrir <ExternalLink className="size-3" aria-hidden="true" />
                <span className="sr-only">(abre em nova aba)</span>
              </a>
            )}
          </dd>
          <dt className="flex items-center gap-1.5 text-muted-foreground">
            <Phone className="size-4" aria-hidden="true" /> Telefone
          </dt>
          <dd className="tabular">
            {candidate.details?.national_phone_number ?? 'não consultado'}
          </dd>
          <dt className="flex items-center gap-1.5 text-muted-foreground">
            <Star className="size-4" aria-hidden="true" /> Avaliações
          </dt>
          <dd>
            {candidate.details?.rating != null
              ? `${candidate.details.rating.toLocaleString('pt-BR')} (${candidate.details.user_rating_count ?? 0})`
              : 'não consultado'}
          </dd>
        </dl>
        {!candidate.details && (
          <div className="mt-3 rounded-md bg-subtle p-2.5 text-xs">
            <p>
              {simulated
                ? 'Places simulada: a consulta de detalhes gera dados fictícios, sem chamar o Google e sem custo.'
                : 'Place Details é uma chamada paga por empresa e só é feita para empresas selecionadas (FR-PROS-005).'}
            </p>
            <Button
              size="sm"
              variant="outline"
              className="mt-2"
              onClick={onFetchDetails}
              disabled={fetchingDetails}
            >
              {fetchingDetails && <Spinner decorative />}
              Buscar detalhes ({simulated ? '1 chamada simulada' : '1 chamada'})
            </Button>
          </div>
        )}
      </section>

      <section aria-labelledby="prov-title" className="rounded-lg border border-border p-3 text-xs">
        <h3 id="prov-title" className="text-sm font-semibold">
          Proveniência
        </h3>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">Fonte</dt>
          <dd>{simulated ? 'Places simulada (empresa fictícia)' : 'Google Places'}</dd>
          <dt className="text-muted-foreground">Coletado em</dt>
          <dd>{formatDateTime(candidate.fetched_at)}</dd>
          <dt className="text-muted-foreground">Expira em</dt>
          <dd>{formatDateTime(candidate.expires_at)}</dd>
          <dt className="text-muted-foreground">Campos</dt>
          <dd className="break-all">{candidate.fields_requested.join(', ')}</dd>
          <dt className="text-muted-foreground">Identidade</dt>
          <dd>
            {matchMethodLabel[candidate.match.method]} · confiança{' '}
            {matchConfidenceLabel[candidate.match.confidence]}
          </dd>
        </dl>
      </section>

      {!eligibility.allowed && (
        <div
          role="note"
          data-testid="contact-blocked"
          className={cn(
            'flex items-start gap-2 rounded-lg p-3 text-sm',
            eligibility.reason === 'DO_NOT_CONTACT' ? 'bg-tint-danger' : 'bg-tint-info',
          )}
        >
          {eligibility.reason === 'DO_NOT_CONTACT' ? (
            <Ban className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden="true" />
          ) : (
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          )}
          <p>{eligibility.message}</p>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <Button onClick={onImport} disabled={!eligibility.allowed || imported || importing}>
          <ActionIcon icon={Send} busy={importing} />
          {imported ? 'Já enviada para o CRM' : 'Enviar para CRM'}
        </Button>
        <Button
          variant="outline"
          onClick={onOpenConversation}
          disabled={!eligibility.allowed || importing}
        >
          <MessageCircle aria-hidden="true" /> Abrir conversa
        </Button>
        {eligibility.allowed && (
          <p className="text-xs text-muted-foreground">
            A conversa só começa depois que a permissão de contato for registrada no CRM
            (FR-COMP-001); o canal é simulado.
          </p>
        )}
        {candidate.duplicate_of_lead_id && candidate.prospecting_status !== 'NEW' && (
          <Link
            href={`/crm?lead=${candidate.duplicate_of_lead_id}`}
            className="text-center text-sm font-medium text-link underline underline-offset-2"
          >
            Ver histórico no CRM (somente consulta)
          </Link>
        )}
      </div>
    </div>
  );
}
