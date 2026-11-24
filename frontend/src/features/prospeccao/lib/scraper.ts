import { Flame, Snowflake, Sun, type LucideIcon } from 'lucide-react';
import type { Tone } from '@/components/app/status-badge';
import type {
  LeadCandidate,
  LeadTemperature,
  ProspectingSearchRequest,
  ScraperProgress,
  ScraperQuota,
  ScraperStage,
} from '@/lib/api/contracts';
import { describeError, isApiError } from '@/lib/api/errors';
import { formatDateTime, formatTime } from '@/lib/format';
import { candidateView } from './eligibility';

/** Aviso fixo da fonte maps_scraper (decisão do dono, 2026-11-19: risco assumido, volume contido). */
export const SCRAPER_TERMS_NOTICE =
  'Fonte: Google Maps (coleta automatizada, não oficial) — use com moderação; pode violar os termos do Google.';

export const isScraperCandidate = (c: Pick<LeadCandidate, 'source'>) => c.source === 'maps_scraper';

/**
 * Temperatura nunca só por cor (DESIGN §1): rótulo e forma do pino (quente = círculo, morno =
 * quadrado arredondado, frio = contorno tracejado), no mapa, na legenda e em "Leads no mapa"; o selo
 * com ícone fica no lead em destaque e no painel.
 */
export const TEMPERATURE_STYLE: Record<
  LeadTemperature,
  { label: string; tone: Tone; icon: LucideIcon; pin: string; rank: number }
> = {
  hot: {
    label: 'Quente',
    tone: 'attention',
    icon: Flame,
    pin: 'rounded-full bg-attention text-attention-foreground border-card',
    rank: 0,
  },
  warm: {
    label: 'Morno',
    tone: 'progress',
    icon: Sun,
    // raio fixo pequeno: com rounded-md a marca de 12 px da legenda virava círculo (igual a Quente)
    pin: 'rounded-[4px] bg-highlight text-highlight-foreground border-card',
    rank: 1,
  },
  cold: {
    label: 'Frio',
    tone: 'info',
    icon: Snowflake,
    pin: 'rounded-full border-dashed bg-card text-foreground border-info dark:border-border-strong',
    rank: 2,
  },
};

const tempRank = (c: LeadCandidate) => (c.temperature ? TEMPERATURE_STYLE[c.temperature].rank : 3);

/** Ranking da caçada: quente primeiro, depois maior score (não altera o array recebido). */
export const rankLeads = (list: LeadCandidate[]) =>
  [...list].sort((a, b) => tempRank(a) - tempRank(b) || b.score - a.score);

/** "Lead em destaque": melhor empresa nova da caçada (quente primeiro, maior score). */
export const spotlightLead = (list: LeadCandidate[]) =>
  rankLeads(list.filter((c) => candidateView(c) === 'new'))[0] ?? null;

/** Lacunas: o que falta na presença digital (argumento de venda, não filtro). */
export function gapsOf(c: LeadCandidate): string[] {
  const gaps: string[] = [];
  const s = c.signals;
  if (s.has_website === false) gaps.push('Sem site');
  else if (s.website_is_social_only) gaps.push('Só rede social no lugar do site');
  else if (s.website_reachable === false) gaps.push('Site fora do ar');
  const socials = c.extras?.socials;
  // Redes só são conhecidas com enrich_contacts; sem a coleta não afirmamos que falta.
  if (socials && Object.keys(socials).length > 0 && !socials.instagram) gaps.push('Sem Instagram');
  const reviews = c.details?.user_rating_count;
  if (reviews != null && reviews < 20) gaps.push(`Poucas avaliações (${reviews})`);
  const rating = c.details?.rating;
  if (rating != null && rating < 4) gaps.push(`Nota baixa (${rating.toLocaleString('pt-BR')})`);
  if (s.has_phone === false) gaps.push('Sem telefone');
  return gaps;
}

/** Só links http(s) vindos da coleta viram âncoras (nada de javascript: ou data:). */
export const safeHttpUrl = (url: string | null | undefined) =>
  url && /^https?:\/\//i.test(url) ? url : null;

export const SOCIAL_LABEL: Record<string, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  x: 'X',
};

/* ---------- Etapas da coleta ---------- */

export const SCRAPER_STEPS = [
  { stage: 'map', label: 'Mapa' },
  { stage: 'reviews', label: 'Avaliações' },
  { stage: 'websites', label: 'Sites & redes' },
  { stage: 'done', label: 'Pronto' },
] as const satisfies { stage: ScraperStage; label: string }[];

export const STAGE_LABEL: Record<ScraperStage, string> = {
  queued: 'Na fila',
  map: 'Mapa',
  reviews: 'Avaliações',
  websites: 'Sites & redes',
  done: 'Pronto',
  failed: 'Falhou',
  blocked: 'Bloqueada pelo Google',
};

export type StepState = 'done' | 'current' | 'pending' | 'skipped' | 'stopped';

/**
 * Estado de cada etapa do stepper. Etapa opcional não pedida (avaliações, sites & redes) aparece
 * como "não pedida"; em failed/blocked a etapa onde parou fica "interrompida".
 */
export function stepStates(
  progress: ScraperProgress,
  request?: Pick<ProspectingSearchRequest, 'read_reviews' | 'enrich_contacts'>,
): StepState[] {
  const order: ScraperStage[] = SCRAPER_STEPS.map((s) => s.stage);
  const reached = [...progress.log].reverse().find((l) => order.includes(l.stage))?.stage;
  const stopped = progress.stage === 'failed' || progress.stage === 'blocked';
  const cur = stopped
    ? order.indexOf(reached ?? 'map')
    : progress.stage === 'queued'
      ? -1
      : order.indexOf(progress.stage);
  return SCRAPER_STEPS.map(({ stage }, i) => {
    const skipped =
      (stage === 'reviews' && request?.read_reviews === false) ||
      (stage === 'websites' && request?.enrich_contacts === false);
    if (skipped) return 'skipped';
    if (progress.stage === 'done' || i < cur) return 'done';
    if (i === cur) return stopped ? 'stopped' : 'current';
    return 'pending';
  });
}

/* ---------- Cota (contenção de volume) ---------- */

const isFuture = (iso: string | null) => !!iso && new Date(iso).getTime() > Date.now();

/** Motivo para não deixar pedir nova busca agora; null = pode. O servidor confere de novo. */
export function quotaBlockReason(q: ScraperQuota): string | null {
  if (isFuture(q.blocked_until))
    return `Coleta bloqueada até ${formatDateTime(q.blocked_until)} (o Google pediu verificação).`;
  if (q.busy) return 'Já há uma busca na fila ou rodando. Aguarde terminar (1 por vez).';
  if (q.searches_left_today <= 0)
    return `Limite diário atingido (${q.searches_per_day} buscas). Tente amanhã.`;
  if (isFuture(q.next_allowed_at)) {
    const left = intervalCountdown(q);
    return `Intervalo mínimo de ${q.min_interval_minutes} min entre buscas: a próxima pode às ${formatTime(q.next_allowed_at)}${left ? ` (faltam ${left})` : ''}.`;
  }
  return null;
}

/** Só o intervalo segura a busca (sem bloqueio, fila livre, cota do dia sobrando): owner/admin podem pular. */
export const onlyIntervalBlock = (q: ScraperQuota) =>
  !isFuture(q.blocked_until) && !q.busy && q.searches_left_today > 0 && isFuture(q.next_allowed_at);

/** Tempo até `next_allowed_at` em "m:ss"; null quando já passou. */
export function intervalCountdown(q: ScraperQuota, now = Date.now()): string | null {
  if (!q.next_allowed_at) return null;
  const s = Math.ceil((new Date(q.next_allowed_at).getTime() - now) / 1000);
  if (s <= 0) return null;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Cota em uma linha: "3 de 5 buscas restantes hoje · próxima às 11:30". */
export const quotaSummary = (q: ScraperQuota) =>
  `${q.searches_left_today} de ${q.searches_per_day} buscas restantes hoje` +
  (isFuture(q.next_allowed_at) ? ` · próxima às ${formatTime(q.next_allowed_at)}` : '');

/* ---------- Erros ---------- */

const SCRAPER_ERRORS: Record<string, string> = {
  SCRAPER_DAILY_LIMIT:
    'Limite diário de buscas no Google Maps atingido. A contenção de volume libera novas buscas amanhã.',
  SCRAPER_INTERVAL:
    'Aguarde o intervalo mínimo entre buscas no Google Maps antes de começar outra.',
  SCRAPER_BUSY: 'Já há uma busca no Google Maps em andamento. Só roda uma por vez.',
  SCRAPER_BLOCKED:
    'O Google pediu verificação (captcha) e a coleta foi pausada. Tente de novo mais tarde.',
  NEIGHBORHOOD_MODE_DISABLED:
    'A busca bairro a bairro está desligada neste servidor. Use "Cidade inteira".',
  SCRAPER_UNAVAILABLE:
    'O serviço de coleta do Google Maps está fora do ar. Nenhuma busca foi feita; tente em instantes.',
  SCRAPER_REFETCH_REQUIRED:
    'Os dados desta empresa venceram pelo prazo de retenção. Refaça a busca para vê-los de novo.',
};

/** describeError + mensagens claras para os códigos de contenção da coleta. */
export const scraperErrorMessage = (error: unknown) =>
  (isApiError(error) && error.code && SCRAPER_ERRORS[error.code]) || describeError(error);
