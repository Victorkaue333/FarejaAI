import type {
  LeadCandidate,
  LeadTemperature,
  ProspectingEstimate,
  ProspectingRun,
  ProspectingSearchRequest,
  ScraperProgress,
  ScraperQuota,
  ScraperStage,
} from '@/lib/api/contracts';
import { leadId } from '@/features/crm/mocks/leads';

/**
 * Cenário FICTÍCIO da fonte maps_scraper (NEXT_PUBLIC_MOCK_PROSPECTING_SOURCE=maps_scraper): empresas,
 * telefones, e-mails e redes inventados; nada veio do Google Maps. Usado pela demonstração e pelos prints.
 */

const CENTER = { lat: -19.9245, lng: -43.9352 };
const iso = (minutesFromNow: number) =>
  new Date(Date.now() + minutesFromNow * 60_000).toISOString();

export const scraperQuotaSeed: ScraperQuota = {
  searches_per_day: 5,
  searches_left_today: 3,
  max_results_per_search: 60,
  min_interval_minutes: 10,
  next_allowed_at: null,
  blocked_until: null,
  busy: false,
  neighborhood_mode_enabled: false,
};

type Seed = {
  name: string;
  category: string;
  street: string;
  site: 'none' | 'social' | 'own';
  phone: string | null;
  rating: number | null;
  reviews: number;
  emails?: string[];
  socials?: NonNullable<LeadCandidate['extras']>['socials'];
  /** Já é lead no CRM (dedup global, FR-LEAD-005). */
  lead?: number;
};

const HIGH_TICKET = new Set([
  'Clínica odontológica',
  'Estética e harmonização facial',
  'Advocacia',
  'Arquitetura',
  'Energia solar',
  'Clínica veterinária',
]);

const liveSeeds: Seed[] = [
  {
    name: 'Sorriso Pleno Odontologia',
    category: 'Clínica odontológica',
    street: 'Rua da Bahia, 1020',
    site: 'none',
    phone: '(31) 5555-0301',
    rating: 4.8,
    reviews: 214,
    emails: ['contato@sorrisopleno.exemplo'],
    socials: { instagram: 'https://instagram.com/sorrisopleno.exemplo' },
  },
  {
    name: 'Studio Harmonia Facial',
    category: 'Estética e harmonização facial',
    street: 'Av. do Contorno, 6100',
    site: 'social',
    phone: '(31) 5555-0302',
    rating: 4.9,
    reviews: 132,
    socials: { instagram: 'https://instagram.com/harmonia.exemplo' },
  },
  {
    name: 'Clínica Dental Savassi',
    category: 'Clínica odontológica',
    street: 'Rua Pernambuco, 880',
    site: 'own',
    phone: '(31) 5555-0303',
    rating: 4.3,
    reviews: 58,
    emails: ['agenda@dentalsavassi.exemplo'],
    socials: { facebook: 'https://facebook.com/dentalsavassi.exemplo' },
  },
  {
    name: 'Vet Amigo Fiel',
    category: 'Clínica veterinária',
    street: 'Rua Grão Pará, 410',
    site: 'none',
    phone: '(31) 5555-0304',
    rating: 4.6,
    reviews: 12,
  },
  {
    name: 'Advocacia Prado & Lima',
    category: 'Advocacia',
    street: 'Av. Afonso Pena, 3100',
    site: 'own',
    phone: '(31) 5555-0305',
    rating: 5,
    reviews: 9,
    emails: ['escritorio@pradolima.exemplo'],
  },
  {
    name: 'Odonto Família BH',
    category: 'Clínica odontológica',
    street: 'Rua Ceará, 77',
    site: 'social',
    phone: null,
    rating: 3.8,
    reviews: 41,
    socials: { facebook: 'https://facebook.com/odontofamilia.exemplo' },
  },
  {
    name: 'Sol Forte Energia',
    category: 'Energia solar',
    street: 'Av. Amazonas, 2300',
    site: 'none',
    phone: '(31) 5555-0307',
    rating: 4.7,
    reviews: 33,
  },
  {
    name: 'Atelier Casa Arquitetura',
    category: 'Arquitetura',
    street: 'Rua Tomé de Souza, 150',
    site: 'own',
    phone: '(31) 5555-0308',
    rating: 4.9,
    reviews: 87,
    emails: ['ola@ateliercasa.exemplo'],
    socials: { instagram: 'https://instagram.com/ateliercasa.exemplo' },
  },
  {
    name: 'Clínica Riso Leve',
    category: 'Clínica odontológica',
    street: 'Rua Paraíba, 940',
    site: 'none',
    phone: '(31) 5555-0309',
    rating: 4.1,
    reviews: 17,
    lead: 4,
  },
  {
    name: 'Estética Bella Pele',
    category: 'Estética e harmonização facial',
    street: 'Rua Sergipe, 610',
    site: 'social',
    phone: '(31) 5555-0310',
    rating: 4.5,
    reviews: 64,
    socials: { instagram: 'https://instagram.com/bellapele.exemplo' },
  },
  {
    name: 'Implante Center Funcionários',
    category: 'Clínica odontológica',
    street: 'Rua Alagoas, 1200',
    site: 'own',
    phone: '(31) 5555-0311',
    rating: 4.6,
    reviews: 301,
    emails: ['recepcao@implantecenter.exemplo'],
    socials: {
      instagram: 'https://instagram.com/implantecenter.exemplo',
      youtube: 'https://youtube.com/@implantecenter.exemplo',
    },
  },
  {
    name: 'Pet Care Lourdes',
    category: 'Clínica veterinária',
    street: 'Rua Curitiba, 2050',
    site: 'social',
    phone: '(31) 5555-0312',
    rating: 4.4,
    reviews: 26,
    socials: { instagram: 'https://instagram.com/petcarelourdes.exemplo' },
  },
];

// Caçada antiga (histórico): mesmas regras, outra cidade.
const pastSeeds: Seed[] = [
  {
    name: 'Contagem Odonto Center',
    category: 'Clínica odontológica',
    street: 'Av. João César de Oliveira, 900',
    site: 'none',
    phone: '(31) 5555-0401',
    rating: 4.7,
    reviews: 96,
  },
  {
    name: 'Sorria Mais Eldorado',
    category: 'Clínica odontológica',
    street: 'Rua Rio Comprido, 230',
    site: 'social',
    phone: '(31) 5555-0402',
    rating: 4.2,
    reviews: 22,
  },
  {
    name: 'Dentes de Ouro Industrial',
    category: 'Clínica odontológica',
    street: 'Av. Babita Camargos, 1500',
    site: 'own',
    phone: '(31) 5555-0403',
    rating: 3.9,
    reviews: 14,
  },
  {
    name: 'Clínica Sorriso Novo',
    category: 'Clínica odontológica',
    street: 'Rua Itaú, 45',
    site: 'none',
    phone: null,
    rating: null,
    reviews: 0,
  },
];

/** Regras fictícias espelhando o espírito do score-site-v1 (motivos em texto, temperatura pelo total). */
function scoreOf(s: Seed): { score: number; breakdown: LeadCandidate['score_breakdown'] } {
  const breakdown: LeadCandidate['score_breakdown'] = [];
  if (s.site === 'none') breakdown.push({ rule: 'NO_WEBSITE', points: 35, reason: 'Sem site' });
  if (s.site === 'social')
    breakdown.push({
      rule: 'SOCIAL_ONLY',
      points: 25,
      reason: 'Só rede social no lugar do site',
    });
  if (s.site === 'own')
    breakdown.push({ rule: 'HAS_WEBSITE', points: 0, reason: 'Tem site próprio (não descartada)' });
  if (HIGH_TICKET.has(s.category))
    breakdown.push({ rule: 'HIGH_TICKET', points: 15, reason: 'Nicho de ticket mais alto' });
  if (s.rating != null && s.rating >= 4.5 && s.reviews >= 50)
    breakdown.push({
      rule: 'ACTIVE_BUSINESS',
      points: 15,
      reason: `Nota ${s.rating.toLocaleString('pt-BR')} com ${s.reviews} avaliações: negócio ativo`,
    });
  if (s.reviews < 20)
    breakdown.push({
      rule: 'FEW_REVIEWS',
      points: 10,
      reason: `Poucas avaliações (${s.reviews}): espaço para prova social`,
    });
  if (s.phone)
    breakdown.push({ rule: 'HAS_PHONE', points: 10, reason: 'Tem telefone para contato' });
  if (s.emails?.length)
    breakdown.push({ rule: 'HAS_EMAIL', points: 5, reason: 'E-mail encontrado no site' });
  return {
    score: Math.min(
      100,
      breakdown.reduce((a, r) => a + r.points, 0),
    ),
    breakdown,
  };
}

const temperatureOf = (score: number): LeadTemperature =>
  score >= 60 ? 'hot' : score >= 35 ? 'warm' : 'cold';

function candidate(s: Seed, i: number, prefix: string, city: string): LeadCandidate {
  const angle = (i * 137.5 * Math.PI) / 180;
  const dist = 0.006 + (i % 6) * 0.006;
  const { score, breakdown } = scoreOf(s);
  const site =
    s.site === 'none'
      ? null
      : s.site === 'social'
        ? (s.socials?.instagram ?? s.socials?.facebook ?? null)
        : `https://${s.name
            .toLowerCase()
            .normalize('NFD')
            .replace(/[^a-z]/g, '')}.exemplo`;
  return {
    source: 'maps_scraper',
    place_id: `ficticio-maps-${prefix}-${i + 1}`,
    display_name: s.name,
    formatted_address: `${s.street} - ${city} (endereço fictício)`,
    location: {
      lat: CENTER.lat + Math.sin(angle) * dist,
      lng: CENTER.lng + Math.cos(angle) * dist,
    },
    types: [],
    business_status: 'OPERATIONAL',
    fetched_at: iso(-5),
    expires_at: iso(60 * 24 * 30),
    fields_requested: ['title', 'category', 'address', 'phone', 'website', 'rating', 'reviews'],
    details: {
      website_uri: site,
      national_phone_number: s.phone,
      rating: s.rating,
      user_rating_count: s.reviews,
      photo_count: null,
    },
    signals: {
      has_website: s.site !== 'none',
      website_is_social_only: s.site === 'social',
      has_phone: s.phone !== null,
      website_reachable: s.site === 'own' ? true : null,
    },
    score,
    score_breakdown: breakdown,
    score_is_provisional: false,
    rules_version: 'score-site-v1',
    temperature: temperatureOf(score),
    extras: {
      category: s.category,
      maps_url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.name)}`,
      open_hours: 'Seg a sex, 8h às 18h · Sáb, 8h às 12h',
      emails: s.emails ?? [],
      socials: s.socials ?? {},
    },
    duplicate_of_lead_id: s.lead ? leadId(s.lead) : null,
    company_id: s.lead ? `63000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}` : null,
    prospecting_status: s.lead ? 'LEAD_SAVED' : 'NEW',
    exclusion_reason: s.lead ? 'ALREADY_LEAD' : null,
    match: s.lead
      ? { method: 'NAME_ADDRESS', confidence: 'HIGH', matched_company_id: null }
      : { method: 'NONE', confidence: 'NONE', matched_company_id: null },
  };
}

/** Empresas reveladas, na ordem de chegada, por uma caçada nova. */
export const scraperLiveCandidates = liveSeeds.map((s, i) =>
  candidate(s, i, 'live', 'Belo Horizonte - MG'),
);
const pastCandidates = pastSeeds.map((s, i) => candidate(s, i + 3, 'past', 'Contagem - MG'));

const pastRequest: ProspectingSearchRequest = {
  segment: 'Clínica odontológica',
  city: 'Contagem - MG',
  radius_m: 10_000,
  max_calls: 7,
  mode: 'city',
  enrich_contacts: false,
  read_reviews: false,
};

const log = (minutes: number, stage: ScraperStage, message: string) => ({
  at: iso(minutes),
  stage,
  message,
});

/** Histórico de caçadas do cenário (mais recente primeiro) e as empresas de cada uma. */
export function scraperHistory(): { run: ProspectingRun; placeIds: string[] }[] {
  const hunts: { run: ProspectingRun; placeIds: string[] }[] = [
    {
      run: {
        id: '64000000-0000-4000-8000-000000000002',
        estimate_id: '65000000-0000-4000-8000-000000000002',
        status: 'FAILED',
        calls_made: 0,
        candidates_count: 0,
        source: 'maps_scraper',
        error: 'O Google pediu verificação (captcha). Coleta pausada por 2 horas.',
        created_at: iso(-60 * 26),
        finished_at: iso(-60 * 26 + 2),
        request: { ...pastRequest, segment: 'Advocacia', city: 'Belo Horizonte - MG' },
        progress: {
          stage: 'blocked',
          percent: 12,
          places: 0,
          log: [
            log(-60 * 26, 'queued', 'Caçada na fila'),
            log(-60 * 26 + 1, 'map', 'Mapa: abrindo a busca no Google Maps'),
            log(-60 * 26 + 2, 'blocked', 'O Google pediu verificação; coleta pausada'),
          ],
        },
      },
      placeIds: [],
    },
    {
      run: {
        id: '64000000-0000-4000-8000-000000000001',
        estimate_id: '65000000-0000-4000-8000-000000000001',
        status: 'COMPLETED',
        calls_made: 1,
        candidates_count: pastCandidates.length,
        new_count: pastCandidates.length,
        filtered_count: 0,
        uncertain_count: 0,
        source: 'maps_scraper',
        error: null,
        created_at: iso(-60 * 5),
        finished_at: iso(-60 * 5 + 4),
        request: pastRequest,
        progress: {
          stage: 'done',
          percent: 100,
          places: pastCandidates.length,
          log: [
            log(-60 * 5, 'queued', 'Caçada na fila'),
            log(-60 * 5 + 1, 'map', `Mapa: ${pastCandidates.length} empresas encontradas`),
            log(-60 * 5 + 4, 'done', `Pronto: ${pastCandidates.length} empresas`),
          ],
        },
      },
      placeIds: pastCandidates.map((c) => c.place_id),
    },
  ];
  return hunts.sort((a, b) => b.run.created_at.localeCompare(a.run.created_at));
}

export const scraperAllCandidates = [...scraperLiveCandidates, ...pastCandidates];

export function buildScraperEstimate(
  request: ProspectingSearchRequest,
  quota: ScraperQuota,
): ProspectingEstimate {
  return {
    estimate_id: crypto.randomUUID(),
    request: {
      ...request,
      mode: request.mode ?? 'city',
      enrich_contacts: request.enrich_contacts ?? false,
      read_reviews: request.read_reviews ?? false,
    },
    calls_planned: 1,
    sku: 'Google Maps (coleta automatizada, fictícia)',
    field_mask: [],
    estimated_cost: null,
    daily_budget_remaining_calls: null,
    simulated: false,
    source: 'maps_scraper',
    scraper_quota: structuredClone(quota),
    expires_at: iso(30),
  };
}

/**
 * Avança a caçada em uma consulta (o polling da tela): Mapa revela empresas aos poucos, depois
 * Avaliações e Sites & redes (só se pedidos) e Pronto. `progress.places` = empresas já reveladas.
 */
export function advanceScraperRun(run: ProspectingRun, poll: number): void {
  const total = scraperLiveCandidates.length;
  const req = run.request;
  const plan: { stage: ScraperStage; polls: number }[] = [
    { stage: 'queued', polls: 1 },
    { stage: 'map', polls: 5 },
    ...(req?.read_reviews ? [{ stage: 'reviews' as const, polls: 2 }] : []),
    ...(req?.enrich_contacts ? [{ stage: 'websites' as const, polls: 2 }] : []),
  ];
  const totalPolls = plan.reduce((a, p) => a + p.polls, 0);
  let left = poll;
  let stage: ScraperStage = 'done';
  let inStage = 0;
  for (const p of plan) {
    if (left <= p.polls) {
      stage = p.stage;
      inStage = left;
      break;
    }
    left -= p.polls;
  }
  const mapPolls = 5;
  const places =
    stage === 'queued' ? 0 : stage === 'map' ? Math.round((total * inStage) / mapPolls) : total;
  const progress: ScraperProgress = run.progress ?? { stage, percent: 0, places: 0, log: [] };
  const prevStage = progress.stage;
  progress.stage = stage;
  progress.places = places;
  progress.percent = stage === 'done' ? 100 : Math.min(99, Math.round((poll / totalPolls) * 100));
  const hot = scraperLiveCandidates.slice(0, places).filter((c) => c.temperature === 'hot').length;
  const message =
    stage === 'queued'
      ? 'Caçada na fila'
      : stage === 'map'
        ? `Mapa: ${places} de até ${total} empresas encontradas (${hot} quentes)`
        : stage === 'reviews'
          ? `Avaliações: lendo até 5 avaliações de ${inStage === 1 ? 'metade' : 'todas'} as empresas`
          : stage === 'websites'
            ? `Sites & redes: visitando sites atrás de e-mails e redes (${inStage}/2)`
            : `Pronto: ${total} empresas, ${hot} quentes`;
  if (prevStage !== stage || stage !== 'done') progress.log.push(log(0, stage, message));
  progress.log = progress.log.slice(-50);
  run.progress = progress;
  run.status = stage === 'done' ? 'COMPLETED' : stage === 'queued' ? 'QUEUED' : 'RUNNING';
  run.candidates_count = places;
  if (stage === 'done') {
    run.calls_made = 1;
    run.new_count = scraperLiveCandidates.filter((c) => !c.exclusion_reason).length;
    run.filtered_count = total - run.new_count;
    run.finished_at = new Date().toISOString();
  }
}
