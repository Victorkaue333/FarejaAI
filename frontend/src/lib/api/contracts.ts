/**
 * Tipos escritos à mão a partir de docs/contracts/schemas/*.json (contratos v1).
 * Fonte da verdade: os JSON Schemas. src/lib/api/contracts.test.ts valida as fixtures
 * de mock contra esses schemas (z.fromJSONSchema), o que detecta divergência entre
 * estes tipos, as fixtures e o contrato.
 */

export const LEAD_STATUSES = [
  'NEW',
  'RESEARCHED',
  'QUALIFIED',
  'CONTACT_ALLOWED',
  'CONTACTED',
  'REPLIED',
  'INTERESTED',
  'PROPOSAL',
  'WON',
  'LOST',
  'OPTED_OUT',
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const CONVERSATION_STATES = [
  'AI_ACTIVE',
  'AUTOMATION_PAUSED',
  'HUMAN_PENDING',
  'HUMAN_ACTIVE',
  'CLOSED',
] as const;
export type ConversationState = (typeof CONVERSATION_STATES)[number];

export type AgentAction = 'RESPOND' | 'WAIT' | 'HANDOFF' | 'STOP';

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: string;
  requestId: string;
  detail?: string;
  details?: Record<string, unknown>[];
}

/* ---------- ProspectingSearch ---------- */

/**
 * Fonte dos dados: Google Places (paga; simulada quando `simulated`), OpenStreetMap (dados abertos, sem custo)
 * ou maps_scraper (coleta automatizada do Google Maps, não oficial; FR-PROS-008).
 */
export type ProspectingSource = 'google_places' | 'openstreetmap' | 'maps_scraper';

/** maps_scraper: cidade inteira (padrão) ou bairro a bairro (desligado por padrão no servidor). */
export type ScraperMode = 'city' | 'neighborhoods';

export interface ProspectingSearchRequest {
  segment: string;
  city: string;
  radius_m: number;
  max_calls: number;
  /** Só maps_scraper (as outras fontes ignoram). Padrão: city. */
  mode?: ScraperMode;
  /** Só maps_scraper: visita o site de cada empresa atrás de e-mails e redes. Padrão: false. */
  enrich_contacts?: boolean;
  /** Só maps_scraper: lê até 5 avaliações por empresa (mais lento). Padrão: false. */
  read_reviews?: boolean;
  /** Só maps_scraper, owner/admin: pula o intervalo mínimo entre buscas (auditado no servidor). */
  skip_interval?: boolean;
}

/** Contenção de volume da coleta maps_scraper (GET /v1/prospecting/source e estimativa). */
export interface ScraperQuota {
  searches_per_day: number;
  searches_left_today: number;
  max_results_per_search: number;
  min_interval_minutes: number;
  /** Próxima busca permitida pelo intervalo mínimo; null = já pode. */
  next_allowed_at: string | null;
  /** Bloqueio após captcha/erro do Google; null = sem bloqueio. */
  blocked_until: string | null;
  /** Há uma busca na fila ou rodando (1 por vez). */
  busy: boolean;
  neighborhood_mode_enabled: boolean;
}

/** GET /v1/prospecting/source — fonte configurada no servidor (antes da estimativa). */
export interface ProspectingSourceInfo {
  source: ProspectingSource;
  simulated: boolean;
  scraper_quota: ScraperQuota | null;
}

/** Etapas da coleta: Mapa → Avaliações → Sites & redes → Pronto. */
export type ScraperStage =
  'queued' | 'map' | 'reviews' | 'websites' | 'done' | 'failed' | 'blocked';

export interface ScraperProgress {
  stage: ScraperStage;
  percent: number;
  places: number;
  /** Registro "Ao vivo": últimas entradas (no máx. 50), mais antiga primeiro. */
  log: { at: string; stage: ScraperStage; message: string }[];
}

export interface ProspectingEstimate {
  estimate_id: string;
  request: ProspectingSearchRequest;
  calls_planned: number;
  sku: string;
  field_mask: string[];
  estimated_cost?: { amount: number; currency: string; price_table_version: string } | null;
  daily_budget_remaining_calls?: number | null;
  /** true quando o servidor usa a Places simulada (sem custo, empresas fictícias). */
  simulated?: boolean;
  source?: ProspectingSource;
  /** Só maps_scraper. */
  scraper_quota?: ScraperQuota | null;
  expires_at: string;
}

export type SearchRunStatus =
  'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'BUDGET_EXCEEDED';

export interface ProspectingRun {
  id: string;
  estimate_id: string;
  status: SearchRunStatus;
  calls_made: number;
  candidates_count: number;
  new_count?: number;
  filtered_count?: number;
  uncertain_count?: number;
  filtered_by_reason?: Record<string, number>;
  simulated?: boolean;
  source?: ProspectingSource;
  error?: string | null;
  created_at: string;
  finished_at?: string | null;
  /** Presente em GET /v1/prospecting/searches (histórico de caçadas). */
  request?: ProspectingSearchRequest;
  /** Só maps_scraper: progresso por etapas e registro "Ao vivo" (polling). */
  progress?: ScraperProgress | null;
}

/** Temperatura de venda de site (score-site-v1, só maps_scraper). */
export type LeadTemperature = 'hot' | 'warm' | 'cold';

/* ---------- LeadCandidate ---------- */

export const PROSPECTING_STATUSES = [
  'NEW',
  'LEAD_SAVED',
  'CONTACTED',
  'IN_NEGOTIATION',
  'PROPOSAL_REJECTED',
  'CLIENT',
  'DO_NOT_CONTACT',
] as const;
export type ProspectingStatus = (typeof PROSPECTING_STATUSES)[number];

export const EXCLUSION_REASONS = [
  'ALREADY_LEAD',
  'ALREADY_CONTACTED',
  'IN_NEGOTIATION',
  'PROPOSAL_REJECTED',
  'CLIENT',
  'DO_NOT_CONTACT',
] as const;
export type ExclusionReason = (typeof EXCLUSION_REASONS)[number];

export type MatchMethod = 'PLACE_ID' | 'CNPJ' | 'DOMAIN_PHONE' | 'NAME_ADDRESS' | 'NONE';
export type MatchConfidence = 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';

export interface LeadCandidate {
  source: ProspectingSource;
  /** true quando veio da Places simulada (empresa fictícia). */
  simulated?: boolean;
  place_id: string;
  display_name: string;
  formatted_address?: string | null;
  location?: { lat: number; lng: number } | null;
  types?: string[];
  business_status?: string | null;
  fetched_at: string;
  expires_at: string;
  fields_requested: string[];
  details?: {
    website_uri?: string | null;
    national_phone_number?: string | null;
    rating?: number | null;
    user_rating_count?: number | null;
    photo_count?: number | null;
  } | null;
  signals: {
    has_website: boolean | null;
    website_is_social_only: boolean | null;
    has_phone: boolean | null;
    website_reachable: boolean | null;
  };
  score: number;
  score_breakdown: { rule: string; points: number; reason: string }[];
  /** true enquanto o score depender de dados ainda não consultados no Place Details. */
  score_is_provisional?: boolean;
  rules_version: string;
  /** Só rules_version score-site-v1 (maps_scraper); null nas outras fontes. */
  temperature?: LeadTemperature | null;
  /**
   * Só maps_scraper, dentro do prazo de retenção (mesma política do conteúdo Google): categoria, link do
   * Maps, horário, e-mails e redes (estes só com enrich_contacts).
   */
  extras?: {
    category: string | null;
    maps_url: string | null;
    open_hours: string | null;
    emails: string[];
    socials: Partial<
      Record<'instagram' | 'facebook' | 'linkedin' | 'tiktok' | 'youtube' | 'x', string>
    >;
  } | null;
  duplicate_of_lead_id?: string | null;
  company_id?: string | null;
  prospecting_status: ProspectingStatus;
  exclusion_reason: ExclusionReason | null;
  match: {
    method: MatchMethod;
    confidence: MatchConfidence;
    matched_company_id?: string | null;
  };
}

export type CandidateView = 'new' | 'previous' | 'uncertain';

export interface CandidatesPage {
  items: LeadCandidate[];
  counts: {
    new: number;
    previous: number;
    uncertain: number;
    previous_by_reason?: Record<string, number>;
  };
  next_cursor?: string | null;
}

/* ---------- IA ---------- */

export type IntentType =
  | 'GREETING'
  | 'QUESTION_SERVICE'
  | 'QUESTION_PRICE'
  | 'INTEREST'
  | 'OBJECTION'
  | 'REQUEST_HUMAN'
  | 'PURCHASE_INTENT'
  | 'OPT_OUT'
  | 'NOT_INTERESTED'
  | 'OUT_OF_SCOPE'
  | 'UNKNOWN';

export type ObjectionType =
  | 'PRICE'
  | 'NO_BUDGET'
  | 'TIMING'
  | 'TRUST'
  | 'ALREADY_HAS_SITE'
  | 'ALREADY_HAS_SOCIAL'
  | 'ALREADY_HAS_PROVIDER'
  | 'NO_NEED'
  | 'DECISION_MAKER'
  | 'OTHER';

export interface AIClassification {
  schema_version: '1';
  run_id: string;
  model: string;
  intent: IntentType;
  intent_confidence: number;
  objections: { type: ObjectionType; confidence: number; evidence?: string }[];
  signals: { requests_human: boolean; opt_out: boolean; purchase_intent: boolean };
  /** Só sugestão: transições de LeadStatus são do backend. */
  suggested_stage?: LeadStatus | null;
  recommended_action?: AgentAction;
  rationale?: string;
  language: string;
  latency_ms?: number;
  /** Só para cliente (pós-venda): roteamento para humano, nunca funil. */
  customer_topic?: 'SUPPORT' | 'PROJECT_CHANGE' | 'NEW_SERVICE' | 'GENERAL';
}

export type GuardrailFlag =
  | 'PRICE_NOT_IN_CATALOG'
  | 'DEADLINE_PROMISE'
  | 'UNSUPPORTED_CLAIM'
  | 'PERSONAL_DATA'
  | 'OFF_TOPIC'
  | 'LOW_CONFIDENCE'
  | 'DISCOUNT_OR_PROMO';

export interface SuggestedReply {
  schema_version: '1';
  run_id: string;
  text: string;
  recommended_action: AgentAction;
  rationale?: string;
  confidence: number;
  citations: { document_id: string; document_version: number; chunk_id: string; score: number }[];
  guardrail_flags: GuardrailFlag[];
  requires_human_review: boolean;
}

export type HandoffReason =
  | 'REQUESTED_BY_CONTACT'
  | 'PURCHASE_INTENT'
  | 'LOW_CONFIDENCE'
  | 'POLICY_BLOCK'
  | 'AI_UNAVAILABLE'
  | 'MANUAL'
  | 'POST_SALE'
  | 'AMBIGUOUS_CONTACT';

export interface HumanHandoff {
  id: string;
  organization_id: string;
  conversation_id: string;
  lead_id: string;
  reason: HandoffReason;
  triggered_by: { kind: 'SYSTEM' | 'USER'; user_id?: string | null };
  summary: string;
  context?: { last_message_ids?: string[]; classification_run_id?: string | null };
  assignee_user_id?: string | null;
  state: 'PENDING' | 'ACCEPTED' | 'RETURNED_TO_AI' | 'CANCELLED';
  created_at: string;
  accepted_at?: string | null;
  closed_at?: string | null;
}

/** Resposta de POST /v1/conversations/{id}/suggestions (inline no OpenAPI). */
export interface SuggestionResult {
  classification?: AIClassification;
  suggestion?: SuggestedReply;
  decision: AgentAction;
  ai_available?: boolean;
  /** Motivo da decisão do backend (regra 1–7). */
  decision_reason?: string;
}

/** Resposta de GET /v1/ai/status (inline no OpenAPI). */
export interface AiStatus {
  engine: 'up' | 'down';
  ollama: 'reachable' | 'unreachable' | 'unknown';
  model?: string | null;
  embed_model?: string | null;
  models?: string[];
  index?: 'loaded' | 'empty' | 'error' | 'unknown';
  /** PROMPT_TEMPLATE do AI Engine; só `universal` põe o perfil da empresa no prompt. null = desconhecido. */
  prompt_template?: 'legacy' | 'universal' | null;
  /** Média das execuções reais (classify/suggest) da organização nos últimos 7 dias; null = nenhuma. */
  avg_latency_ms?: number | null;
  latency_runs?: number;
}

/** Resposta de GET /v1/messaging/status (inline no OpenAPI, FR-INT-001). Somente leitura. */
export interface MessagingStatus {
  provider: 'simulated' | 'whatsapp_gateway';
  gateway_mode?: 'simulated' | 'baileys' | null;
  real_sending_enabled: boolean;
  connection:
    | 'not_applicable'
    | 'connected'
    | 'connecting'
    | 'pairing'
    | 'disconnected'
    | 'logged_out'
    | 'auth_failed'
    | 'unreachable';
  session_id?: string | null;
  checked_at?: string;
}

/** Importação de leads por CSV (FR-LEAD-006; components.schemas LeadImport* no OpenAPI). */
export const LEAD_IMPORT_FIELDS = [
  'name',
  'phone',
  'address',
  'district',
  'city',
  'state',
  'category',
  'website',
  'instagram',
  'email',
  'cnpj',
  'notes',
  'place_id',
] as const;
export type LeadImportField = (typeof LEAD_IMPORT_FIELDS)[number];
/** Índice (0-based) da coluna de cada campo; null = não importar. */
export type LeadImportMapping = Partial<Record<LeadImportField, number | null>>;

export interface LeadImportPreview {
  encoding: 'utf-8' | 'windows-1252';
  delimiter: ',' | ';' | 'tab';
  has_header: boolean;
  columns: { index: number; name: string }[];
  sample_rows: { line: number; cells: string[] }[];
  total_rows: number;
  suggested_mapping: LeadImportMapping;
}

export interface LeadImportReportRow {
  line: number;
  outcome: 'duplicate' | 'review' | 'suppressed' | 'invalid';
  reason: string;
  existing_lead_id?: string | null;
  first_line?: number;
}

export interface LeadImportReport {
  import_id: string;
  replayed: boolean;
  total_rows: number;
  counts: {
    created: number;
    duplicates: number;
    review: number;
    suppressed: number;
    invalid: number;
  };
  rows: LeadImportReportRow[];
}
