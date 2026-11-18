import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  AGENT_ACTIONS,
  AIClassificationZ,
  CUSTOMER_TOPICS,
  GUARDRAIL_FLAGS,
  INTENTS,
  LEAD_STATUSES,
  OBJECTION_TYPES,
  PromptRunMetaZ,
  SuggestedReplyZ,
} from './ai-schemas';

const schema = (name: string) =>
  JSON.parse(
    readFileSync(join(__dirname, '../../../../docs/contracts/schemas', `${name}.schema.json`), 'utf8'),
  ) as Record<string, any>;

describe('espelho dos JSON Schemas de contrato', () => {
  it('enums idênticos', () => {
    expect([...LEAD_STATUSES]).toEqual(schema('LeadStatus').enum);
    expect([...AGENT_ACTIONS]).toEqual(schema('AgentAction').enum);
    const c = schema('AIClassification').properties;
    expect([...INTENTS]).toEqual(c.intent.enum);
    expect([...OBJECTION_TYPES]).toEqual(c.objections.items.properties.type.enum);
    expect([...GUARDRAIL_FLAGS]).toEqual(schema('SuggestedReply').properties.guardrail_flags.items.enum);
    expect([...CUSTOMER_TOPICS]).toEqual(c.customer_topic.enum);
  });
  it('campos obrigatórios idênticos', () => {
    const req = (z: { shape: Record<string, { isOptional(): boolean }> }) =>
      Object.entries(z.shape)
        .filter(([, v]) => !v.isOptional())
        .map(([k]) => k)
        .sort();
    expect(req(AIClassificationZ)).toEqual([...schema('AIClassification').required].sort());
    expect(req(SuggestedReplyZ)).toEqual([...schema('SuggestedReply').required].sort());
    expect(req(PromptRunMetaZ)).toEqual([...schema('PromptRunMeta').required].sort());
  });
});
