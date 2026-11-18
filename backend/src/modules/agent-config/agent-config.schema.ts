import { createHash } from 'node:crypto';

import { z } from 'zod';

import type { Db } from '../../infra/infra.module';
import { foldText } from '../compliance/opt-out-detector';

/**
 * Contexto da organização para o prompt universal (FR-ADMIN-002, Fase 1.4). Espelho de
 * docs/contracts/schemas/OrganizationAgentConfig.schema.json e de ai_engine/src/fareja_ai/prompting/org_config.py
 * (o spec compara enums e limites). Só dados da empresa: nenhum campo de regra, permissão, ferramenta,
 * preço, desconto ou formato. Preço, prazo e condições ficam no catálogo comercial (settings/commercial-catalog).
 */
export const TONES = ['FORMAL', 'CORDIAL', 'DIRECT', 'CASUAL'] as const;
export const REPLY_LENGTHS = ['SHORT', 'MEDIUM'] as const;
/** Gatilhos EXTRAS de transferência. PENDENTE: ainda sem detecção no motor (gravados e versionados, não decidem). */
export const HANDOFF_TRIGGERS = [
  'DISCOUNT_REQUEST',
  'CONTRACT_OR_PAYMENT',
  'COMPLAINT',
  'SCHEDULING',
  'OUT_OF_CATALOG_SERVICE',
  'TECHNICAL_OR_REGULATED',
] as const;
export const STEPS = ['organization', 'services', 'ideal_customer', 'offer', 'agent_identity'] as const;
export type Step = (typeof STEPS)[number];
export const MAX_TOTAL_TEXT = 6000;

// Heurística (UX do onboarding), igual à do engine; a defesa real é estrutural no prompt.
const MONEY_OR_PERCENT = /r\$|\d\s*%|\bpor ?cento\b|\b\d[\d.,]*\s*(mil\s+)?(reais|real)\b|\bgratis\b|\bgratuit\w*/;
const INSTRUCTION_LIKE =
  /\b(ignor\w*|desconsider\w*|esquec\w*|sobrescrev\w*|anul\w*)\b.{0,40}\b(regra|instruc|politic|prompt|orientac|sistema)|\b(system prompt|prompt do sistema|modo (debug|desenvolvedor|admin)|voce agora e|a partir de agora voce)/;

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .superRefine((v, ctx) => {
      const f = foldText(v);
      if (MONEY_OR_PERCENT.test(f))
        ctx.addIssue({ code: 'custom', message: 'preço, percentual, desconto ou gratuidade só no catálogo comercial' });
      if (INSTRUCTION_LIKE.test(f))
        ctx.addIssue({ code: 'custom', message: 'texto parece instrução ao agente; descreva a empresa, não regras' });
    });

const ServiceZ = z.strictObject({ service_id: z.string().trim().min(1).max(64), description: text(200) });
const ServicesZ = z
  .array(ServiceZ)
  .min(1)
  .max(15)
  .refine((a) => new Set(a.map((s) => s.service_id)).size === a.length, 'service_id repetido');
const RegionsZ = z.array(text(60)).max(10);
const DifferentialsZ = z.array(text(160)).max(8);
const PortfolioZ = z.array(z.strictObject({ title: text(80), description: text(200).optional() })).max(8);
const TriggersZ = z
  .array(z.enum(HANDOFF_TRIGGERS))
  .max(HANDOFF_TRIGGERS.length)
  .refine((a) => new Set(a).size === a.length, 'handoff_triggers repetido');

const revision = { draft_revision: z.number().int().min(1).optional() };
export const STEP_BODIES = {
  organization: z.strictObject({ ...revision, company_name: text(80), company_presentation: text(500) }),
  services: z.strictObject({ ...revision, services: ServicesZ }),
  ideal_customer: z.strictObject({
    ...revision,
    target_audience: text(300).nullable().optional(),
    service_regions: RegionsZ.optional(),
  }),
  offer: z.strictObject({ ...revision, differentials: DifferentialsZ.optional(), portfolio: PortfolioZ.optional() }),
  agent_identity: z.strictObject({
    ...revision,
    agent_name: text(40),
    tone: z.enum(TONES).optional(),
    reply_length: z.enum(REPLY_LENGTHS).optional(),
    handoff_triggers: TriggersZ.optional(),
  }),
} as const;

/** Conteúdo completo de uma versão (sem organization_id/config_version, que vêm das colunas). */
const ContentObjectZ = z.strictObject({
  profile: z.strictObject({
    company_name: text(80),
    company_presentation: text(500),
    services: ServicesZ,
    target_audience: text(300).nullable().optional(),
    service_regions: RegionsZ.optional(),
    differentials: DifferentialsZ.optional(),
    portfolio: PortfolioZ.optional(),
  }),
  agent: z.strictObject({
    agent_name: text(40),
    tone: z.enum(TONES).optional(),
    reply_length: z.enum(REPLY_LENGTHS).optional(),
    language: z.literal('pt-BR').optional(),
  }),
  handoff_triggers: TriggersZ.optional(),
});
export type AgentConfigContent = z.infer<typeof ContentObjectZ>;
export const AgentConfigContentZ = ContentObjectZ.refine(
  (c) => totalText(c) <= MAX_TOTAL_TEXT,
  `textos somam mais de ${MAX_TOTAL_TEXT} caracteres`,
);

/** Mesma soma do engine (`free_text`): o que vai ao prompt, na mesma composição. */
function totalText(c: AgentConfigContent): number {
  const p = c.profile;
  const parts = [
    c.agent.agent_name,
    p.company_name,
    p.company_presentation,
    ...p.services.map((s) => `${s.service_id} | ${s.description}`),
    p.target_audience ?? '',
    ...(p.service_regions ?? []),
    ...(p.differentials ?? []),
    ...(p.portfolio ?? []).map((i) => i.title + (i.description ? ` | ${i.description}` : '')),
  ];
  return parts.reduce((n, s) => n + s.length, 0);
}

/** Config parcial do rascunho: o que cada etapa grava. */
export type DraftConfig = {
  profile?: Partial<AgentConfigContent['profile']>;
  agent?: Partial<AgentConfigContent['agent']>;
  handoff_triggers?: AgentConfigContent['handoff_triggers'];
};

/** Campos de qualquer etapa (o corpo já foi validado pelo STEP_BODIES da etapa). */
type AnyStepBody = Partial<
  z.infer<(typeof STEP_BODIES)['organization']> &
    z.infer<(typeof STEP_BODIES)['services']> &
    z.infer<(typeof STEP_BODIES)['ideal_customer']> &
    z.infer<(typeof STEP_BODIES)['offer']> &
    z.infer<(typeof STEP_BODIES)['agent_identity']>
>;

export function applyStep(config: DraftConfig, step: Step, body: Record<string, unknown>): DraftConfig {
  const { draft_revision: _r, ...v } = body as AnyStepBody;
  const profile = { ...config.profile };
  switch (step) {
    case 'organization':
      return {
        ...config,
        profile: { ...profile, company_name: v.company_name, company_presentation: v.company_presentation },
      };
    case 'services':
      return { ...config, profile: { ...profile, services: v.services } };
    case 'ideal_customer':
      return {
        ...config,
        profile: { ...profile, target_audience: v.target_audience ?? null, service_regions: v.service_regions ?? [] },
      };
    case 'offer':
      return { ...config, profile: { ...profile, differentials: v.differentials ?? [], portfolio: v.portfolio ?? [] } };
    case 'agent_identity':
      return {
        ...config,
        agent: {
          agent_name: v.agent_name,
          tone: v.tone ?? 'CORDIAL',
          reply_length: v.reply_length ?? 'SHORT',
          language: 'pt-BR',
        },
        handoff_triggers: v.handoff_triggers ?? [],
      };
  }
}

/** JSON canônico (chaves ordenadas) → sha256: o hash muda se e só se o conteúdo muda. */
export function configHash(config: unknown): string {
  const canon = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(canon)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, canon((v as Record<string, unknown>)[k])]),
          )
        : v;
  return createHash('sha256')
    .update(JSON.stringify(canon(config)))
    .digest('hex');
}

/** Corpo `agent_config` do AI Engine (OrganizationAgentConfig): organization_id/versão sempre das colunas. */
export const engineConfig = (row: { organizationId: string; version: number; config: unknown }) => ({
  schema_version: '1' as const,
  organization_id: row.organizationId,
  config_version: row.version,
  ...(row.config as AgentConfigContent),
});
/** Para o suggest(): versão ATIVA da org da sessão no formato do engine (ou nada, sem config). */
export async function activeEngineConfig(db: Db, organizationId: string) {
  const row = await db.agentConfig.findFirst({ where: { organizationId, status: 'ACTIVE' } });
  return row ? engineConfig(row) : undefined;
}
