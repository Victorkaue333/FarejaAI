import { AtSign, Globe, HelpCircle, TriangleAlert, XCircle, type LucideIcon } from 'lucide-react';
import type { Tone } from '@/components/app/status-badge';
import type { LeadCandidate } from '@/lib/api/contracts';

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
};

// Tipos genéricos da Places que não dizem o nicho.
const GENERIC_TYPES = new Set(['point_of_interest', 'establishment']);

export const nicheLabel = (c: Pick<LeadCandidate, 'types'>) => {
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

/** Score ainda sem Place Details (avaliações, nota, fotos, telefone): a UI rotula como provisório. */
export const isScoreProvisional = (c: Pick<LeadCandidate, 'score_is_provisional' | 'details'>) =>
  c.score_is_provisional === true || c.details == null;

/** Situação do site a partir de `signals` (null = Place Details ainda não consultado). */
export function siteStatus(c: LeadCandidate): { label: string; tone: Tone; icon: LucideIcon } {
  const s = c.signals;
  if (s.has_website === null) return { label: 'Não verificado', tone: 'muted', icon: HelpCircle };
  if (!s.has_website) return { label: 'Sem site', tone: 'attention', icon: XCircle };
  if (s.website_is_social_only) return { label: 'Só rede social', tone: 'progress', icon: AtSign };
  if (s.website_reachable === false)
    return { label: 'Site fora do ar', tone: 'attention', icon: TriangleAlert };
  return { label: 'Tem site', tone: 'neutral', icon: Globe };
}
