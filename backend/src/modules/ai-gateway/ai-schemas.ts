import { z } from 'zod';

/**
 * Espelho estrito de docs/contracts/schemas (AIClassification, SuggestedReply, AgentAction) e dos
 * componentes de openapi.ai-engine.v1.yaml. Compilado no código porque docs/ não vai para a imagem;
 * src/modules/ai-gateway/ai-schemas.spec.ts compara os enums com os JSON Schemas.
 */
export const AGENT_ACTIONS = ['RESPOND', 'WAIT', 'HANDOFF', 'STOP'] as const;
export const AgentActionZ = z.enum(AGENT_ACTIONS);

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

export const INTENTS = [
  'GREETING',
  'QUESTION_SERVICE',
  'QUESTION_PRICE',
  'INTEREST',
  'OBJECTION',
  'REQUEST_HUMAN',
  'PURCHASE_INTENT',
  'OPT_OUT',
  'NOT_INTERESTED',
  'OUT_OF_SCOPE',
  'UNKNOWN',
] as const;
export const OBJECTION_TYPES = [
  'PRICE',
  'NO_BUDGET',
  'TIMING',
  'TRUST',
  'ALREADY_HAS_SITE',
  'ALREADY_HAS_SOCIAL',
  'ALREADY_HAS_PROVIDER',
  'NO_NEED',
  'DECISION_MAKER',
  'OTHER',
] as const;
export const GUARDRAIL_FLAGS = [
  'PRICE_NOT_IN_CATALOG',
  'DEADLINE_PROMISE',
  'UNSUPPORTED_CLAIM',
  'PERSONAL_DATA',
  'OFF_TOPIC',
  'LOW_CONFIDENCE',
  'DISCOUNT_OR_PROMO',
] as const;
/** Assunto de mensagem de cliente (pós-venda); só vem com `context.customer`. */
export const CUSTOMER_TOPICS = ['SUPPORT', 'PROJECT_CHANGE', 'NEW_SERVICE', 'GENERAL'] as const;

const unit = z.number().min(0).max(1);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * Carimbo de versão da execução (docs/contracts/schemas/PromptRunMeta.schema.json, Fase 1.4). Só metadados.
 * Aceito (opcional) ANTES de o engine emitir: Strict/strictObject recusariam o campo novo.
 */
export const PromptRunMetaZ = z.strictObject({
  run_id: z.uuid(),
  model: z.string(),
  prompt_template_version: z.string(),
  template_sha256: sha256,
  policies_version: z.string().nullable().optional(),
  org_config_version: z.number().int().min(1).nullable().optional(),
  prompt_sha256: sha256,
  playbook_version: z.string().nullable().optional(),
  knowledge: z.array(
    z.strictObject({ document_id: z.string(), document_version: z.number().int().min(1), chunk_id: z.string() }),
  ),
});
export type PromptRunMeta = z.infer<typeof PromptRunMetaZ>;

export const AIClassificationZ = z.strictObject({
  schema_version: z.literal('1'),
  run_id: z.uuid(),
  model: z.string(),
  intent: z.enum(INTENTS),
  intent_confidence: unit,
  objections: z.array(
    z.strictObject({ type: z.enum(OBJECTION_TYPES), confidence: unit, evidence: z.string().max(280).optional() }),
  ),
  signals: z.strictObject({ requests_human: z.boolean(), opt_out: z.boolean(), purchase_intent: z.boolean() }),
  suggested_stage: z.enum(LEAD_STATUSES).nullable().optional(),
  recommended_action: AgentActionZ.optional(),
  rationale: z.string().max(500).optional(),
  language: z.string(),
  latency_ms: z.number().int().min(0).optional(),
  customer_topic: z.enum(CUSTOMER_TOPICS).optional(),
  prompt_meta: PromptRunMetaZ.optional(),
});
export type AIClassification = z.infer<typeof AIClassificationZ>;

export const SuggestedReplyZ = z.strictObject({
  schema_version: z.literal('1'),
  run_id: z.uuid(),
  text: z.string().max(2000),
  recommended_action: AgentActionZ,
  rationale: z.string().max(500).optional(),
  confidence: unit,
  citations: z.array(
    z.strictObject({
      document_id: z.uuid(),
      document_version: z.number().int().min(1),
      chunk_id: z.string(),
      score: z.number(),
    }),
  ),
  guardrail_flags: z.array(z.enum(GUARDRAIL_FLAGS)).refine((a) => new Set(a).size === a.length, 'uniqueItems'),
  requires_human_review: z.boolean(),
  prompt_meta: PromptRunMetaZ.optional(),
});
export type SuggestedReply = z.infer<typeof SuggestedReplyZ>;

/** POST /v1/outreach-draft (openapi.ai-engine.v1.yaml): primeira mensagem de campanha, só rascunho. */
export const OutreachDraftZ = z.strictObject({
  schema_version: z.literal('1'),
  run_id: z.uuid(),
  model: z.string(),
  text: z.string().min(1).max(2000),
  rationale: z.string().max(500).optional(),
  guardrail_flags: z.array(z.enum(GUARDRAIL_FLAGS)),
  requires_human_review: z.boolean(),
  latency_ms: z.number().int().min(0).optional(),
  prompt_meta: PromptRunMetaZ.optional(),
});
export type OutreachDraft = z.infer<typeof OutreachDraftZ>;

export const AiHealthZ = z.object({
  status: z.enum(['ok', 'degraded']),
  ollama: z.enum(['reachable', 'unreachable']),
  index: z.enum(['loaded', 'empty', 'error']),
});
export const ProviderCheckZ = z.object({
  reachable: z.boolean(),
  model_available: z.boolean(),
  model: z.string().optional(),
  embed_model_available: z.boolean().optional(),
  models: z.array(z.string()),
  latency_ms: z.number().int().optional(),
  /** PROMPT_TEMPLATE do engine; ausente em engine antigo (o backend devolve null). */
  prompt_template: z.enum(['legacy', 'universal']).optional(),
});
export const IndexResultZ = z.object({ indexed: z.number().int(), index_version: z.string() });
export const SimulationResultZ = z.object({
  results: z.array(
    z.object({
      scenario_id: z.uuid(),
      passed: z.boolean(),
      classification: AIClassificationZ.optional(),
      suggestion: SuggestedReplyZ.optional(),
      failures: z.array(z.string()).optional(),
    }),
  ),
});

export interface AiMessage {
  role: 'contact' | 'agent' | 'human';
  text: string;
  sent_at?: string;
}
export interface CommercialContext {
  lead_status?: (typeof LEAD_STATUSES)[number];
  niche?: string;
  conversation_summary?: string;
  known_objections?: string[];
  /** Cliente (pós-venda): o engine classifica `customer_topic`, recomenda HANDOFF e nunca rascunha venda. */
  customer?: boolean;
}
export interface AiCatalogItem {
  service_id: string;
  name: string;
  price_text?: string | null;
  lead_time_text?: string;
}
/** Condições comerciais autorizadas (CommercialCatalog v2) repassadas ao engine. */
export interface AiCommercialTerms {
  discount_policy: { max_percent: number; condition: string } | null;
  free_offers: { description: string }[];
}
/** OrganizationAgentConfig (docs/contracts/schemas): versão de ai.agent_configs; o engine confere o organization_id. */
export type AiAgentConfig = { schema_version: '1'; organization_id: string; config_version: number } & Record<
  string,
  unknown
>;
