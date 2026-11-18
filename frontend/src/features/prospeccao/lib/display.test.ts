import { describe, expect, it } from 'vitest';
import { mockCandidates } from '../mocks/prospecting';
import { mapMarkerKind, sortCandidates } from './display';

const base = mockCandidates.find((c) => c.prospecting_status === 'NEW' && !c.exclusion_reason)!;

describe('mapMarkerKind', () => {
  it('já prospectada vence qualquer outro sinal', () => {
    const c = {
      ...base,
      prospecting_status: 'CLIENT' as const,
      exclusion_reason: 'CLIENT' as const,
    };
    expect(mapMarkerKind({ ...c, signals: { ...c.signals, has_website: false } })).toBe('previous');
  });
  it('sem site verificado vem antes do potencial; não verificado não conta como sem site', () => {
    const noSite = { ...base, score: 95, signals: { ...base.signals, has_website: false } };
    expect(mapMarkerKind(noSite)).toBe('no_site');
    const unknown = { ...base, score: 95, signals: { ...base.signals, has_website: null } };
    expect(mapMarkerKind(unknown)).toBe('potential');
    expect(mapMarkerKind({ ...unknown, score: 69 })).toBe('other');
  });
});

describe('sortCandidates', () => {
  const list = [
    { display_name: 'Beta', score: 50 },
    { display_name: 'Álvaro', score: 90 },
    { display_name: 'Carlos', score: 70 },
  ];
  it('ordena por potencial e por nome sem mudar a lista original', () => {
    expect(sortCandidates(list, 'score_desc').map((c) => c.score)).toEqual([90, 70, 50]);
    expect(sortCandidates(list, 'score_asc').map((c) => c.score)).toEqual([50, 70, 90]);
    expect(sortCandidates(list, 'name').map((c) => c.display_name)).toEqual([
      'Álvaro',
      'Beta',
      'Carlos',
    ]);
    expect(list[0]!.display_name).toBe('Beta');
  });
});
