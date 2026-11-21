import { describe, expect, it } from 'vitest';
import type { Lead } from '@/lib/api/provisional';
import { commonTargets } from './BulkActions';

const lead = (status: Lead['status']) => ({ status }) as Lead;

describe('"Mover N para…" em lote', () => {
  it('só oferece destinos permitidos para todos, sem Perdido (exige motivo por lead)', () => {
    const one = commonTargets([lead('NEW')]);
    expect(one.length).toBeGreaterThan(0);
    expect(one).not.toContain('LOST');
    // estados terminais não têm destino em comum com ninguém
    expect(commonTargets([lead('NEW'), lead('WON')])).toEqual([]);
    expect(commonTargets([])).toEqual([]);
  });
});
