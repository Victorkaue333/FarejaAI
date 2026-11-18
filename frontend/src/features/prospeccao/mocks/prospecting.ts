import type {
  ExclusionReason,
  LeadCandidate,
  MatchConfidence,
  MatchMethod,
  ProspectingEstimate,
  ProspectingRun,
  ProspectingSearchRequest,
  ProspectingStatus,
} from '@/lib/api/contracts';
import { leadId } from '@/features/crm/mocks/leads';

/**
 * Candidatos FICTÍCIOS (não vieram da Places API): nomes, place_ids e coordenadas
 * inventados. Por isso podem aparecer em lista sem mapa no modo mock; no modo api a
 * lista só aparece junto do mapa Google (FR-PROS-004).
 */

export const MOCK_RUN_ID = '60000000-0000-4000-8000-000000000001';
export const MOCK_ESTIMATE_ID = '61000000-0000-4000-8000-000000000001';
const CENTER = { lat: -19.9245, lng: -43.9352 };

export const FIELD_MASK_SEARCH = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.location',
  'places.types',
  'places.businessStatus',
];

const iso = (daysFromNow: number) => new Date(Date.now() + daysFromNow * 86_400_000).toISOString();

type Seed = {
  n: number;
  name: string;
  type: string;
  street: string;
  score: number;
  status?: ProspectingStatus;
  reason?: ExclusionReason;
  match?: [MatchMethod, MatchConfidence];
  lead?: number;
  details?: {
    site: string | null;
    social?: boolean;
    phone: string | null;
    rating: number;
    reviews: number;
  };
};

const seeds: Seed[] = [
  {
    n: 1,
    name: 'Barbearia Corte Central',
    type: 'barber_shop',
    street: 'Rua da Bahia, 100',
    score: 92,
    details: { site: null, phone: '(31) 5555-0201', rating: 4.8, reviews: 312 },
  },
  {
    n: 2,
    name: 'Clínica Bem Viver',
    type: 'medical_clinic',
    street: 'Av. Afonso Pena, 2200',
    score: 88,
    details: {
      site: 'https://instagram.com/bemviver.exemplo',
      social: true,
      phone: '(31) 5555-0202',
      rating: 4.6,
      reviews: 141,
    },
  },
  { n: 3, name: 'Cantina Dona Rosa', type: 'restaurant', street: 'Rua Pernambuco, 45', score: 76 },
  { n: 4, name: 'Oficina do Zé', type: 'car_repair', street: 'Av. Amazonas, 980', score: 71 },
  { n: 5, name: 'Studio Pilates Leve', type: 'gym', street: 'Rua Grão Pará, 300', score: 69 },
  { n: 6, name: 'Pet Feliz Banho e Tosa', type: 'pet_store', street: 'Rua Ceará, 12', score: 83 },
  {
    n: 7,
    name: 'Escritório Contas Claras',
    type: 'accounting',
    street: 'Av. do Contorno, 5000',
    score: 64,
    details: {
      site: 'https://contasclaras.exemplo',
      phone: '(31) 5555-0207',
      rating: 4.2,
      reviews: 38,
    },
  },
  { n: 8, name: 'Doceria Açúcar Fino', type: 'bakery', street: 'Rua Tomé de Souza, 77', score: 80 },
  { n: 9, name: 'Ótica Visão Clara', type: 'store', street: 'Rua Espírito Santo, 600', score: 58 },
  { n: 10, name: 'Hamburgueria Brasa', type: 'restaurant', street: 'Rua Sergipe, 1500', score: 74 },
  { n: 11, name: 'Salão Beleza Pura', type: 'beauty_salon', street: 'Rua Paraíba, 330', score: 86 },
  {
    n: 12,
    name: 'Imobiliária Lar Novo',
    type: 'real_estate_agency',
    street: 'Av. Brasil, 410',
    score: 52,
  },
  // já prospectadas (FR-LEAD-005)
  {
    n: 20,
    name: 'Sabor da Serra',
    type: 'restaurant',
    street: 'Rua Alagoas, 900',
    score: 82,
    status: 'LEAD_SAVED',
    reason: 'ALREADY_LEAD',
    match: ['PLACE_ID', 'HIGH'],
    lead: 1,
  },
  {
    n: 21,
    name: 'Padaria Pão de Ouro',
    type: 'bakery',
    street: 'Rua Goiás, 210',
    score: 77,
    status: 'CONTACTED',
    reason: 'ALREADY_CONTACTED',
    match: ['PLACE_ID', 'HIGH'],
    lead: 8,
  },
  {
    n: 22,
    name: 'Barbearia Navalha',
    type: 'barber_shop',
    street: 'Rua Rio de Janeiro, 1200',
    score: 92,
    status: 'CLIENT',
    reason: 'CLIENT',
    match: ['PLACE_ID', 'HIGH'],
    lead: 12,
  },
  {
    n: 23,
    name: 'Restaurante Fogão Mineiro',
    type: 'restaurant',
    street: 'Av. Cristóvão Colombo, 50',
    score: 70,
    status: 'IN_NEGOTIATION',
    reason: 'IN_NEGOTIATION',
    match: ['CNPJ', 'HIGH'],
  },
  {
    n: 24,
    name: 'Academia Força Total',
    type: 'gym',
    street: 'Rua Timbiras, 1800',
    score: 63,
    status: 'PROPOSAL_REJECTED',
    reason: 'PROPOSAL_REJECTED',
    match: ['DOMAIN_PHONE', 'MEDIUM'],
  },
  {
    n: 25,
    name: 'Floricultura Jardim',
    type: 'florist',
    street: 'Rua Curitiba, 820',
    score: 66,
    status: 'DO_NOT_CONTACT',
    reason: 'DO_NOT_CONTACT',
    match: ['PLACE_ID', 'HIGH'],
  },
  {
    n: 26,
    name: 'Lanchonete Ponto Certo',
    type: 'restaurant',
    street: 'Rua Guajajaras, 40',
    score: 60,
    status: 'LEAD_SAVED',
    reason: 'ALREADY_LEAD',
    match: ['DOMAIN_PHONE', 'HIGH'],
  },
  // identidade incerta: revisão humana (match LOW nunca unifica sozinho)
  {
    n: 30,
    name: 'Pet Amigo Savassi',
    type: 'pet_store',
    street: 'Rua Antônio de Albuquerque, 88',
    score: 79,
    match: ['NAME_ADDRESS', 'LOW'],
    lead: 9,
  },
  {
    n: 31,
    name: 'Clinica Vida Plena BH',
    type: 'medical_clinic',
    street: 'Rua dos Otoni, 700',
    score: 72,
    match: ['NAME_ADDRESS', 'LOW'],
    lead: 2,
  },
  {
    n: 32,
    name: 'Mercadinho Bom Preço',
    type: 'supermarket',
    street: 'Rua Itambé, 15',
    score: 55,
    match: ['NAME_ADDRESS', 'LOW'],
    lead: 3,
  },
];

function candidate(seed: Seed, i: number): LeadCandidate {
  const angle = (i * 137.5 * Math.PI) / 180;
  const dist = 0.012 + (i % 5) * 0.008;
  const d = seed.details;
  const withDetails = Boolean(d);
  const noSite = d ? d.site === null : null;
  return {
    source: 'google_places',
    place_id: `ficticio-place-${seed.n}`,
    display_name: seed.name,
    formatted_address: `${seed.street} - Belo Horizonte - MG (endereço fictício)`,
    location: {
      lat: CENTER.lat + Math.sin(angle) * dist,
      lng: CENTER.lng + Math.cos(angle) * dist,
    },
    types: [seed.type, 'establishment'],
    business_status: 'OPERATIONAL',
    fetched_at: iso(-0.1),
    expires_at: iso(30),
    fields_requested: withDetails
      ? [
          ...FIELD_MASK_SEARCH,
          'websiteUri',
          'nationalPhoneNumber',
          'rating',
          'userRatingCount',
          'photos',
        ]
      : FIELD_MASK_SEARCH,
    details: d
      ? {
          website_uri: d.site,
          national_phone_number: d.phone,
          rating: d.rating,
          user_rating_count: d.reviews,
          photo_count: Math.round(d.reviews / 20),
        }
      : null,
    signals: {
      has_website: d ? d.site !== null : null,
      website_is_social_only: d ? Boolean(d.social) : null,
      has_phone: d ? d.phone !== null : null,
      website_reachable: d ? (d.site && !d.social ? true : null) : null,
    },
    score: seed.score,
    score_breakdown: [
      {
        rule: 'NO_WEBSITE',
        points: noSite === null ? 0 : noSite || d?.social ? 30 : 0,
        reason:
          noSite === null
            ? 'Presença de site ainda não verificada (sinal, nunca filtro)'
            : noSite
              ? 'Sem site identificado'
              : d?.social
                ? 'Só tem rede social'
                : 'Tem site próprio (não descartada)',
      },
      { rule: 'CATEGORY_FIT', points: 25, reason: 'Nicho com boa aderência a serviços digitais' },
      {
        rule: 'REVIEWS',
        points: Math.max(0, seed.score - (noSite || d?.social ? 55 : 25)),
        reason: withDetails
          ? `${d!.reviews} avaliações`
          : 'Estimativa provisória sem Place Details',
      },
    ],
    rules_version: 'score-v1',
    duplicate_of_lead_id: seed.lead ? leadId(seed.lead) : null,
    company_id: seed.reason ? `62000000-0000-4000-8000-${String(seed.n).padStart(12, '0')}` : null,
    prospecting_status: seed.status ?? 'NEW',
    exclusion_reason: seed.reason ?? null,
    match: {
      method: seed.match?.[0] ?? 'NONE',
      confidence: seed.match?.[1] ?? 'NONE',
      matched_company_id:
        seed.match && seed.match[0] !== 'NONE'
          ? `62000000-0000-4000-8000-${String(seed.n).padStart(12, '0')}`
          : null,
    },
  };
}

export const mockCandidates: LeadCandidate[] = seeds.map(candidate);

export const mockRequest: ProspectingSearchRequest = {
  segment: 'Comércio local',
  city: 'Belo Horizonte - MG',
  radius_m: 10_000,
  max_calls: 7,
};

export function buildMockEstimate(request: ProspectingSearchRequest): ProspectingEstimate {
  return {
    estimate_id: MOCK_ESTIMATE_ID,
    request,
    calls_planned: Math.min(request.max_calls, Math.ceil(request.radius_m / 5000) + 2),
    sku: 'Text Search Pro (fictício)',
    field_mask: FIELD_MASK_SEARCH,
    estimated_cost: null,
    daily_budget_remaining_calls: 120,
    expires_at: iso(1 / 48),
  };
}

export const mockRun: ProspectingRun = {
  id: MOCK_RUN_ID,
  estimate_id: MOCK_ESTIMATE_ID,
  status: 'COMPLETED',
  calls_made: 5,
  candidates_count: mockCandidates.length,
  new_count: mockCandidates.filter(
    (c) => c.prospecting_status === 'NEW' && c.match.confidence !== 'LOW',
  ).length,
  filtered_count: mockCandidates.filter((c) => c.exclusion_reason).length,
  uncertain_count: mockCandidates.filter((c) => c.match.confidence === 'LOW').length,
  filtered_by_reason: mockCandidates.reduce<Record<string, number>>((acc, c) => {
    if (c.exclusion_reason) acc[c.exclusion_reason] = (acc[c.exclusion_reason] ?? 0) + 1;
    return acc;
  }, {}),
  error: null,
  created_at: iso(-0.1),
  finished_at: iso(-0.09),
};
