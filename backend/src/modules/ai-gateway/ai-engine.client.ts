import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';

import { currentRequestId, logger } from '../../common/logger';
import { APP_CONFIG, type AppConfig } from '../../config/env';
import {
  type AiAgentConfig,
  type AiCatalogItem,
  type AiCommercialTerms,
  type AiMessage,
  AiHealthZ,
  type AIClassification,
  AIClassificationZ,
  type CommercialContext,
  IndexResultZ,
  OutreachDraftZ,
  ProviderCheckZ,
  SimulationResultZ,
  SuggestedReplyZ,
} from './ai-schemas';

export type AiFailureKind = 'unavailable' | 'invalid_output' | 'rejected';

/** Falha ao falar com o AI Engine. `unavailable`/`invalid_output` viram HANDOFF AI_UNAVAILABLE no motor. */
export class AiEngineError extends Error {
  constructor(
    readonly kind: AiFailureKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

interface CallOpts {
  timeoutMs?: number;
}

/**
 * Cliente tipado do AI Engine (openapi.ai-engine.v1.yaml). Bearer AI_INTERNAL_TOKEN, X-Request-ID,
 * timeout por chamada e uma retentativa só em erro de rede (nunca em timeout nem em resposta HTTP).
 * Toda resposta é validada no schema: fora dele = `invalid_output`.
 */
@Injectable()
export class AiEngineClient {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  health() {
    return this.call('GET', '/health', undefined, AiHealthZ, { timeoutMs: 5_000 });
  }
  checkProvider() {
    return this.call('POST', '/v1/providers/check', {}, ProviderCheckZ, { timeoutMs: 5_000 });
  }
  classify(body: {
    organization_id: string;
    conversation_id: string;
    message: AiMessage;
    history?: AiMessage[];
    context?: CommercialContext;
    agent_config?: AiAgentConfig;
  }) {
    return this.call('POST', '/v1/classify', body, AIClassificationZ);
  }
  suggestReply(body: {
    organization_id: string;
    conversation_id: string;
    classification: AIClassification;
    history: AiMessage[];
    playbook_version: string;
    context?: CommercialContext;
    catalog?: AiCatalogItem[];
    commercial_terms?: AiCommercialTerms;
    agent_config?: AiAgentConfig;
  }) {
    return this.call('POST', '/v1/suggest-reply', body, SuggestedReplyZ);
  }
  /** Rascunho da primeira mensagem de campanha (FR-CAMP-002); o backend valida e um humano aprova. */
  outreachDraft(body: {
    organization_id: string;
    lead: {
      company_name: string;
      niche?: string;
      city?: string;
      gaps: string[];
      rating?: number;
      review_count?: number;
    };
    sender: { name: string; company?: string };
    catalog?: AiCatalogItem[];
    agent_config?: AiAgentConfig;
    variation: number;
  }) {
    return this.call('POST', '/v1/outreach-draft', body, OutreachDraftZ, { timeoutMs: 120_000 });
  }
  indexDocuments(body: {
    organization_id: string;
    documents: { document_id: string; version: number; kind: string; collection?: string; text: string }[];
  }) {
    return this.call('POST', '/v1/knowledge/index', body, IndexResultZ, { timeoutMs: 60_000 });
  }
  runSimulation(body: {
    organization_id: string;
    scenarios: unknown[];
    playbook_version?: string;
    catalog?: AiCatalogItem[];
    commercial_terms?: AiCommercialTerms;
    agent_config?: AiAgentConfig;
  }) {
    return this.call('POST', '/v1/simulations/run', body, SimulationResultZ);
  }

  private async call<S extends z.ZodType>(
    method: 'GET' | 'POST',
    path: string,
    body: unknown,
    schema: S,
    opts: CallOpts = {},
  ): Promise<z.infer<S>> {
    const url = new URL(path, this.config.AI_ENGINE_URL).toString();
    const timeoutMs = opts.timeoutMs ?? this.config.AI_ENGINE_TIMEOUT_MS;
    const started = Date.now();
    let res: Response | undefined;
    for (let attempt = 1; attempt <= 2 && !res; attempt++) {
      try {
        res = await fetch(url, {
          method,
          headers: {
            authorization: `Bearer ${this.config.AI_INTERNAL_TOKEN}`,
            'x-request-id': currentRequestId() ?? '',
            ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        const timedOut = (err as Error).name === 'TimeoutError';
        if (timedOut || attempt === 2) {
          logger.event('warn', 'ai_engine_unavailable', { path, attempt, timedOut, durationMs: Date.now() - started });
          throw new AiEngineError('unavailable', timedOut ? 'timeout' : 'network error');
        }
      }
    }
    const response = res!;
    logger.event('debug', 'ai_engine_call', { path, status: response.status, durationMs: Date.now() - started });
    if (response.status >= 500) throw new AiEngineError('unavailable', `HTTP ${response.status}`, response.status);
    if (response.status === 401) {
      // Token interno divergente entre backend e AI Engine: erro de configuração, não de IA.
      logger.event('error', 'ai_engine_unauthorized', { path });
    }
    if (!response.ok) throw new AiEngineError('rejected', `HTTP ${response.status}`, response.status);
    const json: unknown = await response.json().catch(() => undefined);
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      logger.event('warn', 'ai_engine_invalid_output', { path, issues: parsed.error.issues.length });
      throw new AiEngineError('invalid_output', 'resposta fora do schema');
    }
    return parsed.data;
  }
}
