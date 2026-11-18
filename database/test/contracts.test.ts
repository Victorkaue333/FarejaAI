/**
 * Equivalência enum Prisma ⇄ JSON Schema (DATABASE.md, SDD §6.1). Não precisa de banco.
 */
import { readFileSync } from 'node:fs';
import * as path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  AgentAction,
  ConversationState,
  ExclusionReason,
  HandoffReason,
  HandoffState,
  LeadStatus,
  MatchConfidence,
  MatchMethod,
  ProspectingStatus,
  SearchRunStatus,
  TriggerKind,
} from '../src/generated/prisma/enums';

const SCHEMAS = path.join(__dirname, '..', '..', 'docs', 'contracts', 'schemas');
const load = (name: string) => JSON.parse(readFileSync(path.join(SCHEMAS, `${name}.schema.json`), 'utf8'));
const values = (e: Record<string, string>) => Object.values(e).sort();
const sorted = (xs: (string | null)[]) => xs.filter((x): x is string => x !== null).sort();

const handoff = load('HumanHandoff').properties;
const candidate = load('LeadCandidate').properties;
const run = load('ProspectingSearch').$defs.run.properties;

const cases: [string, Record<string, string>, (string | null)[]][] = [
  ['LeadStatus', LeadStatus, load('LeadStatus').enum],
  ['ConversationState', ConversationState, load('ConversationState').enum],
  ['AgentAction', AgentAction, load('AgentAction').enum],
  ['HandoffReason', HandoffReason, handoff.reason.enum],
  ['HandoffState', HandoffState, handoff.state.enum],
  ['TriggerKind', TriggerKind, handoff.triggered_by.properties.kind.enum],
  ['SearchRunStatus', SearchRunStatus, run.status.enum],
  ['ProspectingStatus', ProspectingStatus, candidate.prospecting_status.enum],
  ['ExclusionReason', ExclusionReason, candidate.exclusion_reason.enum],
  ['MatchMethod', MatchMethod, candidate.match.properties.method.enum],
  ['MatchConfidence', MatchConfidence, candidate.match.properties.confidence.enum],
];

describe('enums do Prisma iguais aos JSON Schemas de docs/contracts', () => {
  it.each(cases)('%s', (_name, prismaEnum, schemaEnum) => {
    expect(values(prismaEnum)).toEqual(sorted(schemaEnum));
  });
});
