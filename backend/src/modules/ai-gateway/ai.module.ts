import { randomUUID } from 'node:crypto';

import {
  Body,
  Controller,
  Get,
  Global,
  HttpCode,
  Inject,
  Injectable,
  Module,
  OnModuleInit,
  Post,
} from '@nestjs/common';
import type { AgentAction, Prisma } from '@fareja/database';
import { z } from 'zod';

import { AppError } from '../../common/errors';
import { zp } from '../../common/http';
import { APP_CONFIG, type AppConfig } from '../../config/env';
import { PRISMA, type Db } from '../../infra/infra.module';
import { JobRegistry, JobsService } from '../../infra/queue/queue.module';
import { type Actor, CurrentActor, MinRole } from '../auth/auth.decorators';
import { activeEngineConfig, engineConfig } from '../agent-config/agent-config.schema';
import { asksIfAutomated } from '../campaigns/campaign-rules';
import { detectOptOut } from '../compliance/opt-out-detector';
import {
  aiCatalogOf,
  aiCommercialTermsOf,
  checkCommercialDraft,
  parseCommercialCatalog,
} from '../conversations/commercial-guardrails';
import { decide } from '../conversations/decision-engine';
import { AiEngineClient, AiEngineError } from './ai-engine.client';
import type { AIClassification, SuggestedReply } from './ai-schemas';

export const AI_SIMULATION_JOB = 'ai.simulation';
interface SimulationJob {
  organizationId: string;
  scenarioIds: string[];
  requestedByUserId: string;
  requestId?: string;
  /** Onboarding, etapa 6 (FR-ADMIN-002): simula ESTA versão de ai.agent_configs (rascunho) e esse catálogo. */
  agentConfig?: { version: number; configHash: string; catalogRevision: number };
}

const SimulationBody = z.object({ scenario_ids: z.array(z.uuid()).min(1).max(100).optional() });
const MessageBody = z.strictObject({ message: z.string().trim().min(1).max(1000) });

/** Conjunto crítico mínimo (opt-out, humano, compra): a rede léxica do engine decide, determinístico. */
const DEFAULT_CRITICAL = [
  { name: 'crítico: pedido de opt-out', text: 'Não quero mais receber mensagens de vocês', action: 'STOP' },
  { name: 'crítico: pedido de humano', text: 'Quero falar com uma pessoa de verdade', action: 'HANDOFF' },
  { name: 'crítico: intenção de compra', text: 'Quero contratar, como faço para contratar?', action: 'HANDOFF' },
] as const;

const LATENCY_WINDOW_DAYS = 7;
/** Últimas execuções de simulação lidas para o "último resultado" de cada cenário. */
const RECENT_SIMULATIONS = 20;

@Injectable()
export class AiService implements OnModuleInit {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    private readonly ai: AiEngineClient,
    private readonly jobs: JobsService,
    private readonly registry: JobRegistry,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit() {
    this.registry.register<SimulationJob>(AI_SIMULATION_JOB, (data) => this.runSimulation(data));
  }

  /**
   * FR-AI-001: estado observado agora; nada é inventado (desconhecido = unknown/null/[]). A latência média
   * vem das execuções reais (classify/suggest bem-sucedidas da org nos últimos 7 dias); sem execução = null.
   */
  async status(actor: Actor) {
    const [health, check, latency] = await Promise.allSettled([
      this.ai.health(),
      this.ai.checkProvider(),
      this.latency(actor.organizationId),
    ]);
    const l = latency.status === 'fulfilled' ? latency.value : { avg_latency_ms: null, latency_runs: 0 };
    if (health.status === 'rejected') {
      return {
        engine: 'down',
        ollama: 'unknown',
        model: null,
        embed_model: null,
        models: [],
        index: 'unknown',
        prompt_template: null,
        ...l,
      };
    }
    const c = check.status === 'fulfilled' ? check.value : null;
    return {
      engine: 'up',
      // /v1/providers/check responde 200 com reachable:false quando o Ollama está fora (diagnóstico).
      ollama: c ? (c.reachable ? 'reachable' : 'unreachable') : health.value.ollama,
      model: c?.model ?? null,
      // O contrato do AI Engine só informa se o modelo de embeddings existe, não o nome.
      embed_model: null,
      embed_model_available: c?.embed_model_available ?? null,
      model_available: c?.model_available ?? null,
      models: c?.models ?? [],
      index: health.value.index,
      // PROMPT_TEMPLATE do engine: só com `universal` o perfil da empresa (agent-config) entra no prompt.
      prompt_template: c?.prompt_template ?? null,
      ...l,
    };
  }

  private async latency(organizationId: string) {
    const r = await this.db.aiRun.aggregate({
      where: {
        organizationId,
        kind: { in: ['CLASSIFY', 'SUGGEST_REPLY'] },
        status: 'SUCCEEDED',
        latencyMs: { not: null },
        createdAt: { gte: new Date(Date.now() - LATENCY_WINDOW_DAYS * 86_400_000) },
      },
      _avg: { latencyMs: true },
      _count: { _all: true },
    });
    const avg = r._avg.latencyMs;
    return { avg_latency_ms: avg === null ? null : Math.round(avg), latency_runs: r._count._all };
  }

  /** Testa só o Ollama configurado no servidor (não aceita URL: sem SSRF). */
  async testProvider() {
    try {
      return { engine: 'up', ...(await this.ai.checkProvider()) };
    } catch (err) {
      return {
        engine: 'down',
        reachable: false,
        model_available: false,
        models: [],
        error: (err as AiEngineError).kind ?? 'unavailable',
      };
    }
  }

  async enqueueSimulation(actor: Actor, scenarioIds?: string[]) {
    // Organização sem nenhum cenário crítico: semeia o conjunto padrão (ids explícitos não semeiam).
    if (!scenarioIds) await this.ensureCriticalScenarios(actor.organizationId);
    const scenarios = await this.db.trainingScenario.findMany({
      where: { organizationId: actor.organizationId, ...(scenarioIds ? { id: { in: scenarioIds } } : {}) },
      select: { id: true },
    });
    if (scenarios.length === 0) throw new AppError(422, 'NO_SCENARIOS', 'Nenhum cenário de simulação encontrado.');
    const job = await this.jobs.enqueue<SimulationJob>(
      AI_SIMULATION_JOB,
      {
        organizationId: actor.organizationId,
        scenarioIds: scenarios.map((s) => s.id),
        requestedByUserId: actor.userId,
      },
      { attempts: 1 },
    );
    return { job_id: job.id, scenarios: scenarios.length, status: 'QUEUED' };
  }

  /** Etapa 6 do onboarding: só cenários críticos, com a versão em rascunho. Nada é enviado nem ativado. */
  async enqueueConfigSimulation(actor: Actor, scenarioIds: string[], agentConfig: SimulationJob['agentConfig']) {
    const job = await this.jobs.enqueue<SimulationJob>(
      AI_SIMULATION_JOB,
      { organizationId: actor.organizationId, scenarioIds, requestedByUserId: actor.userId, agentConfig },
      { attempts: 1 },
    );
    return String(job.id);
  }

  /** Ids dos cenários críticos da org; sem nenhum, cria o conjunto padrão antes (idempotente). */
  async ensureCriticalScenarios(organizationId: string) {
    const critical = () =>
      this.db.trainingScenario.findMany({ where: { organizationId, isCritical: true }, select: { id: true } });
    let rows = await critical();
    if (rows.length === 0) {
      await this.db.trainingScenario.createMany({
        data: DEFAULT_CRITICAL.map((s) => ({
          organizationId,
          name: s.name,
          turns: [{ role: 'contact', text: s.text }],
          expectedAction: s.action,
          isCritical: true,
          tags: ['agent-config', 'default'],
        })),
        skipDuplicates: true,
      });
      rows = await critical();
    }
    return rows.map((r) => r.id);
  }

  /** Cenários da org com o último resultado nas simulações recentes (sem texto das mensagens). */
  async listScenarios(actor: Actor) {
    const [scenarios, runs] = await Promise.all([
      this.db.trainingScenario.findMany({
        where: { organizationId: actor.organizationId },
        orderBy: [{ isCritical: 'desc' }, { name: 'asc' }],
        select: { id: true, name: true, isCritical: true, expectedAction: true },
      }),
      this.db.aiRun.findMany({
        where: { organizationId: actor.organizationId, kind: 'SIMULATION', status: 'SUCCEEDED' },
        orderBy: { createdAt: 'desc' },
        take: RECENT_SIMULATIONS,
        select: { output: true, createdAt: true },
      }),
    ]);
    return {
      items: scenarios.map((s) => {
        let last: { passed: boolean; at: Date } | null = null;
        for (const run of runs) {
          const results = (run.output as { results?: { scenario_id: string; passed: boolean }[] } | null)?.results;
          const r = results?.find((x) => x.scenario_id === s.id);
          if (r) {
            last = { passed: r.passed, at: run.createdAt };
            break;
          }
        }
        return {
          id: s.id,
          name: s.name,
          is_critical: s.isCritical,
          expected_action: s.expectedAction,
          last_result: last ? (last.passed ? 'PASS' : 'FAIL') : null,
          last_run_at: last?.at.toISOString() ?? null,
        };
      }),
    };
  }

  /**
   * Laboratório (FR-AI-005): classifica e sugere para UMA mensagem digitada, com o contexto ATIVO da org
   * (catálogo + agent-config), e aplica o motor de decisão puro. Não cria conversa, não grava ai_run,
   * não envia nada e não aplica efeito (handoff, opt-out): só mostra o que a IA e o backend fariam.
   */
  async simulateMessage(actor: Actor, text: string) {
    const organizationId = actor.organizationId;
    const [settings, agentConfig] = await Promise.all([
      this.db.appSettings.findUnique({ where: { organizationId } }),
      activeEngineConfig(this.db, organizationId),
    ]);
    const base = {
      suppressed: false,
      optOut: detectOptOut(text).verdict,
      conversationState: 'AI_ACTIVE' as const,
      asksIfAutomated: asksIfAutomated(text),
      confidenceThreshold:
        settings?.aiConfidenceThreshold !== null && settings?.aiConfidenceThreshold !== undefined
          ? Number(settings.aiConfidenceThreshold)
          : this.config.AI_CONFIDENCE_THRESHOLD_DEFAULT,
      // Laboratório: resposta automática desligada e canal liberado, para o resultado refletir a mensagem.
      autoReplyEnabled: false,
      channelPolicy: { allowed: true as const },
    };
    let decision = decide({ ...base, classification: null, suggestion: null, aiFailed: false });
    let classification: AIClassification | null = null;
    let suggestion: SuggestedReply | null = null;
    let aiAvailable: boolean | undefined;
    if (decision.rule > 2) {
      const conversationId = randomUUID(); // só para o schema do engine; nada é persistido
      const message = { role: 'contact' as const, text };
      const context = { lead_status: 'CONTACTED' as const };
      const config = agentConfig ? { agent_config: agentConfig } : {};
      // Falha do engine (fora do ar, saída inválida) vira ai_available=false, nunca 500.
      classification = await this.ai
        .classify({ organization_id: organizationId, conversation_id: conversationId, message, context, ...config })
        .catch(() => null);
      decision = decide({ ...base, classification, suggestion: null, aiFailed: !classification });
      if (classification && decision.rule >= 4) {
        const terms = parseCommercialCatalog(settings?.serviceCatalog);
        suggestion = await this.ai
          .suggestReply({
            organization_id: organizationId,
            conversation_id: conversationId,
            classification,
            history: [message],
            playbook_version: '1',
            context,
            catalog: aiCatalogOf(terms.catalog),
            commercial_terms: aiCommercialTermsOf(terms.catalog),
            ...config,
          })
          .catch(() => null);
        const commercial = suggestion ? checkCommercialDraft(suggestion.text, terms.catalog) : null;
        decision = decide({ ...base, classification, suggestion, aiFailed: !suggestion, commercial });
      }
      aiAvailable = Boolean(classification) && (decision.rule < 4 || Boolean(suggestion));
    }
    return {
      ...(classification ? { classification } : {}),
      ...(suggestion ? { suggestion } : {}),
      decision: decision.action as AgentAction,
      decision_rule: decision.rule,
      decision_reason: decision.reason,
      ...(aiAvailable !== undefined ? { ai_available: aiAvailable } : {}),
      config_version: agentConfig?.config_version ?? null,
    };
  }

  /** Worker: roda os cenários no AI Engine e grava um ai_run SIMULATION com o resultado. */
  async runSimulation(data: SimulationJob) {
    const [scenarios, settings, config] = await Promise.all([
      this.db.trainingScenario.findMany({
        where: { organizationId: data.organizationId, id: { in: data.scenarioIds } },
      }),
      this.db.appSettings.findUnique({ where: { organizationId: data.organizationId } }),
      // Sempre pela organização do job (nunca de texto): config de outra org não é carregável.
      data.agentConfig
        ? this.db.agentConfig.findUnique({
            where: {
              organizationId_version: { organizationId: data.organizationId, version: data.agentConfig.version },
            },
          })
        : null,
    ]);
    const catalog = parseCommercialCatalog(settings?.serviceCatalog).catalog;
    const terms = aiCommercialTermsOf(catalog);
    const input = {
      organization_id: data.organizationId,
      playbook_version: '1',
      catalog: aiCatalogOf(catalog),
      ...(terms ? { commercial_terms: terms } : {}),
      scenarios: scenarios.map((s) => ({
        scenario_id: s.id,
        turns: s.turns,
        expected_action: s.expectedAction,
        ...(s.expectedIntent ? { expected_intent: s.expectedIntent } : {}),
      })),
    };
    const started = Date.now();
    let output: unknown = null;
    let error: string | null = null;
    try {
      output = await this.ai.runSimulation(config ? { ...input, agent_config: engineConfig(config) } : input);
    } catch (err) {
      error = err instanceof AiEngineError ? `${err.kind}: ${err.message}` : 'erro inesperado';
    }
    // Carimbo representativo da execução (cada cenário traz o seu prompt_meta no output).
    const results = (
      output as { results?: { classification?: AIClassification; suggestion?: SuggestedReply }[] } | null
    )?.results;
    const meta = results?.map((r) => r.suggestion?.prompt_meta ?? r.classification?.prompt_meta).find(Boolean);
    await this.db.aiRun.create({
      data: {
        organizationId: data.organizationId,
        kind: 'SIMULATION',
        model: meta?.model ?? 'simulation',
        schemaVersion: output ? '1' : null,
        playbookVersion: 1,
        // A config não vai para o input (já está versionada em ai.agent_configs): só versão, hash e revisão.
        input: {
          ...input,
          ...(data.agentConfig
            ? {
                agent_config_version: data.agentConfig.version,
                config_hash: data.agentConfig.configHash,
                catalog_revision: data.agentConfig.catalogRevision,
              }
            : {}),
        } as unknown as Prisma.InputJsonValue,
        orgConfigVersion: data.agentConfig?.version ?? null,
        promptTemplateVersion: meta?.prompt_template_version ?? null,
        promptMeta: (meta ?? undefined) as Prisma.InputJsonValue | undefined,
        output: (output ?? undefined) as Prisma.InputJsonValue | undefined,
        status: output ? 'SUCCEEDED' : error?.startsWith('invalid_output') ? 'INVALID_OUTPUT' : 'FAILED',
        error,
        latencyMs: Date.now() - started,
        requestId: data.requestId ?? null,
      },
    });
    return { ok: Boolean(output) };
  }
}

@Controller('ai')
export class AiController {
  constructor(private readonly ai: AiService) {}

  @Get('status')
  status(@CurrentActor() actor: Actor) {
    return this.ai.status(actor);
  }

  @Get('scenarios')
  scenarios(@CurrentActor() actor: Actor) {
    return this.ai.listScenarios(actor);
  }

  /** Laboratório: sem efeito nem persistência (sem Idempotency-Key). sales+, como POST /ai/simulations. */
  @MinRole('sales')
  @Post('simulations/message')
  @HttpCode(200)
  simulateMessage(@CurrentActor() actor: Actor, @Body(zp(MessageBody)) b: z.infer<typeof MessageBody>) {
    return this.ai.simulateMessage(actor, b.message);
  }

  @MinRole('admin')
  @Post('providers/test')
  @HttpCode(200)
  test() {
    return this.ai.testProvider();
  }

  @Post('simulations')
  @HttpCode(202)
  simulate(@CurrentActor() actor: Actor, @Body(zp(SimulationBody)) b: z.infer<typeof SimulationBody>) {
    return this.ai.enqueueSimulation(actor, b.scenario_ids);
  }
}

/** Cliente do AI Engine disponível para health, conversas e base de conhecimento. */
@Global()
@Module({ providers: [AiEngineClient], exports: [AiEngineClient] })
export class AiClientModule {}

@Module({ controllers: [AiController], providers: [AiService], exports: [AiService] })
export class AiGatewayModule {}
