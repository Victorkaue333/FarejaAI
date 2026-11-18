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
import type { Prisma } from '@fareja/database';
import { z } from 'zod';

import { AppError } from '../../common/errors';
import { zp } from '../../common/http';
import { PRISMA, type Db } from '../../infra/infra.module';
import { JobRegistry, JobsService } from '../../infra/queue/queue.module';
import { type Actor, CurrentActor, MinRole } from '../auth/auth.decorators';
import { engineConfig } from '../agent-config/agent-config.schema';
import { aiCatalogOf, aiCommercialTermsOf, parseCommercialCatalog } from '../conversations/commercial-guardrails';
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

@Injectable()
export class AiService implements OnModuleInit {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    private readonly ai: AiEngineClient,
    private readonly jobs: JobsService,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit() {
    this.registry.register<SimulationJob>(AI_SIMULATION_JOB, (data) => this.runSimulation(data));
  }

  /** FR-AI-001: estado observado agora; nada é inventado (desconhecido = unknown/null/[]). */
  async status() {
    const [health, check] = await Promise.allSettled([this.ai.health(), this.ai.checkProvider()]);
    if (health.status === 'rejected') {
      return { engine: 'down', ollama: 'unknown', model: null, embed_model: null, models: [], index: 'unknown' };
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
    };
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
  status() {
    return this.ai.status();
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
