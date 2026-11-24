/**
 * PROVISÓRIO — formatos de resposta que o openapi.backend.v1.yaml ainda NÃO define
 * (a rota existe, mas a resposta é só `description`). Ficam todos neste arquivo para o
 * Tech Lead transformar em schemas em docs/contracts/ e o backend implementar igual.
 * Campos que reutilizam tipos de contrato (LeadStatus, ConversationState...) seguem o
 * contrato; o resto é proposta do frontend.
 */
import type {
  AIClassification,
  ConversationState,
  HumanHandoff,
  LeadStatus,
  SuggestedReply,
} from './contracts';

export type Role = 'owner' | 'admin' | 'sales' | 'viewer';

/** GET /v1/auth/session */
export interface Session {
  user: { id: string; name: string; email: string };
  organization: { id: string; name: string };
  role: Role;
}

/** De onde vem o nome exibido do lead (ADR-04). */
export type IdentitySource = 'confirmed' | 'google_places' | 'conversation' | 'unidentified';

/** Item de GET /v1/leads e GET /v1/leads/{id} */
export interface Lead {
  id: string;
  /** Nome exibido: Google no prazo → contato da conversa → "Empresa sem identificação…". */
  company_name: string;
  identity_source: IdentitySource;
  /** O contato que nomeia o lead veio de conversa simulada (fictícia). */
  contact_simulated: boolean;
  niche: string;
  city: string;
  status: LeadStatus;
  score: number;
  score_breakdown: { rule: string; points: number; reason: string }[];
  rules_version: string;
  tags: string[];
  owner_name: string | null;
  website_uri: string | null;
  phone: string | null;
  place_id: string | null;
  conversation_id: string | null;
  updated_at: string;
  /** ADR-04, complemento 2: nome confirmado por humano (vence Google e canal). */
  confirmed_name?: string | null;
  /** "Nome a confirmar": nome do contato no canal suspeito ou divergente da empresa. */
  name_review_required?: boolean;
  /** Sugestões para a pessoa confirmar; `google` só enquanto o dado da Google está no prazo. */
  name_candidates?: { whatsapp: string | null; google: string | null };
  /** GOOGLE_PLACES: número copiado da Google, expira se o cliente não responder; OPENSTREETMAP: dado aberto, não expira. */
  contact_address_source?: 'GOOGLE_PLACES' | 'CHANNEL' | 'OPENSTREETMAP' | null;
}

/** Item de GET /v1/opportunities. Estágios de oportunidade × LeadStatus estão PENDENTES
 * (plano-fundacao §7); até lá o funil usa o LeadStatus do lead vinculado. */
export interface Opportunity {
  id: string;
  lead_id: string;
  lead: Lead;
  title: string;
  /** Valor informado por humano (FR-CRM-003); null enquanto não houver proposta. */
  value_amount: number | null;
  currency: 'BRL';
  next_action: { label: string; due_at: string } | null;
  last_contact_at: string | null;
  activities: Activity[];
  studio_project_id: string | null;
}

export interface Activity {
  id: string;
  kind: 'NOTE' | 'CALL' | 'MEETING' | 'MESSAGE' | 'TASK' | 'STAGE_CHANGE' | 'PROPOSAL' | 'AI_EVENT';
  summary: string;
  author_name: string;
  created_at: string;
}

/** Item de GET /v1/conversations */
export interface Conversation {
  id: string;
  lead_id: string;
  company_name: string;
  identity_source: IdentitySource;
  contact_name: string | null;
  state: ConversationState;
  /** Canal gravado pelo backend na abertura (WHATSAPP com o gateway real da organização). */
  channel: 'SIMULATED' | 'WHATSAPP' | 'EMAIL' | 'PHONE';
  /** Celular válido para o WhatsApp (ausente = não informado). */
  contact_ready?: boolean;
  /** Base legal/permissão de contato registrada para o canal (ausente = não informado). */
  contact_permission?: boolean;
  /** Telefone do lead (para registrar a base legal no canal). */
  lead_phone?: string | null;
  last_message_preview: string;
  last_message_at: string;
  unread_count: number;
  lead_status: LeadStatus;
  handoff: HumanHandoff | null;
  /** Da pessoa da sessão (FR-MSG-005). Arquivada volta sozinha com mensagem nova ou handoff pendente. */
  is_favorite: boolean;
  is_archived: boolean;
}

/** Item de GET /v1/conversations/{id}/messages */
export interface Message {
  id: string;
  conversation_id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  author: 'CONTACT' | 'HUMAN' | 'AI' | 'SYSTEM';
  text: string;
  created_at: string;
  simulated: boolean;
  /** messaging.message_status (ausente nos mocks antigos = confirmado). */
  status?: MessageStatus;
  author_user_id?: string | null;
}

export type MessageStatus =
  'RECEIVED' | 'DRAFT' | 'QUEUED' | 'SENT' | 'DELIVERED' | 'FAILED' | 'OUTCOME_UNKNOWN';

/** Último resultado de IA guardado para a conversa (ai.ai_runs) no mock; no modo api vem de
 * GET /v1/conversations/{id}/insight. */
export interface ConversationInsight {
  classification: AIClassification | null;
  suggestion: SuggestedReply | null;
}

/** GET /v1/analytics/summary */
export interface AnalyticsSummary {
  period: { from: string; to: string };
  kpis: {
    key: string;
    label: string;
    value: number;
    unit: 'count' | 'BRL';
    delta_pct: number | null;
  }[];
  weekly: { day: string; leads: number; conversations: number; won: number }[];
  funnel: { stage: string; label: string; count: number }[];
  goals: { key: string; label: string; current: number; target: number; unit: string }[];
}

/** GET /v1/notifications */
export interface AppNotification {
  id: string;
  kind:
    | 'HANDOFF'
    | 'AI_UNAVAILABLE'
    | 'QUEUE_FAILURE'
    | 'NAME_REVIEW'
    | 'SEND_REVIEW'
    | 'UNKNOWN_CONTACT'
    | 'INFO';
  title: string;
  body: string;
  created_at: string;
  read: boolean;
  href: string | null;
}

/** GET /v1/analytics/activities (derivada de core.audit_log). */
export interface RecentActivity {
  id: string;
  kind: 'PROPOSAL' | 'CONVERSATION' | 'LEADS_FOUND' | 'HOT' | 'GOAL' | 'CRM' | 'CAMPAIGN';
  title: string;
  detail: string;
  created_at: string;
}

/** GET /v1/studio/templates */
export interface StudioTemplate {
  id: string;
  name: string;
  /** O backend ainda não devolve nicho/descrição/páginas/paleta do template. */
  niche: string | null;
  description: string;
  license: 'OWN' | 'LICENSED';
  pages: string[];
  palette: ('carbon' | 'petroleum' | 'turquoise' | 'gold' | 'orange' | 'cream')[];
}

/** GET /v1/studio/projects */
export interface StudioProject {
  id: string;
  opportunity_id: string;
  template_id: string;
  company_name: string;
  /** core.client_site_status */
  status: 'DRAFT' | 'IN_PROGRESS' | 'DELIVERED' | 'CANCELLED';
  created_at: string;
}

/** GET /v1/knowledge/documents */
export interface KnowledgeDocument {
  id: string;
  title: string;
  kind: 'PLAYBOOK' | 'FAQ' | 'SERVICE' | 'POLICY';
  version: number;
  index_status: 'INDEXED' | 'PENDING' | 'FAILED';
  /** created_at da versão (cada versão é uma linha nova no backend). */
  updated_at: string;
}

/** Cenário de simulação (FR-AI-005) — formato PENDENTE. */
export interface SimulationScenario {
  id: string;
  title: string;
  critical: boolean;
  last_result: 'PASS' | 'FAIL' | null;
  expected_action: 'RESPOND' | 'WAIT' | 'HANDOFF' | 'STOP';
}

export interface Page<T> {
  items: T[];
  next_cursor?: string | null;
}
