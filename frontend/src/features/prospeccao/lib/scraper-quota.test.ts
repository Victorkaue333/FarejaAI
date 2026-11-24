import { describe, expect, it } from 'vitest';
import type { ScraperQuota } from '@/lib/api/contracts';
import { intervalCountdown, onlyIntervalBlock, quotaBlockReason } from './scraper';

const inMs = (ms: number) => new Date(Date.now() + ms).toISOString();
const quota = (over: Partial<ScraperQuota> = {}): ScraperQuota => ({
  searches_per_day: 6,
  searches_left_today: 5,
  max_results_per_search: 120,
  min_interval_minutes: 5,
  next_allowed_at: null,
  blocked_until: null,
  busy: false,
  neighborhood_mode_enabled: false,
  ...over,
});

describe('intervalo entre buscas', () => {
  it('conta o tempo que falta em m:ss e some quando passa', () => {
    const now = Date.now();
    const q = quota({ next_allowed_at: new Date(now + 187_000).toISOString() });
    expect(intervalCountdown(q, now)).toBe('3:07');
    expect(intervalCountdown(q, now + 187_000)).toBeNull();
    expect(intervalCountdown(quota())).toBeNull();
  });

  it('o motivo do bloqueio traz o contador', () => {
    expect(quotaBlockReason(quota({ next_allowed_at: inMs(60_000) }))).toMatch(/faltam [01]:\d\d/);
  });

  it('só oferece pular quando nada além do intervalo segura a busca', () => {
    const waiting = { next_allowed_at: inMs(60_000) };
    expect(onlyIntervalBlock(quota(waiting))).toBe(true);
    expect(onlyIntervalBlock(quota())).toBe(false);
    expect(onlyIntervalBlock(quota({ ...waiting, busy: true }))).toBe(false);
    expect(onlyIntervalBlock(quota({ ...waiting, searches_left_today: 0 }))).toBe(false);
    expect(onlyIntervalBlock(quota({ ...waiting, blocked_until: inMs(3_600_000) }))).toBe(false);
  });
});
