import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  HOT_MIN,
  isHighTicketNiche,
  scoreSiteV1,
  SITE_RULES_VERSION,
  temperatureOf,
  WARM_MIN,
} from './prospecting.rules';

const base = {
  segment: 'Clínica odontológica',
  websiteUri: null as string | null,
  websiteIsSocialOnly: false,
  websiteReachable: null as boolean | null,
  rating: 4.7,
  userRatingCount: 120,
  phone: '(31) 3333-0001',
  businessStatus: 'OPERATIONAL' as string | null,
};

describe('score-site-v1 (vender site, maps_scraper)', () => {
  it('sem site, ativa, nicho de ticket alto = 100 e quente, com motivos', () => {
    const s = scoreSiteV1(base);
    expect(s).toMatchObject({ score: 100, temperature: 'hot', rulesVersion: SITE_RULES_VERSION });
    expect(s.breakdown.map((r) => [r.rule, r.points])).toEqual([
      ['NO_WEBSITE', 50],
      ['REVIEWS_HIGH', 15],
      ['RATING_GOOD', 10],
      ['HAS_PHONE', 10],
      ['HIGH_TICKET_NICHE', 15],
    ]);
    expect(s.breakdown[1]!.reason).toBe('120 avaliações (≥ 50): empresa ativa');
  });

  it('só rede social conta quase como sem site; site próprio derruba a temperatura', () => {
    expect(scoreSiteV1({ ...base, websiteUri: 'https://instagram.com/x', websiteIsSocialOnly: true }).score).toBe(90);
    const own = scoreSiteV1({ ...base, websiteUri: 'https://clinica.com.br' });
    expect(own).toMatchObject({ score: 50, temperature: 'warm' });
    expect(scoreSiteV1({ ...base, websiteUri: 'https://clinica.com.br', segment: 'Padaria' }).temperature).toBe('cold');
    expect(scoreSiteV1({ ...base, websiteUri: 'https://clinica.com.br', websiteReachable: false }).score).toBe(75);
  });

  it('pouca atividade e sem dado na fonte não inventam pontos', () => {
    const s = scoreSiteV1({ ...base, segment: 'Padaria', rating: null, userRatingCount: null, phone: null });
    expect(s).toMatchObject({ score: 50, temperature: 'warm' });
    expect(s.breakdown.find((r) => r.rule === 'REVIEWS')!.reason).toBe('avaliações: sem dado na fonte');
    expect(scoreSiteV1({ ...base, userRatingCount: 12, rating: 3.9 }).breakdown.map((r) => r.points)).toEqual([
      50, 8, 0, 10, 15,
    ]);
  });

  it('empresa fechada = 0 e fria', () => {
    expect(scoreSiteV1({ ...base, businessStatus: 'CLOSED_PERMANENTLY' })).toMatchObject({
      score: 0,
      temperature: 'cold',
    });
  });

  it('limiares de temperatura', () => {
    expect([
      temperatureOf(HOT_MIN),
      temperatureOf(HOT_MIN - 1),
      temperatureOf(WARM_MIN),
      temperatureOf(WARM_MIN - 1),
    ]).toEqual(['hot', 'warm', 'warm', 'cold']);
  });

  it('paridade com o grupo "Ticket mais alto" de frontend/src/features/prospeccao/lib/niches.ts', () => {
    const src = readFileSync(join(__dirname, '../../../../frontend/src/features/prospeccao/lib/niches.ts'), 'utf8');
    const group = (label: string) => {
      const block = src.split(`label: '${label}'`)[1]!.split(']')[0]!;
      return [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]!);
    };
    const high = group('Ticket mais alto');
    const others = group('Outros nichos');
    expect(high.length).toBeGreaterThan(10);
    expect(others.length).toBeGreaterThan(10);
    expect(high.filter((n) => !isHighTicketNiche(n))).toEqual([]);
    expect(others.filter((n) => isHighTicketNiche(n))).toEqual([]);
  });
});
