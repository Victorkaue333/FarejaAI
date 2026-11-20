'use client';

import Link from 'next/link';
import {
  Ban,
  Clock,
  ExternalLink,
  Info,
  Layers,
  Mail,
  MapPin,
  Megaphone,
  MessageCircle,
  Phone,
  Share2,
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
import { Progress } from '@/components/ui/progress';
import type { LeadCandidate } from '@/lib/api/contracts';
import { formatDateTime } from '@/lib/format';
import { matchConfidenceLabel, matchMethodLabel, prospectingStatusLabel } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { canContact } from '../lib/eligibility';
import {
  isOsmCandidate,
  isScoreProvisional,
  isSimulatedPlace,
  nicheLabel,
  siteStatus,
} from '../lib/display';
import { gapsOf, isScraperCandidate, safeHttpUrl, SOCIAL_LABEL } from '../lib/scraper';
import { TemperatureBadge } from './scraper-leads';

function ExtLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="break-all text-link underline underline-offset-2"
    >
      {children}
      <span className="sr-only"> (abre em nova aba)</span>
    </a>
  );
}

/**
 * Bloco do maps_scraper (painel do Garimpo): lacunas, contatos coletados e links. Contato aqui é só
 * leitura: nada de wa.me/mailto com abordagem pronta — o contato segue a política de consentimento.
 */
function ScraperDetails({ candidate }: { candidate: LeadCandidate }) {
  const gaps = gapsOf(candidate);
  const extras = candidate.extras;
  const socials = Object.entries(extras?.socials ?? {}).flatMap(([k, url]) => {
    const safe = safeHttpUrl(url);
    return safe ? [[k, safe] as const] : [];
  });
  const mapsUrl = safeHttpUrl(extras?.maps_url);
  return (
    <>
      <section aria-labelledby="gaps-title" className="rounded-lg border border-border p-3">
        <h3 id="gaps-title" className="text-sm font-semibold">
          Lacunas
        </h3>
        {gaps.length ? (
          <ul className="mt-2 flex flex-wrap gap-2" aria-label="O que falta na presença digital">
            {gaps.map((g) => (
              <li key={g}>
                <Pill tone="attention">{g}</Pill>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">
            Nenhuma lacuna evidente nos dados coletados.
          </p>
        )}
      </section>
      <section aria-labelledby="contacts-title" className="rounded-lg border border-border p-3">
        <h3 id="contacts-title" className="text-sm font-semibold">
          Contatos e links coletados
        </h3>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-sm">
          <dt className="flex items-center gap-2 text-muted-foreground">
            <Mail className="size-4" aria-hidden="true" /> E-mails
          </dt>
          <dd className="min-w-0 break-all">
            {extras?.emails.length ? extras.emails.join(', ') : 'nenhum encontrado'}
          </dd>
          <dt className="flex items-center gap-2 text-muted-foreground">
            <Share2 className="size-4" aria-hidden="true" /> Redes
          </dt>
          <dd className="flex min-w-0 flex-wrap gap-x-2">
            {socials.length
              ? socials.map(([k, url]) => (
                  <ExtLink key={k} href={url}>
                    {SOCIAL_LABEL[k] ?? k}
                  </ExtLink>
                ))
              : 'nenhuma encontrada'}
          </dd>
          {extras?.open_hours && (
            <>
              <dt className="flex items-center gap-2 text-muted-foreground">
                <Clock className="size-4" aria-hidden="true" /> Horário
              </dt>
              <dd>{extras.open_hours}</dd>
            </>
          )}
          {mapsUrl && (
            <>
              <dt className="flex items-center gap-2 text-muted-foreground">
                <MapPin className="size-4" aria-hidden="true" /> Maps
              </dt>
              <dd>
                <ExtLink href={mapsUrl}>Abrir no Google Maps</ExtLink>
              </dd>
            </>
          )}
        </dl>
        {!extras?.emails.length && !socials.length && (
          <p className="mt-2 text-xs text-muted-foreground">
            E-mails e redes só são buscados com a opção &quot;E-mails &amp; redes&quot; ligada.
          </p>
        )}
      </section>
    </>
  );
}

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
  const scraper = isScraperCandidate(candidate);
  const simulated =
    !scraper && (isSimulatedPlace(candidate) || candidate.place_id.startsWith('ficticio'));
  const osm = isOsmCandidate(candidate);
  const siteUrl = safeHttpUrl(candidate.details?.website_uri);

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
        {candidate.temperature && <TemperatureBadge temperature={candidate.temperature} />}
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
        <Progress
          value={candidate.score}
          aria-label={`Score de presença digital: ${candidate.score} de 100`}
          className="mt-2.5 bg-subtle"
        />
        {provisional && (
          <p className="mt-2 flex items-start gap-2 rounded-md bg-tint-info p-2 text-xs">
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
        <div className="flex items-center justify-between gap-2">
          <h3 id="presence-title" className="text-sm font-semibold">
            Status do site
          </h3>
          <Pill tone={site.tone} icon={site.icon}>
            {site.label}
          </Pill>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">{site.detail}</p>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-sm">
          {siteUrl && (
            <>
              <dt className="flex items-center gap-2 text-muted-foreground">
                <ExternalLink className="size-4" aria-hidden="true" /> Site
              </dt>
              <dd className="min-w-0">
                <a
                  href={siteUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="block truncate text-link underline underline-offset-2"
                >
                  {siteUrl.replace(/^https?:\/\//, '')}
                  <span className="sr-only"> (abre em nova aba)</span>
                </a>
              </dd>
            </>
          )}
          <dt className="flex items-center gap-2 text-muted-foreground">
            <Phone className="size-4" aria-hidden="true" />{' '}
            {scraper ? 'Telefone/WhatsApp' : 'Telefone'}
          </dt>
          <dd className="tabular">
            {candidate.details
              ? (candidate.details.national_phone_number ?? 'não informado')
              : 'não consultado'}
          </dd>
          <dt className="flex items-center gap-2 text-muted-foreground">
            <Star className="size-4" aria-hidden="true" /> Avaliações
          </dt>
          <dd>
            {candidate.details?.rating != null
              ? `${candidate.details.rating.toLocaleString('pt-BR')} (${candidate.details.user_rating_count ?? 0})`
              : osm
                ? 'o OpenStreetMap não tem avaliações'
                : 'não consultado'}
          </dd>
        </dl>
        {!candidate.details && scraper && (
          <p className="mt-3 rounded-md bg-tint-info p-2.5 text-xs">
            Os dados desta empresa venceram pelo prazo de retenção. Refaça a busca para ver
            telefone, site e avaliações de novo.
          </p>
        )}
        {!candidate.details && !scraper && (
          <div className="mt-3 rounded-md bg-subtle p-2.5 text-xs">
            <p>
              {osm
                ? 'OpenStreetMap: a consulta de detalhes (telefone, site) é sem custo e não conta no teto diário.'
                : simulated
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
              Buscar detalhes ({osm ? 'sem custo' : simulated ? '1 chamada simulada' : '1 chamada'})
            </Button>
          </div>
        )}
      </section>

      {scraper && <ScraperDetails candidate={candidate} />}

      <section aria-labelledby="prov-title" className="rounded-lg border border-border p-3 text-xs">
        <h3 id="prov-title" className="text-sm font-semibold">
          Proveniência
        </h3>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">Fonte</dt>
          <dd>
            {scraper
              ? 'Google Maps (coleta automatizada, não oficial)'
              : osm
                ? 'OpenStreetMap (dados abertos, sem custo) · © OpenStreetMap contributors, ODbL'
                : simulated
                  ? 'Places simulada (empresa fictícia)'
                  : 'Google Places'}
          </dd>
          <dt className="text-muted-foreground">Coletado em</dt>
          <dd>{formatDateTime(candidate.fetched_at)}</dd>
          <dt className="text-muted-foreground">{osm ? 'Revalidar em' : 'Expira em'}</dt>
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
        {!scraper && (
          <Button
            size="lg"
            onClick={onOpenConversation}
            disabled={!eligibility.allowed || importing}
          >
            <MessageCircle aria-hidden="true" /> Enviar para Conversas
          </Button>
        )}
        <Button
          size="lg"
          onClick={onImport}
          disabled={!eligibility.allowed || imported || importing}
          // âmbar da marca com texto carbono (contraste ~10:1 nos dois temas)
          className="bg-highlight text-highlight-foreground hover:bg-highlight/85"
        >
          <ActionIcon icon={Layers} busy={importing} />
          {imported ? 'Já está no CRM' : 'Mover para CRM'}
        </Button>
        {scraper && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Button asChild size="lg" variant="outline">
              <Link
                href={
                  candidate.duplicate_of_lead_id
                    ? `/conversas?lead=${candidate.duplicate_of_lead_id}`
                    : '/conversas'
                }
              >
                <MessageCircle aria-hidden="true" /> Conversas
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/campanhas">
                <Megaphone aria-hidden="true" /> Campanha
              </Link>
            </Button>
            <p className="text-xs text-muted-foreground sm:col-span-2">
              Conversas e campanhas partem do lead no CRM, depois que a permissão de contato for
              registrada (FR-COMP-001).
            </p>
          </div>
        )}
        {eligibility.allowed && !scraper && (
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
