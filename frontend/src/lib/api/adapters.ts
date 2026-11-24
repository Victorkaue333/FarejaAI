/**
 * Formato REAL das respostas do backend (capturado em src/lib/api/__fixtures__/live/) e o
 * mapeamento para os tipos de tela de provisional.ts. Toda resposta do modo api passa por
 * um schema daqui: formato inesperado vira ApiError (estado de erro), nunca crash de render.
 * Os schemas exigem só o que a tela usa; campos extras são ignorados.
 */
import { z } from 'zod';
import { cityOf, nicheLabel } from '@/features/prospeccao/lib/display';
import { handoffReasonLabel, UNIDENTIFIED_LEAD_NAME } from '@/lib/labels';
import { apiFetch, newId } from './client';
import { CONVERSATION_STATES, LEAD_STATUSES, type HandoffReason } from './contracts';
import { ApiError } from './errors';
import type {
  AnalyticsSummary,
  AppNotification,
  Conversation,
  KnowledgeDocument,
  Lead,
  Message,
  Opportunity,
  Session,
  StudioProject,
  StudioTemplate,
} from './provisional';

const text = z.string();
const opt = <T extends z.ZodType>(s: T) => s.nullish().transform((v) => v ?? null);
const counts = z
  .record(z.string(), z.number())
  .nullish()
  .transform((v) => v ?? {});

/** HumanHandoff.schema.json (handoff aberto da conversa). */
const handoffWire = z.object({
  id: text,
  organization_id: text,
  conversation_id: text,
  lead_id: text,
  reason: z.enum(Object.keys(handoffReasonLabel) as [HandoffReason, ...HandoffReason[]]),
  triggered_by: z.object({ kind: z.enum(['SYSTEM', 'USER']), user_id: opt(text) }),
  summary: text,
  assignee_user_id: opt(text),
  state: z.enum(['PENDING', 'ACCEPTED', 'RETURNED_TO_AI', 'CANCELLED']),
  created_at: text,
  accepted_at: opt(text),
  closed_at: opt(text),
});

export const wire = {
  session: z.object({
    user: z.object({ id: text, email: text, display_name: opt(text) }),
    /** null para conta ainda sem organização (rota com AllowNoOrg); antes isso derrubava a sessão. */
    organization: z.object({ id: text, name: text }).nullable(),
    role: z.enum(['owner', 'admin', 'sales', 'viewer']),
  }),
  lead: z.object({
    id: text,
    status: z.enum(LEAD_STATUSES),
    tags: z.array(text).nullish(),
    score: z.number(),
    rules_version: text,
    /** Só no detalhe (GET /v1/leads/{id}). */
    score_breakdown: z.array(z.object({ rule: text, points: z.number(), reason: text })).nullish(),
    /** ADR-04: nome resolvido pelo backend (Google no prazo → contato da conversa → null). */
    display_name: opt(text),
    identity_source: z
      .enum(['confirmed', 'google_places', 'conversation', 'unidentified'])
      .nullish(),
    contact: opt(
      z.object({
        is_simulated: z.boolean().nullish(),
        address: opt(text),
        address_source: z.enum(['GOOGLE_PLACES', 'CHANNEL', 'OPENSTREETMAP']).nullish(),
      }),
    ),
    confirmed_name: opt(text),
    name_review_required: z.boolean().nullish(),
    name_candidates: opt(z.object({ whatsapp: opt(text), google: opt(text) })),
    company: z.object({
      place_id: opt(text),
      /** null depois que o conteúdo da Google expira (PLACES_CONTENT_TTL_HOURS). */
      display_name: opt(text),
      formatted_address: opt(text),
      types: z.array(text).nullish(),
      website_uri: opt(text),
      national_phone_number: opt(text),
    }),
    owner_user_id: opt(text),
    updated_at: text,
  }),
  opportunity: z.object({
    id: text,
    lead_id: text,
    title: text,
    stage: text,
    expected_value: opt(z.number()),
    currency: text,
    /** Mensagem mais recente (entrada ou saída) do lead; ausente em backend antigo. */
    last_contact_at: opt(text),
    /** Tarefa aberta com data mais próxima (FR-CRM-002). */
    next_action: opt(z.object({ description: opt(text), due_at: text })),
  }),
  conversation: z.object({
    id: text,
    lead_id: text,
    state: z.enum(CONVERSATION_STATES),
    channel: z.enum(['SIMULATED', 'WHATSAPP', 'EMAIL', 'PHONE']).nullish(),
    contact_ready: z.boolean().nullish(),
    contact_permission: z.boolean().nullish(),
    contact_name: opt(text),
    last_inbound_at: opt(text),
    last_outbound_at: opt(text),
    /** Lista e detalhe (FR-MSG-001); ausentes em POST /v1/conversations. */
    last_message_preview: opt(text),
    last_message_at: opt(text),
    unread_count: z.number().nullish(),
    /** FR-MSG-005 (2026-11-24); ausentes em backend antigo = não favorita, não arquivada. */
    is_favorite: z.boolean().nullish(),
    is_archived: z.boolean().nullish(),
    // motivo desconhecido não derruba a lista: só some o aviso de handoff
    handoff: handoffWire.nullish().catch(null),
    created_at: text,
    updated_at: text,
  }),
  message: z.object({
    id: text,
    conversation_id: text,
    direction: z.enum(['INBOUND', 'OUTBOUND']),
    author_kind: z.enum(['CONTACT', 'AGENT', 'HUMAN', 'SYSTEM']),
    body: text,
    status: opt(text),
    author_user_id: opt(text),
    is_simulated: z.boolean().nullish(),
    created_at: text,
  }),
  notification: z.object({
    id: text,
    type: text,
    resource_type: opt(text),
    resource_id: opt(text),
    payload: z.record(z.string(), z.unknown()).nullish(),
    read_at: opt(text),
    created_at: text,
  }),
  analytics: z.object({
    generated_at: text,
    window_days: z.number(),
    leads_by_status: counts,
    opportunities_by_stage: counts,
    conversations_by_state: counts,
    won_expected_value: opt(z.number()),
  }),
  template: z.object({ id: text, name: text, license: opt(text) }),
  project: z.object({
    id: text,
    opportunity_id: text,
    template_id: text,
    company_name: text,
    status: z.enum(['DRAFT', 'IN_PROGRESS', 'DELIVERED', 'CANCELLED']),
    created_at: text,
  }),
  knowledgeDocument: z.object({
    id: text,
    title: text,
    kind: z.enum(['PLAYBOOK', 'FAQ', 'SERVICE', 'POLICY']),
    version: z.number(),
    index_status: z.enum(['PENDING', 'INDEXED', 'FAILED']),
    created_at: text,
  }),
};

export const pageOf = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), next_cursor: opt(text) });

/** Valida a resposta; fora do formato → ApiError que a tela mostra como erro. */
export function parseWire<S extends z.ZodType>(schema: S, raw: unknown, what: string): z.output<S> {
  const result = schema.safeParse(raw);
  if (result.success) return result.data;
  const issues = result.error.issues
    .slice(0, 3)
    .map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`)
    .join('; ');
  throw new ApiError({
    type: 'about:blank',
    title: 'Resposta do servidor em formato inesperado',
    status: 502,
    code: 'RESPONSE_SHAPE_MISMATCH',
    requestId: newId(),
    detail: `${what} veio em formato inesperado (${issues}).`,
  });
}

// shortcut: teto de 20 páginas × 100 itens por lista; trocar por paginação na tela se passar disso.
const MAX_PAGES = 20;

/** Segue next_cursor das rotas paginadas (CursorQuery: limit ≤ 100). */
export async function fetchAll<S extends z.ZodType>(
  path: string,
  item: S,
  what: string,
  query: Record<string, string | undefined> = {},
): Promise<z.output<S>[]> {
  return (await fetchAllPages(path, item, what, query)).items;
}

/** Como fetchAll, dizendo se parou no teto com páginas sobrando (`truncated`): a tela avisa em vez de cortar calada. */
export async function fetchAllPages<S extends z.ZodType>(
  path: string,
  item: S,
  what: string,
  query: Record<string, string | undefined> = {},
): Promise<{ items: z.output<S>[]; truncated: boolean }> {
  const items: z.output<S>[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < MAX_PAGES; i++) {
    const raw = await apiFetch<unknown>(path, { query: { ...query, limit: 100, cursor } });
    const page = parseWire(pageOf(item), raw, what);
    items.push(...page.items);
    if (!page.next_cursor) return { items, truncated: false };
    cursor = page.next_cursor;
  }
  return { items, truncated: true };
}

/**
 * Lista (ou índice) que veio incompleta: a marca fica no próprio valor, então o tipo das telas continua
 * `T[]`. Só é posta quando true (array com chave extra perde o structural sharing do React Query só aí).
 */
export const markTruncated = <T extends object>(value: T, truncated: boolean): T =>
  truncated ? Object.assign(value, { truncated: true as const }) : value;
export const isTruncated = (value: unknown) =>
  (value as { truncated?: unknown } | null | undefined)?.truncated === true;

type Wire<K extends keyof typeof wire> = z.output<(typeof wire)[K]>;

export const toSession = (w: Wire<'session'>): Session => ({
  user: { id: w.user.id, name: w.user.display_name ?? w.user.email, email: w.user.email },
  organization: w.organization ?? { id: '', name: 'Sem organização' },
  role: w.role,
});

export const toLead = (w: Wire<'lead'>): Lead => ({
  id: w.id,
  // Nunca inventar nome: sem Google no prazo e sem contato da conversa → rótulo explícito.
  company_name: w.display_name ?? w.company.display_name ?? UNIDENTIFIED_LEAD_NAME,
  identity_source:
    w.identity_source ??
    ((w.display_name ?? w.company.display_name) ? 'google_places' : 'unidentified'),
  niche: nicheLabel({ types: w.company.types ?? [] }),
  city: cityOf(w.company),
  status: w.status,
  score: w.score,
  score_breakdown: w.score_breakdown ?? [],
  rules_version: w.rules_version,
  tags: w.tags ?? [],
  // Nome do responsável vem da lista de membros (withOwner em features/crm/api/crm.ts).
  owner_name: null,
  website_uri: w.company.website_uri,
  // Número próprio do CRM (o cliente usou no canal ou uma pessoa corrigiu) vence o da Google.
  phone:
    w.contact?.address_source === 'CHANNEL' && w.contact.address
      ? w.contact.address
      : w.company.national_phone_number,
  place_id: w.company.place_id,
  // A conversa mais recente pode estar CLOSED; o drawer segue com "Iniciar conversa" (POST devolve a aberta).
  conversation_id: null,
  contact_simulated: w.contact?.is_simulated ?? false,
  updated_at: w.updated_at,
  confirmed_name: w.confirmed_name,
  name_review_required: w.name_review_required ?? false,
  name_candidates: {
    whatsapp: w.name_candidates?.whatsapp ?? null,
    google: w.name_candidates?.google ?? null,
  },
  contact_address_source: w.contact?.address_source ?? null,
});

export const toOpportunity = (w: Wire<'opportunity'>, lead: Lead): Opportunity => ({
  id: w.id,
  lead_id: w.lead_id,
  lead,
  title: w.title,
  value_amount: w.expected_value,
  currency: 'BRL',
  next_action: w.next_action
    ? { label: w.next_action.description ?? 'Próxima ação', due_at: w.next_action.due_at }
    : null,
  last_contact_at: w.last_contact_at,
  // O histórico vem sob demanda (GET /v1/leads/{id}/timeline; useLeadTimeline).
  activities: [],
  studio_project_id: null,
});

const latest = (...isos: (string | null)[]) =>
  isos.filter((v): v is string => !!v).sort((a, b) => b.localeCompare(a))[0];

export const toConversation = (w: Wire<'conversation'>, lead: Lead): Conversation => ({
  id: w.id,
  lead_id: w.lead_id,
  company_name: lead.company_name,
  identity_source: lead.identity_source,
  contact_name: w.contact_name,
  state: w.state,
  channel: w.channel ?? 'SIMULATED',
  // só quando o backend informa (ausente = não sabido; a tela não bloqueia por suposição)
  ...(w.contact_ready != null && { contact_ready: w.contact_ready }),
  ...(w.contact_permission != null && { contact_permission: w.contact_permission }),
  lead_phone: lead.phone,
  last_message_preview: w.last_message_preview ?? '',
  last_message_at:
    w.last_message_at ?? latest(w.last_inbound_at, w.last_outbound_at) ?? w.updated_at,
  unread_count: w.unread_count ?? 0,
  lead_status: lead.status,
  handoff: w.handoff ?? null,
  is_favorite: w.is_favorite ?? false,
  is_archived: w.is_archived ?? false,
});

const AUTHOR = { CONTACT: 'CONTACT', AGENT: 'AI', HUMAN: 'HUMAN', SYSTEM: 'SYSTEM' } as const;

/** O backend lista da mais nova para a mais antiga; a tela mostra em ordem cronológica. */
export const toMessages = (items: Wire<'message'>[]): Message[] =>
  items
    .map((w) => ({
      id: w.id,
      conversation_id: w.conversation_id,
      direction: w.direction,
      author: AUTHOR[w.author_kind],
      text: w.body,
      created_at: w.created_at,
      simulated: w.is_simulated ?? false,
      status: (w.status ?? undefined) as Message['status'],
      author_user_id: w.author_user_id ?? null,
    }))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

const NOTIFICATION_TITLE: Record<AppNotification['kind'], string> = {
  HANDOFF: 'Conversa aguarda atendimento humano',
  AI_UNAVAILABLE: 'Agente IA indisponível',
  QUEUE_FAILURE: 'Falha no processamento em segundo plano',
  NAME_REVIEW: 'Confirme o nome do lead',
  SEND_REVIEW: 'Envio WhatsApp para revisar',
  UNKNOWN_CONTACT: 'Mensagem de número desconhecido',
  INFO: 'Aviso',
};

/** Motivos do "nome a confirmar" (backend: leads/contact-name-review.ts). */
const NAME_REVIEW_REASON: Record<string, string> = {
  NO_LETTERS: 'nome sem letras',
  TOO_SHORT: 'nome curto demais',
  URL: 'parece um link',
  PHONE_NUMBER: 'parece um número de telefone',
  GENERIC_PHRASE: 'frase genérica, não um nome',
  COMPANY_NAME_MISMATCH: 'diferente do nome da empresa',
};

function nameReviewBody(payload: Record<string, unknown> | null | undefined): string {
  const reasons = Array.isArray(payload?.reasons) ? payload.reasons : [];
  const labels = reasons.map((r) => NAME_REVIEW_REASON[String(r)] ?? String(r));
  return labels.length
    ? `Nome do contato no canal: ${labels.join('; ')}.`
    : 'O nome do contato no canal precisa de confirmação.';
}

/** Fase 1.4: envio sem confirmação (revisar no aparelho) ou não enviado (pode reenviar se permitido). */
function sendReviewBody(payload: Record<string, unknown> | null | undefined) {
  return payload?.kind === 'whatsapp_send_not_sent'
    ? 'Uma mensagem não foi enviada. Confira a conversa antes de enviar de novo.'
    : 'Não foi possível confirmar um envio. Confira no WhatsApp e registre o resultado na conversa.';
}

/** Número sem lead no CRM (nenhum lead é criado sozinho): quem mandou e o começo da mensagem. */
function unknownContactBody(payload: Record<string, unknown> | null | undefined) {
  const from = [payload?.contact_name, payload?.phone]
    .filter((v) => typeof v === 'string' && v)
    .join(' · ');
  const preview = typeof payload?.preview === 'string' ? ` — "${payload.preview}"` : '';
  const optOut =
    payload?.opt_out === true
      ? ' Pediu para não receber mensagens: o número já foi bloqueado.'
      : '';
  return `${from || 'Contato sem número visível'}${preview}.${optOut}`;
}

export function toNotification(w: Wire<'notification'>): AppNotification {
  const kind = (w.type in NOTIFICATION_TITLE ? w.type : 'INFO') as AppNotification['kind'];
  const reason = w.payload?.reason;
  return {
    id: w.id,
    kind,
    title: NOTIFICATION_TITLE[kind],
    body:
      kind === 'NAME_REVIEW'
        ? nameReviewBody(w.payload)
        : kind === 'SEND_REVIEW'
          ? sendReviewBody(w.payload)
          : kind === 'UNKNOWN_CONTACT'
            ? unknownContactBody(w.payload)
            : typeof reason === 'string'
              ? (handoffReasonLabel[reason as HandoffReason] ?? reason)
              : '',
    created_at: w.created_at,
    read: w.read_at !== null,
    href:
      kind === 'SEND_REVIEW' && typeof w.payload?.conversation_id === 'string'
        ? `/conversas?c=${w.payload.conversation_id}`
        : w.resource_type === 'conversation' && w.resource_id
          ? `/conversas?c=${w.resource_id}`
          : w.resource_type === 'lead' && w.resource_id
            ? `/crm?lead=${w.resource_id}` // abre o drawer do lead (parâmetro `lead` do CRM)
            : null,
  };
}

const sum = (rec: Record<string, number>, keys = Object.keys(rec)) =>
  keys.reduce((total, k) => total + (rec[k] ?? 0), 0);

/** O backend devolve contagens agregadas; não há série diária nem metas (ficam vazias). */
export function toAnalyticsSummary(w: Wire<'analytics'>): AnalyticsSummary {
  const leads = sum(w.leads_by_status);
  const conversations = sum(w.conversations_by_state);
  const openConversations = conversations - (w.conversations_by_state.CLOSED ?? 0);
  const opportunities = sum(w.opportunities_by_stage);
  const openOpportunities = sum(w.opportunities_by_stage, [
    'INTERESTED',
    'PROPOSAL',
    'NEGOTIATION',
  ]);
  const won = w.opportunities_by_stage.WON ?? 0;
  const to = new Date(w.generated_at);
  const from = new Date(to.getTime() - w.window_days * 86_400_000);
  const kpi = (key: string, label: string, value: number, unit: 'count' | 'BRL' = 'count') => ({
    key,
    label,
    value,
    unit,
    delta_pct: null,
  });
  return {
    period: {
      from: Number.isFinite(from.getTime()) ? from.toISOString() : w.generated_at,
      to: w.generated_at,
    },
    kpis: [
      kpi('leads_found', 'Leads no CRM', leads),
      kpi('in_conversation', 'Conversas abertas', openConversations),
      kpi('hot', 'Oportunidades abertas', openOpportunities),
      kpi('won', 'Fechados', won),
      kpi('revenue', 'Valor ganho', w.won_expected_value ?? 0, 'BRL'),
    ],
    weekly: [],
    funnel: [
      { stage: 'leads', label: 'Leads no CRM', count: leads },
      { stage: 'conversations', label: 'Conversas', count: conversations },
      { stage: 'opportunities', label: 'Oportunidades', count: opportunities },
      { stage: 'won', label: 'Fechados', count: won },
    ],
    goals: [],
  };
}

export const toStudioTemplate = (w: Wire<'template'>): StudioTemplate => ({
  id: w.id,
  name: w.name,
  niche: null,
  description: '',
  // shortcut: license é texto livre no backend ("proprietary-fareja"); trocar quando virar enum no contrato.
  license: w.license?.startsWith('proprietary') ? 'OWN' : 'LICENSED',
  pages: [],
  palette: [],
});

export const toStudioProject = (w: Wire<'project'>): StudioProject => w;

export const toKnowledgeDocument = (w: Wire<'knowledgeDocument'>): KnowledgeDocument => ({
  id: w.id,
  title: w.title,
  kind: w.kind,
  version: w.version,
  index_status: w.index_status,
  updated_at: w.created_at,
});
