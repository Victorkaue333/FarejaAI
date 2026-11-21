import { createHash } from 'node:crypto';

import type {
  ExclusionReason,
  LeadStatus,
  LostReason,
  MatchConfidence,
  MatchMethod,
  ProspectingStatus,
} from '@fareja/database';

/**
 * Regras puras da prospecção: normalização, score-v1 (SDD §10.1), resolução de identidade e motivo de
 * exclusão (FR-LEAD-005). Lógica portada de leads-google-automation/ai_engine/src/scoring.py, sem o
 * descarte de empresas com site (site é sinal, nunca filtro).
 */

// --- normalização ---

const E164 = /^\+[1-9][0-9]{7,14}$/;

/**
 * Telefone → E.164: só dígitos; 10 ou 11 dígitos = DDD + número nacional e sempre recebe 55 (DDD 55, do RS,
 * também); 12+ dígitos já trazem o DDI. Menos de 10 dígitos ou fora do E.164 → null (o score ainda conta a presença).
 */
export function normalizePhone(raw: string | null | undefined): string | null {
  let digits = (raw ?? '').replace(/\D/g, '');
  if (digits.length < 10) return null;
  if (digits.length <= 11) digits = `55${digits}`;
  const e164 = `+${digits}`;
  return E164.test(e164) ? e164 : null;
}

/** Telefone BR em E.164: celular (DDD + 9 + 8 dígitos) ou fixo (DDD + 2..5 + 7 dígitos); outro → null. */
export function phoneKind(e164: string | null | undefined): 'MOBILE' | 'LANDLINE' | null {
  if (!e164) return null;
  if (/^\+55[1-9]{2}9\d{8}$/.test(e164)) return 'MOBILE';
  if (/^\+55[1-9]{2}[2-5]\d{7}$/.test(e164)) return 'LANDLINE';
  return null;
}

/** Domínios de rede social e agregadores de link (lista do scoring.py). */
export const SOCIAL_DOMAINS = ['instagram.com', 'facebook.com', 'linktr.ee', 'wa.me', 'api.whatsapp.com', 'tiktok.com'];

function hostOf(url: string | null | undefined): string | null {
  const v = (url ?? '').trim();
  if (!v) return null;
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return null;
  }
}

export function isSocialOnly(url: string | null | undefined): boolean {
  const host = hostOf(url);
  return Boolean(host && SOCIAL_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`)));
}

/** Domínio próprio (sem www.); rede social → null, senão todo perfil de Instagram colidiria. */
export function normalizeDomain(url: string | null | undefined): string | null {
  const host = hostOf(url);
  if (!host || isSocialOnly(url)) return null;
  return host.replace(/^www\./, '') || null;
}

const foldText = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * Chave nome+endereço (confiança baixa): sem acento, caixa, pontuação e espaços repetidos. Gravada como
 * SHA-256 (hex) de `nome|endereço`: só serve para igualdade e não guarda nome/endereço da Places em claro
 * depois que o conteúdo vence (o job de retenção converte chaves antigas em claro pela mesma fórmula).
 */
export function nameAddressKey(name: string | null | undefined, address: string | null | undefined): string | null {
  const n = foldText(name ?? '');
  const a = foldText(address ?? '');
  return n && a ? createHash('sha256').update(`${n}|${a}`, 'utf8').digest('hex') : null;
}

// --- score-v1 ---

export const RULES_VERSION = 'score-v1';

export interface ScoreInput {
  /** null enquanto o Place Details não foi consultado (ou venceu). */
  details: {
    rating: number | null;
    userRatingCount: number | null;
    photoCount: number | null;
    phone: string | null;
  } | null;
  signals: { hasWebsite: boolean | null; websiteIsSocialOnly: boolean | null; websiteReachable: boolean | null };
}
export interface ScoreRule {
  rule: string;
  points: number;
  reason: string;
}

export function scoreV1({ details: d, signals: s }: ScoreInput) {
  const NA = 'não avaliado (Place Details pendente)';
  const breakdown: ScoreRule[] = [];
  if (!d) {
    breakdown.push(
      { rule: 'REVIEWS', points: 0, reason: NA },
      { rule: 'RATING_GOOD', points: 0, reason: NA },
      { rule: 'PHOTOS', points: 0, reason: NA },
      { rule: 'HAS_PHONE', points: 0, reason: NA },
    );
  } else {
    // Fonte sem o dado (ex.: OpenStreetMap não tem nota/avaliações/fotos): 0 ponto e o motivo diz isso, sem inventar valor.
    const NO_DATA = 'sem dado na fonte';
    const reviews = d.userRatingCount ?? 0;
    if (d.userRatingCount === null && d.rating === null)
      breakdown.push({ rule: 'REVIEWS', points: 0, reason: `avaliações: ${NO_DATA}` });
    else if (reviews > 50) breakdown.push({ rule: 'REVIEWS_HIGH', points: 40, reason: `${reviews} avaliações (> 50)` });
    else if (reviews > 10)
      breakdown.push({ rule: 'REVIEWS_MEDIUM', points: 20, reason: `${reviews} avaliações (> 10)` });
    else breakdown.push({ rule: 'REVIEWS', points: 0, reason: `${reviews} avaliações (≤ 10)` });
    const rating = d.rating ?? 0;
    breakdown.push({
      rule: 'RATING_GOOD',
      points: rating >= 4 ? 20 : 0,
      reason: d.rating === null ? `nota: ${NO_DATA}` : `nota ${rating} (meta ≥ 4,0)`,
    });
    const photos = d.photoCount ?? 0;
    breakdown.push({
      rule: 'PHOTOS',
      points: photos > 2 ? 20 : 0,
      reason: d.photoCount === null ? `fotos: ${NO_DATA}` : `${photos} fotos (meta > 2)`,
    });
    // Presença do telefone, não validade (comportamento fixado no golden do repositório de referência).
    const phone = Boolean(d.phone?.trim());
    breakdown.push({ rule: 'HAS_PHONE', points: phone ? 20 : 0, reason: phone ? 'telefone presente' : 'sem telefone' });
  }
  const info = (rule: string, v: boolean | null, yes: string, no: string) =>
    breakdown.push({ rule, points: 0, reason: v === null ? 'não verificado' : v ? yes : no });
  // Sinais de presença digital: informativos (0 ponto), nunca descartam a empresa.
  info('HAS_WEBSITE', s.hasWebsite, 'tem site', 'sem site');
  info('WEBSITE_SOCIAL_ONLY', s.websiteIsSocialOnly, 'só redes sociais', 'site próprio ou nenhum');
  info('WEBSITE_REACHABLE', s.websiteReachable, 'site responde', 'site não responde');
  const score = Math.min(
    100,
    breakdown.reduce((sum, r) => sum + r.points, 0),
  );
  return { score, breakdown, rulesVersion: RULES_VERSION };
}

// --- score-site-v1 (maps_scraper, FR-PROS-008) ---

export const SITE_RULES_VERSION = 'score-site-v1';
export type Temperature = 'hot' | 'warm' | 'cold';
export const HOT_MIN = 70;
export const WARM_MIN = 45;

/**
 * Nichos de ticket mais alto (mesma lista do grupo "Ticket mais alto" de
 * frontend/src/features/prospeccao/lib/niches.ts; o teste confere a paridade lendo o arquivo).
 */
const HIGH_TICKET = [
  /odonto|dentist|ortodont|implante/,
  /estetica|harmonizacao/,
  /clinica|medic|consultorio/,
  /fisioterap/,
  /psicolog|psicoterap/,
  /advoca|advogad|juridic/,
  /contab|contador/,
  /imobiliari|corretor de imove/,
  /arquitet/,
  /interiores/,
  /solar|fotovoltaic/,
  /construtora|incorporadora/,
  /reforma|marcenari/,
  /oficina|mecanic|auto ?center/,
  /funilari|pintura automotiva/,
  /pilates|academia/,
  /escola|curso/,
  /buffet|eventos|festas/,
  /pousada|hotel/,
  /veterinari/,
  /pet ?shop/,
];
export const isHighTicketNiche = (segment: string | null | undefined) =>
  HIGH_TICKET.some((r) => r.test(foldText(segment ?? '')));

export const temperatureOf = (score: number): Temperature =>
  score >= HOT_MIN ? 'hot' : score >= WARM_MIN ? 'warm' : 'cold';

export interface SiteScoreInput {
  segment: string;
  websiteUri: string | null;
  websiteIsSocialOnly: boolean;
  websiteReachable: boolean | null;
  rating: number | null;
  userRatingCount: number | null;
  phone: string | null;
  businessStatus: string | null;
}

/**
 * Score para vender site (0-100) e temperatura: quente ≥ 70, morno ≥ 45, frio < 45. Quem não tem site (ou só
 * tem rede social) e está ativo (avaliações, nota, telefone) num nicho de ticket alto é o melhor alvo. Empresa
 * fechada = 0. Motivos em texto no mesmo formato do score-v1 (rule, points, reason).
 */
export function scoreSiteV1(i: SiteScoreInput) {
  const b: ScoreRule[] = [];
  if (!i.websiteUri) b.push({ rule: 'NO_WEBSITE', points: 50, reason: 'sem site: precisa de um' });
  else if (i.websiteIsSocialOnly)
    b.push({ rule: 'SOCIAL_ONLY', points: 40, reason: 'só rede social no lugar do site' });
  else if (i.websiteReachable === false) b.push({ rule: 'WEBSITE_DOWN', points: 25, reason: 'site não responde' });
  else b.push({ rule: 'HAS_WEBSITE', points: 0, reason: 'já tem site próprio' });
  const reviews = i.userRatingCount;
  if (reviews === null) b.push({ rule: 'REVIEWS', points: 0, reason: 'avaliações: sem dado na fonte' });
  else if (reviews >= 50)
    b.push({ rule: 'REVIEWS_HIGH', points: 15, reason: `${reviews} avaliações (≥ 50): empresa ativa` });
  else if (reviews >= 10) b.push({ rule: 'REVIEWS_MEDIUM', points: 8, reason: `${reviews} avaliações (≥ 10)` });
  else b.push({ rule: 'REVIEWS', points: 0, reason: `${reviews} avaliações (< 10)` });
  b.push({
    rule: 'RATING_GOOD',
    points: i.rating !== null && i.rating >= 4 ? 10 : 0,
    reason: i.rating === null ? 'nota: sem dado na fonte' : `nota ${i.rating} (meta ≥ 4,0)`,
  });
  const phone = Boolean(i.phone?.trim());
  b.push({ rule: 'HAS_PHONE', points: phone ? 10 : 0, reason: phone ? 'telefone para contato' : 'sem telefone' });
  const high = isHighTicketNiche(i.segment);
  b.push({
    rule: 'HIGH_TICKET_NICHE',
    points: high ? 15 : 0,
    reason: high ? 'nicho de ticket mais alto' : 'nicho fora da lista de ticket alto',
  });
  const closed = /^CLOSED/.test(i.businessStatus ?? '');
  if (closed) b.push({ rule: 'CLOSED', points: -100, reason: 'empresa fechada no Google Maps' });
  const score = Math.max(
    0,
    Math.min(
      100,
      b.reduce((sum, r) => sum + r.points, 0),
    ),
  );
  return { score, breakdown: b, rulesVersion: SITE_RULES_VERSION, temperature: temperatureOf(score) };
}

// --- identidade (FR-LEAD-005) ---

export interface MatchCandidates<T> {
  byPlaceId?: T | null;
  byCnpj?: T | null;
  byDomainPhone?: T | null;
  byNameAddress?: T | null;
}
export interface IdentityMatch<T> {
  method: MatchMethod;
  confidence: MatchConfidence;
  matched: T | null;
  /** true = é a mesma empresa (usa a linha existente); false = linha própria (+ revisão se houver suspeita). */
  sameCompany: boolean;
}

/**
 * Níveis: place_id (alta) → CNPJ obtido legitimamente (alta) → domínio + telefone (média) → nome +
 * endereço (baixa). Só alta confiança unifica; média e baixa ficam em linha própria com revisão
 * (company_match_reviews), e a média herda o motivo de exclusão da empresa suspeita.
 */
export function resolveIdentity<T>(c: MatchCandidates<T>): IdentityMatch<T> {
  if (c.byPlaceId) return { method: 'PLACE_ID', confidence: 'HIGH', matched: c.byPlaceId, sameCompany: true };
  if (c.byCnpj) return { method: 'CNPJ', confidence: 'HIGH', matched: c.byCnpj, sameCompany: true };
  if (c.byDomainPhone)
    return { method: 'DOMAIN_PHONE', confidence: 'MEDIUM', matched: c.byDomainPhone, sameCompany: false };
  if (c.byNameAddress)
    return { method: 'NAME_ADDRESS', confidence: 'LOW', matched: c.byNameAddress, sameCompany: false };
  return { method: 'NONE', confidence: 'NONE', matched: null, sameCompany: false };
}

// --- exclusão ---

/** Prioridade (maior primeiro) quando a empresa tem mais de um motivo. */
export const EXCLUSION_PRIORITY: readonly ExclusionReason[] = [
  'DO_NOT_CONTACT',
  'CLIENT',
  'PROPOSAL_REJECTED',
  'IN_NEGOTIATION',
  'ALREADY_CONTACTED',
  'ALREADY_LEAD',
];

export const topExclusion = (reasons: (ExclusionReason | null | undefined)[]): ExclusionReason | null =>
  EXCLUSION_PRIORITY.find((r) => reasons.includes(r)) ?? null;

export interface CommercialState {
  prospectingStatus: ProspectingStatus;
  lead: { status: LeadStatus; lostReason: LostReason | null } | null;
  /** Supressão ativa da empresa, do lead ou do telefone normalizado. */
  suppressed: boolean;
}

/**
 * Situação comercial → motivo de exclusão. Lê lead, supressões e prospecting_status juntos: o status da
 * empresa sozinho não basta (supressão criada em /compliance não o altera; LOST sem PROPOSAL_REJECTED também não).
 */
export function exclusionFor(s: CommercialState): ExclusionReason | null {
  const ps = s.prospectingStatus;
  const st = s.lead?.status;
  const reasons: ExclusionReason[] = [];
  if (s.suppressed || ps === 'DO_NOT_CONTACT' || st === 'OPTED_OUT') reasons.push('DO_NOT_CONTACT');
  if (ps === 'CLIENT' || st === 'WON') reasons.push('CLIENT');
  if (ps === 'PROPOSAL_REJECTED' || (st === 'LOST' && s.lead?.lostReason === 'PROPOSAL_REJECTED'))
    reasons.push('PROPOSAL_REJECTED');
  if (ps === 'IN_NEGOTIATION' || st === 'INTERESTED' || st === 'PROPOSAL') reasons.push('IN_NEGOTIATION');
  if (ps === 'CONTACTED' || st === 'CONTACTED' || st === 'REPLIED') reasons.push('ALREADY_CONTACTED');
  if (ps === 'LEAD_SAVED' || s.lead) reasons.push('ALREADY_LEAD');
  return topExclusion(reasons);
}

/** Situação comercial exibida no candidato (LeadCandidate.prospecting_status). */
export const STATUS_FOR_EXCLUSION: Record<ExclusionReason, ProspectingStatus> = {
  DO_NOT_CONTACT: 'DO_NOT_CONTACT',
  CLIENT: 'CLIENT',
  PROPOSAL_REJECTED: 'PROPOSAL_REJECTED',
  IN_NEGOTIATION: 'IN_NEGOTIATION',
  ALREADY_CONTACTED: 'CONTACTED',
  ALREADY_LEAD: 'LEAD_SAVED',
};

/** Visões disjuntas de candidatos: novas, já prospectadas e incertas (revisão pendente). */
export type CandidateBucket = 'new' | 'previous' | 'uncertain';
export function bucketOf(exclusion: ExclusionReason | null, confidence: MatchConfidence): CandidateBucket {
  if (exclusion) return 'previous';
  return confidence === 'LOW' || confidence === 'MEDIUM' ? 'uncertain' : 'new';
}
