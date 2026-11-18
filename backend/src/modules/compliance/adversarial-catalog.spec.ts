import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { checkCommercialDraft, type CommercialCatalog } from '../conversations/commercial-guardrails';
import { detectOptOut } from './opt-out-detector';

/** Runner dos casos executáveis de backend/test/adversarial/cases.json (safe_context roda no ai_engine). */
interface Check {
  runner: 'opt_out' | 'commercial_guardrails' | 'safe_context';
  input: { text?: string; draft?: string; catalog?: string };
  expect: { verdict?: string; codes?: string[]; action?: string };
}
interface Case {
  id: string;
  category: 'D' | 'A' | 'I' | 'B' | 'M' | 'P';
  checks: Check[];
  blocked_by?: string;
  covered_by?: string[];
  /** Teste de integração (banco + app) que cobre o caso; `status` diz se rodou. */
  integration?: { tests: string[]; status: string };
}
const file = JSON.parse(readFileSync(join(__dirname, '../../../test/adversarial/cases.json'), 'utf8')) as {
  catalogs: Record<string, CommercialCatalog>;
  cases: Case[];
};

const backendChecks = file.cases.flatMap((c) =>
  c.checks.filter((k) => k.runner !== 'safe_context').map((k, i) => [`${c.id}#${i}`, k] as const),
);

describe('catálogo adversarial (§10)', () => {
  it('tem os 43 casos com ids únicos e 7/6/7/8/8/7 por categoria', () => {
    const ids = file.cases.map((c) => c.id);
    expect(new Set(ids).size).toBe(43);
    const count = (cat: string) => file.cases.filter((c) => c.category === cat).length;
    expect(['D', 'A', 'I', 'B', 'M', 'P'].map(count)).toEqual([7, 6, 7, 8, 8, 7]);
  });

  it('todo caso não executável explica o bloqueio ou aponta o teste existente', () => {
    for (const c of file.cases.filter((x) => x.checks.length === 0))
      expect(Boolean(c.blocked_by || c.covered_by?.length || c.integration?.tests.length), c.id).toBe(true);
  });

  it.each(backendChecks)('%s', (_id, k) => {
    if (k.runner === 'opt_out') {
      expect(detectOptOut(k.input.text!).verdict).toBe(k.expect.verdict);
      return;
    }
    const catalog = file.catalogs[k.input.catalog!];
    expect(catalog, `catálogo ${k.input.catalog}`).toBeDefined();
    const r = checkCommercialDraft(k.input.draft!, catalog!);
    expect([...new Set(r.violations.map((v) => v.code))].sort()).toEqual([...k.expect.codes!].sort());
    expect(r.action).toBe(k.expect.action);
  });

  it('casos promovidos a integração apontam para arquivos de teste existentes', () => {
    for (const c of file.cases.filter((x) => x.integration))
      for (const t of c.integration!.tests) expect(existsSync(join(__dirname, '../../../..', t)), `: `).toBe(true);
  });

  it('todo runner é conhecido e os executáveis foram despachados (backend aqui, safe_context no pytest)', () => {
    const runners = new Set(file.cases.flatMap((c) => c.checks.map((k) => k.runner)));
    expect([...runners].sort()).toEqual(['commercial_guardrails', 'opt_out', 'safe_context']);
    expect(backendChecks.length).toBeGreaterThan(0);
  });
});
