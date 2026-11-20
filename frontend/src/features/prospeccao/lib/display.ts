import { AtSign, Globe, HelpCircle, TriangleAlert, XCircle, type LucideIcon } from 'lucide-react';
import type { Tone } from '@/components/app/status-badge';
import type { LeadCandidate } from '@/lib/api/contracts';
import { candidateView } from './eligibility';
import { TEMPERATURE_STYLE } from './scraper';

const NICHES: Record<string, string> = {
  barber_shop: 'Barbearia',
  medical_clinic: 'Clínica médica',
  restaurant: 'Restaurante',
  car_repair: 'Oficina',
  gym: 'Academia',
  pet_store: 'Pet shop',
  accounting: 'Contabilidade',
  bakery: 'Padaria',
  store: 'Loja',
  beauty_salon: 'Salão de beleza',
  real_estate_agency: 'Imobiliária',
  florist: 'Floricultura',
  supermarket: 'Supermercado',
  // Valores de tag do OpenStreetMap (amenity/shop/office/...).
  dentist: 'Dentista',
  doctors: 'Clínica médica',
  clinic: 'Clínica',
  physiotherapist: 'Fisioterapia',
  psychotherapist: 'Psicologia',
  veterinary: 'Veterinária',
  pet: 'Pet shop',
  hairdresser: 'Salão/barbearia',
  beauty: 'Estética',
  fitness_centre: 'Academia',
  lawyer: 'Advocacia',
  accountant: 'Contabilidade',
  estate_agent: 'Imobiliária',
  architect: 'Arquitetura',
  construction_company: 'Construtora',
  carpenter: 'Marcenaria',
  pharmacy: 'Farmácia',
  optician: 'Ótica',
  cafe: 'Cafeteria',
  fast_food: 'Lanchonete',
  bar: 'Bar',
  hotel: 'Hotel',
  guest_house: 'Pousada',
  school: 'Escola',
  language_school: 'Escola de idiomas',
  clothes: 'Loja de roupas',
  events_venue: 'Eventos',
  car_wash: 'Lava-jato',
  car_parts: 'Autopeças',
};

// Tipos genéricos da Places que não dizem o nicho.
const GENERIC_TYPES = new Set(['point_of_interest', 'establishment']);

export const nicheLabel = (c: Pick<LeadCandidate, 'types' | 'extras'>) => {
  if (c.extras?.category) return c.extras.category; // maps_scraper: categoria do próprio Maps
  const type = c.types?.find((t) => !GENERIC_TYPES.has(t));
  return type ? (NICHES[type] ?? type.replaceAll('_', ' ')) : 'Sem categoria';
};

export const cityOf = (c: Pick<LeadCandidate, 'formatted_address'>) => {
  const parts = (c.formatted_address ?? '').replace(/\s*\(.*\)\s*$/, '').split(' - ');
  return parts.length >= 3
    ? `${parts[parts.length - 2]} - ${parts[parts.length - 1]}`
    : 'Não informada';
};

/**
 * Empresa da Places simulada (backend sem GOOGLE_PLACES_API_KEY).
 * shortcut: o contrato v1 não tem flag de origem; usamos o prefixo `sim_` do place_id do
 * FakePlacesClient. Trocar por um campo explícito quando o contrato expuser a origem.
 */
export const isSimulatedPlace = (c: Pick<LeadCandidate, 'place_id'>) =>
  c.place_id.startsWith('sim_');

/** Dado do OpenStreetMap (dados abertos, sem custo): vem do campo `source` do contrato. */
export const isOsmCandidate = (c: Pick<LeadCandidate, 'source'>) => c.source === 'openstreetmap';

/** Conteúdo real da Google: só ele exige o mapa Google com atribuição (termos da Places API). */
export const isGooglePlacesContent = (
  c: Pick<LeadCandidate, 'source' | 'place_id' | 'simulated'>,
) => c.source === 'google_places' && !c.simulated && !isSimulatedPlace(c);

/** Score ainda sem Place Details (avaliações, nota, fotos, telefone): a UI rotula como provisório. */
export const isScoreProvisional = (c: Pick<LeadCandidate, 'score_is_provisional' | 'details'>) =>
  c.score_is_provisional === true || c.details == null;

/** Situação do site a partir de `signals` (null = Place Details ainda não consultado). */
export function siteStatus(c: LeadCandidate): {
  label: string;
  tone: Tone;
  icon: LucideIcon;
  detail: string;
} {
  const s = c.signals;
  if (s.has_website === null)
    return {
      label: 'Não verificado',
      tone: 'muted',
      icon: HelpCircle,
      detail: 'Ainda não verificado: depende da consulta de detalhes da empresa.',
    };
  if (!s.has_website)
    return {
      label: 'Sem site',
      tone: 'attention',
      icon: XCircle,
      detail: 'A empresa não possui site identificado.',
    };
  if (s.website_is_social_only)
    return {
      label: 'Só rede social',
      tone: 'progress',
      icon: AtSign,
      detail: 'O endereço informado é só um perfil de rede social.',
    };
  if (s.website_reachable === false)
    return {
      label: 'Site fora do ar',
      tone: 'attention',
      icon: TriangleAlert,
      detail: 'O site informado não respondeu na nossa verificação.',
    };
  return { label: 'Tem site', tone: 'neutral', icon: Globe, detail: 'A empresa tem site próprio.' };
}

/** Corte de "com potencial" usado no KPI, na legenda do mapa e nos pinos. */
export const POTENTIAL_SCORE = 70;

export type MapMarkerKind = 'previous' | 'no_site' | 'potential' | 'other';

/** Categoria do pino e da legenda "Empresas no mapa" (prioridade: já prospectada > sem site > potencial). */
export function mapMarkerKind(c: LeadCandidate): MapMarkerKind {
  if (candidateView(c) === 'previous') return 'previous';
  if (c.signals.has_website === false) return 'no_site';
  if (c.score >= POTENTIAL_SCORE) return 'potential';
  return 'other';
}

/** Cor do pino por categoria; a mesma tabela alimenta a legenda "Empresas no mapa". */
export const MARKER_STYLE: Record<MapMarkerKind, { label: string; className: string }> = {
  potential: { label: 'Com potencial', className: 'bg-primary text-primary-foreground' },
  no_site: { label: 'Sem site', className: 'bg-highlight text-highlight-foreground' },
  previous: { label: 'Já prospectada', className: 'bg-subtle text-foreground' },
  other: { label: 'Outras', className: 'bg-card text-foreground' },
};

/**
 * Pino do mapa: empresas do maps_scraper usam a temperatura (cor + forma + rótulo); as demais fontes
 * seguem MARKER_STYLE. Já prospectada vence a temperatura (não é lead novo).
 */
export function markerStyle(c: LeadCandidate): { label: string; className: string } {
  const kind = mapMarkerKind(c);
  if (c.temperature && kind !== 'previous') {
    const t = TEMPERATURE_STYLE[c.temperature];
    return { label: t.label, className: t.pin };
  }
  return { ...MARKER_STYLE[kind], className: `rounded-full ${MARKER_STYLE[kind].className}` };
}

export const SORT_ORDERS = {
  score_desc: 'Maior potencial',
  score_asc: 'Menor potencial',
  name: 'Nome (A–Z)',
} as const;
export type SortOrder = keyof typeof SORT_ORDERS;

/** Ordenação da lista de resultados (não altera o array recebido). */
export function sortCandidates<T extends Pick<LeadCandidate, 'score' | 'display_name'>>(
  list: T[],
  order: SortOrder,
): T[] {
  return [...list].sort((a, b) =>
    order === 'name'
      ? a.display_name.localeCompare(b.display_name, 'pt-BR')
      : order === 'score_asc'
        ? a.score - b.score
        : b.score - a.score,
  );
}
