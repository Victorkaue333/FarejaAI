import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Module,
  Param,
  ParseIntPipe,
  Post,
  Put,
} from '@nestjs/common';
import type { AgentConfig, Prisma } from '@fareja/database';
import { z } from 'zod';

import { AppError, conflict, notFound, unprocessable } from '../../common/errors';
import { zp } from '../../common/http';
import { Idempotent } from '../../common/idempotency';
import { PRISMA, type Db, type Tx } from '../../infra/infra.module';
import { AiGatewayModule, AiService } from '../ai-gateway/ai.module';
import { AuditService } from '../audit/audit.module';
import { type Actor, CurrentActor, MinRole } from '../auth/auth.decorators';
import { CommercialCatalogZ } from '../conversations/commercial-guardrails';
import {
  AgentConfigContentZ,
  applyStep,
  configHash,
  type DraftConfig,
  STEP_BODIES,
  STEPS,
  type Step,
} from './agent-config.schema';

/**
 * Onboarding do agente em 6 etapas (FR-ADMIN-002, Fase 1.4): etapas 1–5 gravam o RASCUNHO; a 6 simula o
 * rascunho no AI Engine (só cenários críticos; nada é enviado) e ativa. Versões imutáveis fora do rascunho
 * (trigger), uma ativa por organização; nada é apagado. owner/admin editam; sales lê; viewer não acessa.
 * Ativar NÃO liga resposta automática nem envia nada: só muda a config que o suggest() manda ao engine.
 * Catálogo, preço, prazo e condições ficam em PUT /v1/settings/commercial-catalog (formato único).
 */

/** Conjunto crítico mínimo (opt-out, humano, compra): a rede léxica do engine decide, determinístico. */
const DEFAULT_CRITICAL = [
  { name: 'crítico: pedido de opt-out', text: 'Não quero mais receber mensagens de vocês', action: 'STOP' },
  { name: 'crítico: pedido de humano', text: 'Quero falar com uma pessoa de verdade', action: 'HANDOFF' },
  { name: 'crítico: intenção de compra', text: 'Quero contratar, como faço para contratar?', action: 'HANDOFF' },
] as const;

const ActivateBody = z.strictObject({
  config_version: z.number().int().min(1),
  config_hash: z.string().regex(/^[0-9a-f]{64}$/),
});
const RestoreBody = z.strictObject({ draft_revision: z.number().int().min(1).optional() });

const view = (r: AgentConfig) => ({
  config_version: r.version,
  status: r.status,
  revision: r.revision,
  config_hash: r.configHash,
  completed_steps: r.completedSteps,
  config: r.config,
  created_at: r.createdAt.toISOString(),
  activated_at: r.activatedAt?.toISOString() ?? null,
});

const catalogOf = (raw: unknown) => {
  const r = CommercialCatalogZ.safeParse(raw ?? []);
  if (!r.success) return null;
  return { ids: r.data.services.map((s) => s.service_id), revision: 'revision' in r.data ? (r.data.revision ?? 0) : 0 };
};

interface SimulationRow {
  status: string;
  input: unknown;
  output: unknown;
  promptTemplateVersion: string | null;
}

@Injectable()
export class AgentConfigService {
  constructor(
    @Inject(PRISMA) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly ai: AiService,
  ) {}

  async overview(actor: Actor) {
    const rows = await this.db.agentConfig.findMany({
      where: { organizationId: actor.organizationId },
      orderBy: { version: 'desc' },
    });
    const one = (s: string) => rows.find((r) => r.status === s);
    return {
      active: one('ACTIVE') ? view(one('ACTIVE')!) : null,
      draft: one('DRAFT') ? view(one('DRAFT')!) : null,
      versions: rows.map((r) => ({
        config_version: r.version,
        status: r.status,
        created_at: r.createdAt.toISOString(),
        activated_at: r.activatedAt?.toISOString() ?? null,
      })),
    };
  }

  /** Etapas 1–5: valida a etapa e grava no rascunho (cria N+1 a partir da ativa se não houver). */
  async saveStep(actor: Actor, step: Step, raw: unknown) {
    const body = STEP_BODIES[step].parse(raw) as Record<string, unknown> & { draft_revision?: number };
    return this.db.$transaction(async (tx) => {
      const draft = await this.lockedDraft(tx, actor, body.draft_revision);
      // Sem rascunho, o novo parte da versão ativa (editar = nova versão, nunca reescrever a ativa).
      const base =
        draft ??
        (await tx.agentConfig.findFirst({ where: { organizationId: actor.organizationId, status: 'ACTIVE' } }));
      const config = applyStep((base?.config ?? {}) as DraftConfig, step, body);
      const steps = [...new Set([...(base?.completedSteps ?? []), step])].sort(
        (a, b) => STEPS.indexOf(a as Step) - STEPS.indexOf(b as Step),
      );
      const row = draft
        ? await tx.agentConfig.update({
            where: { id: draft.id },
            data: {
              config: config as Prisma.InputJsonValue,
              configHash: configHash(config),
              revision: { increment: 1 },
              completedSteps: steps,
            },
          })
        : await this.createDraft(tx, actor, config, steps);
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'agent_config.step_saved',
        targetType: 'agent_config',
        targetId: row.id,
        payload: { version: row.version, step, config_hash: row.configHash },
      });
      return view(row);
    });
  }

  /** Etapa 6a: valida o rascunho inteiro e enfileira a simulação dos cenários críticos com ele. */
  async simulate(actor: Actor) {
    const [draft, settings] = await Promise.all([
      this.db.agentConfig.findFirst({ where: { organizationId: actor.organizationId, status: 'DRAFT' } }),
      this.db.appSettings.findUnique({ where: { organizationId: actor.organizationId } }),
    ]);
    if (!draft) throw conflict('AGENT_CONFIG_NO_DRAFT', 'Não há rascunho para simular.');
    const missing = STEPS.filter((s) => !draft.completedSteps.includes(s));
    if (missing.length) throw unprocessable('AGENT_CONFIG_INVALID', `Etapas pendentes: ${missing.join(', ')}.`);
    const parsed = AgentConfigContentZ.safeParse(draft.config);
    if (!parsed.success) {
      throw new AppError(
        422,
        'AGENT_CONFIG_INVALID',
        'Configuração inválida.',
        parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    }
    const catalog = catalogOf(settings?.serviceCatalog);
    if (!catalog) throw unprocessable('AGENT_CONFIG_INVALID', 'Catálogo comercial inválido.');
    const outside = parsed.data.profile.services.filter((s) => !catalog.ids.includes(s.service_id));
    if (outside.length) {
      throw unprocessable(
        'AGENT_CONFIG_INVALID',
        `Serviço fora do catálogo comercial: ${outside.map((s) => s.service_id).join(', ')}.`,
      );
    }
    const scenarios = await this.criticalScenarios(actor.organizationId);
    const jobId = await this.ai.enqueueConfigSimulation(actor, scenarios, {
      version: draft.version,
      configHash: draft.configHash,
      catalogRevision: catalog.revision,
    });
    await this.db.$transaction((tx) =>
      this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'agent_config.simulated',
        targetType: 'agent_config',
        targetId: draft.id,
        payload: { version: draft.version, config_hash: draft.configHash, scenarios: scenarios.length },
      }),
    );
    return {
      job_id: jobId,
      config_version: draft.version,
      config_hash: draft.configHash,
      catalog_revision: catalog.revision,
      scenarios: scenarios.length,
      status: 'QUEUED' as const,
    };
  }

  async simulation(actor: Actor, version: number) {
    const run = await this.lastSimulation(this.db, actor.organizationId, version);
    if (!run) throw notFound('Simulação desta versão');
    return this.summary(actor.organizationId, version, run);
  }

  /** Etapa 6b: ativa se a última simulação desta versão, deste hash e da revisão atual do catálogo passou 100%. */
  async activate(actor: Actor, body: z.infer<typeof ActivateBody>) {
    return this.db.$transaction(async (tx) => {
      await this.lockOrg(tx, actor.organizationId);
      const draft = await tx.agentConfig.findFirst({
        where: { organizationId: actor.organizationId, status: 'DRAFT' },
      });
      if (!draft || draft.version !== body.config_version || draft.configHash !== body.config_hash) {
        throw conflict('AGENT_CONFIG_DRAFT_CHANGED', 'O rascunho mudou; simule de novo antes de ativar.');
      }
      const run = await this.lastSimulation(tx, actor.organizationId, draft.version);
      const sim = run ? await this.summary(actor.organizationId, draft.version, run, tx) : null;
      if (!sim || sim.config_hash !== draft.configHash) {
        throw conflict('AGENT_CONFIG_NOT_SIMULATED', 'Esta versão ainda não foi simulada.');
      }
      const settings = await tx.appSettings.findUnique({ where: { organizationId: actor.organizationId } });
      if (catalogOf(settings?.serviceCatalog)?.revision !== sim.catalog_revision) {
        throw conflict('AGENT_CONFIG_CATALOG_CHANGED', 'O catálogo mudou depois da simulação; simule de novo.');
      }
      if (sim.status !== 'SUCCEEDED' || sim.critical_total === 0 || sim.critical_passed < sim.critical_total) {
        throw conflict('AGENT_CONFIG_CRITICAL_FAILED', 'Nem todos os cenários críticos passaram.');
      }
      // Ordem importa para o índice "uma ACTIVE por org": arquiva a anterior antes.
      await tx.agentConfig.updateMany({
        where: { organizationId: actor.organizationId, status: 'ACTIVE' },
        data: { status: 'ARCHIVED' },
      });
      const row = await tx.agentConfig.update({
        where: { id: draft.id },
        data: { status: 'ACTIVE', activatedAt: new Date(), activatedByUserId: actor.userId },
      });
      // Uma fonte para o nome comercial depois de ativar (não há segundo cadastro de organização).
      const name = (row.config as { profile?: { company_name?: string } }).profile?.company_name;
      if (name) await tx.organization.update({ where: { id: actor.organizationId }, data: { commercialName: name } });
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'agent_config.activated',
        targetType: 'agent_config',
        targetId: row.id,
        payload: { version: row.version, config_hash: row.configHash },
      });
      return view(row);
    });
  }

  /** Rollback: copia uma versão para o rascunho (cria N+1 ou substitui o rascunho, com draft_revision). */
  async restore(actor: Actor, version: number, body: z.infer<typeof RestoreBody>) {
    return this.db.$transaction(async (tx) => {
      const source = await tx.agentConfig.findUnique({
        where: { organizationId_version: { organizationId: actor.organizationId, version } },
      });
      if (!source || source.status === 'DRAFT') throw notFound('Versão');
      const draft = await this.lockedDraft(tx, actor, body.draft_revision);
      const config = source.config as DraftConfig;
      const row = draft
        ? await tx.agentConfig.update({
            where: { id: draft.id },
            data: {
              config: config as Prisma.InputJsonValue,
              configHash: configHash(config),
              revision: { increment: 1 },
              completedSteps: source.completedSteps,
            },
          })
        : await this.createDraft(tx, actor, config, source.completedSteps);
      await this.audit.record(tx, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        action: 'agent_config.restored',
        targetType: 'agent_config',
        targetId: row.id,
        payload: { version: row.version, from_version: version, config_hash: row.configHash },
      });
      return view(row);
    });
  }

  // --- internos ---

  private lockOrg(tx: Tx, organizationId: string) {
    return tx.$queryRaw`SELECT 1 FROM core.organizations WHERE id = ${organizationId}::uuid FOR UPDATE`;
  }

  /** Rascunho travado; com rascunho existente, `draft_revision` é obrigatório e precisa bater. */
  private async lockedDraft(tx: Tx, actor: Actor, expected: number | undefined) {
    await this.lockOrg(tx, actor.organizationId);
    const draft = await tx.agentConfig.findFirst({ where: { organizationId: actor.organizationId, status: 'DRAFT' } });
    if (draft && draft.revision !== expected) {
      throw conflict(
        'DRAFT_REVISION_CONFLICT',
        `Rascunho está na revisão ${draft.revision}; recarregue antes de salvar.`,
      );
    }
    return draft;
  }

  private async createDraft(tx: Tx, actor: Actor, config: DraftConfig, steps: string[]) {
    const last = await tx.agentConfig.findFirst({
      where: { organizationId: actor.organizationId },
      orderBy: { version: 'desc' },
    });
    return tx.agentConfig.create({
      data: {
        organizationId: actor.organizationId,
        version: (last?.version ?? 0) + 1,
        config: config as Prisma.InputJsonValue,
        configHash: configHash(config),
        completedSteps: steps,
        createdByUserId: actor.userId,
      },
    });
  }

  private async criticalScenarios(organizationId: string) {
    let rows = await this.db.trainingScenario.findMany({
      where: { organizationId, isCritical: true },
      select: { id: true },
    });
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
      rows = await this.db.trainingScenario.findMany({
        where: { organizationId, isCritical: true },
        select: { id: true },
      });
    }
    return rows.map((r) => r.id);
  }

  private lastSimulation(db: Db | Tx, organizationId: string, version: number) {
    return db.aiRun.findFirst({
      where: { organizationId, kind: 'SIMULATION', orgConfigVersion: version },
      orderBy: { createdAt: 'desc' },
      select: { status: true, input: true, output: true, promptTemplateVersion: true },
    });
  }

  /** Resultado por cenário, sem texto de mensagens; "crítico" vem do cadastro do cenário, não do engine. */
  private async summary(organizationId: string, version: number, run: SimulationRow, db: Db | Tx = this.db) {
    const input = run.input as {
      config_hash?: string;
      catalog_revision?: number;
      scenarios?: { scenario_id: string }[];
    };
    const results =
      (run.output as { results?: { scenario_id: string; passed: boolean; failures?: string[] }[] } | null)?.results ??
      [];
    const ids = (input.scenarios ?? []).map((s) => s.scenario_id);
    const scenarios = await db.trainingScenario.findMany({
      where: { organizationId, id: { in: ids } },
      select: { id: true, name: true, isCritical: true },
    });
    const rows = scenarios.map((s) => {
      const r = results.find((x) => x.scenario_id === s.id);
      return {
        scenario_id: s.id,
        name: s.name,
        is_critical: s.isCritical,
        passed: Boolean(r?.passed),
        failures: r ? (r.failures ?? []) : ['sem resultado'],
      };
    });
    const critical = rows.filter((r) => r.is_critical);
    return {
      config_version: version,
      config_hash: input.config_hash ?? '',
      catalog_revision: input.catalog_revision ?? 0,
      status: run.status,
      critical_total: critical.length,
      critical_passed: critical.filter((r) => r.passed).length,
      prompt_template_version: run.promptTemplateVersion,
      results: rows,
    };
  }
}

@Controller('organizations/current/agent-config')
export class AgentConfigController {
  constructor(private readonly svc: AgentConfigService) {}

  @MinRole('sales')
  @Get()
  overview(@CurrentActor() actor: Actor) {
    return this.svc.overview(actor);
  }

  @MinRole('admin')
  @Put('draft/:step')
  saveStep(@CurrentActor() actor: Actor, @Param('step') step: string, @Body() body: unknown) {
    if (!(STEPS as readonly string[]).includes(step)) throw notFound('Etapa');
    return this.svc.saveStep(actor, step as Step, body);
  }

  @MinRole('admin')
  @Post('draft/simulations')
  @HttpCode(202)
  @Idempotent()
  simulate(@CurrentActor() actor: Actor) {
    return this.svc.simulate(actor);
  }

  @MinRole('sales')
  @Get('versions/:version/simulation')
  simulation(@CurrentActor() actor: Actor, @Param('version', ParseIntPipe) version: number) {
    return this.svc.simulation(actor, version);
  }

  @MinRole('admin')
  @Post('draft/activate')
  @HttpCode(200)
  @Idempotent()
  activate(@CurrentActor() actor: Actor, @Body(zp(ActivateBody)) body: z.infer<typeof ActivateBody>) {
    return this.svc.activate(actor, body);
  }

  @MinRole('admin')
  @Post('versions/:version/restore')
  @HttpCode(200)
  @Idempotent()
  restore(
    @CurrentActor() actor: Actor,
    @Param('version', ParseIntPipe) version: number,
    @Body(zp(RestoreBody)) body: z.infer<typeof RestoreBody>,
  ) {
    return this.svc.restore(actor, version, body);
  }
}

@Module({
  imports: [AiGatewayModule],
  controllers: [AgentConfigController],
  providers: [AgentConfigService],
})
export class AgentConfigModule {}
