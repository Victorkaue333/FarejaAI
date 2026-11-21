import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  bucketOf,
  exclusionFor,
  isSocialOnly,
  nameAddressKey,
  normalizeDomain,
  normalizePhone,
  phoneKind,
  resolveIdentity,
  RULES_VERSION,
  scoreV1,
  topExclusion,
} from './prospecting.rules';

/**
 * Golden portado de leads-google-automation/ai_engine/tests/fixtures (places_raw.json + golden_scoring.json).
 * `score`/`wa` = valores gravados do legado. Divergência deliberada: "Padaria Com Site" e "Oficina Com Site BR"
 * eram descartadas com score 0 e sem link wa.me; aqui site é sinal, nunca filtro: pontuam normalmente (100 e 80).
 */
const GOLDEN = [
  {
    name: 'Padaria Com Site',
    website: 'https://padariacomsite.com',
    rating: 4.8,
    reviews: 300,
    photos: 4,
    intl: '+55 11 98765-4321',
    score: 100,
    wa: 'https://wa.me/5511987654321',
  },
  {
    name: 'Oficina Com Site BR',
    website: 'https://oficina.com.br',
    rating: 4.2,
    reviews: 80,
    photos: 1,
    national: '(11) 3333-4444',
    score: 80,
    wa: 'https://wa.me/551133334444',
  },
  {
    name: 'Barbearia Instagram',
    website: 'https://instagram.com/barbearia',
    rating: 4.9,
    reviews: 120,
    photos: 3,
    intl: '+55 11 91111-2222',
    score: 100,
    wa: 'https://wa.me/5511911112222',
  },
  {
    name: 'Lanchonete Facebook',
    website: 'https://facebook.com/lanchonete',
    rating: 4.1,
    reviews: 60,
    photos: 3,
    national: '(11) 92222-3333',
    score: 100,
    wa: 'https://wa.me/5511922223333',
  },
  {
    name: 'Studio Linktree',
    website: 'https://linktr.ee/studio',
    rating: 5.0,
    reviews: 15,
    photos: 1,
    intl: '+55 11 93333-4444',
    score: 60,
    wa: 'https://wa.me/5511933334444',
  },
  {
    name: 'Doceria WaMe',
    website: 'https://wa.me/5511999998888',
    rating: 4.4,
    reviews: 51,
    photos: 0,
    national: '11944445555',
    score: 80,
    wa: 'https://wa.me/5511944445555',
  },
  {
    name: 'Pizzaria ApiWhats',
    website: 'https://api.whatsapp.com/send?phone=5511988887777',
    rating: 3.5,
    reviews: 9,
    photos: 2,
    score: 0,
  },
  {
    name: 'Salao TikTok',
    website: 'https://tiktok.com/@salao',
    rating: 4.0,
    reviews: 11,
    photos: 3,
    intl: '+55 11 95555-6666',
    score: 80,
    wa: 'https://wa.me/5511955556666',
  },
  {
    name: 'Mercado MAIUSCULO',
    website: 'HTTPS://INSTAGRAM.COM/MERCADO',
    rating: 4.7,
    reviews: 200,
    photos: 5,
    intl: '+55 11 96666-7777',
    score: 100,
    wa: 'https://wa.me/5511966667777',
  },
  {
    name: 'Acougue Offline',
    rating: 4.6,
    reviews: 250,
    photos: 4,
    intl: '+55 11 97777-8888',
    score: 100,
    wa: 'https://wa.me/5511977778888',
  },
  {
    name: 'Score Cem',
    rating: 4.0,
    reviews: 51,
    photos: 3,
    national: '11988887777',
    score: 100,
    wa: 'https://wa.me/5511988887777',
  },
  { name: 'Score Zero', rating: 3.9, reviews: 10, photos: 2, score: 0 },
  { name: 'Fronteira Aval 50', rating: 3.0, reviews: 50, photos: 0, score: 20 },
  { name: 'Fronteira Aval 11', rating: 2.0, reviews: 11, photos: 0, score: 20 },
  { name: 'Fronteira Rating 4', rating: 4.0, reviews: 0, photos: 0, score: 20 },
  { name: 'Fronteira Fotos 2', rating: 1.0, reviews: 1, photos: 2, score: 0 },
  {
    name: 'Tel Internacional',
    rating: 4.5,
    reviews: 30,
    photos: 1,
    intl: '+55 11 98888-9999',
    score: 60,
    wa: 'https://wa.me/5511988889999',
  },
  {
    name: 'Tel Nacional 11',
    rating: 4.5,
    reviews: 30,
    photos: 1,
    national: '(11) 98888-9999',
    score: 60,
    wa: 'https://wa.me/5511988889999',
  },
  {
    name: 'Tel Fixo 10',
    rating: 4.5,
    reviews: 30,
    photos: 1,
    national: '(11) 3333-4444',
    score: 60,
    wa: 'https://wa.me/551133334444',
  },
  { name: 'Tel Curto', rating: 4.5, reviews: 30, photos: 1, national: '12345', score: 60 },
  { name: 'Sem Nome', photos: 0, score: 0 },
  {
    name: 'Prioridade Telefone',
    rating: 4.5,
    reviews: 30,
    photos: 1,
    intl: '+55 21 90000-1111',
    national: '(11) 92222-3333',
    score: 60,
    wa: 'https://wa.me/5521900001111',
  },
  {
    name: 'Website Vazio',
    website: '',
    rating: 4.3,
    reviews: 70,
    photos: 3,
    national: '11955556666',
    score: 100,
    wa: 'https://wa.me/5511955556666',
  },
] as {
  name: string;
  website?: string;
  rating?: number;
  reviews?: number;
  photos: number;
  intl?: string;
  national?: string;
  score: number;
  wa?: string;
}[];

const scoreOf = (g: (typeof GOLDEN)[number]) => {
  const phone = g.intl ?? g.national ?? null;
  const site = g.website || null;
  return scoreV1({
    details: { rating: g.rating ?? null, userRatingCount: g.reviews ?? null, photoCount: g.photos, phone },
    signals: { hasWebsite: Boolean(site), websiteIsSocialOnly: isSocialOnly(site), websiteReachable: null },
  });
};

describe('score-v1 (golden do repositório de referência, SDD §10.1)', () => {
  it.each(GOLDEN.map((g) => [g.name, g] as const))('%s', (_, g) => {
    const s = scoreOf(g);
    expect(s.score).toBe(g.score);
    expect(s.rulesVersion).toBe(RULES_VERSION);
    expect(s.breakdown.reduce((a, r) => a + r.points, 0)).toBe(g.score);
  });
  it('empresa com site próprio não é descartada (sinal informativo de 0 ponto)', () => {
    const s = scoreOf(GOLDEN[0]!);
    expect(s.score).toBe(100);
    expect(s.breakdown).toContainEqual({ rule: 'HAS_WEBSITE', points: 0, reason: 'tem site' });
  });
  it('fronteiras estritas: 50 avaliações = 20, 51 = 40; 2 fotos = 0; nota 4,0 pontua', () => {
    const base = { rating: 0, userRatingCount: 0, photoCount: 0, phone: null };
    const sig = { hasWebsite: null, websiteIsSocialOnly: null, websiteReachable: null };
    expect(scoreV1({ details: { ...base, userRatingCount: 50 }, signals: sig }).score).toBe(20);
    expect(scoreV1({ details: { ...base, userRatingCount: 51 }, signals: sig }).score).toBe(40);
    expect(scoreV1({ details: { ...base, photoCount: 2 }, signals: sig }).score).toBe(0);
    expect(scoreV1({ details: { ...base, rating: 4 }, signals: sig }).score).toBe(20);
  });
  it('sem Place Details: 0 ponto com motivo "não avaliado", sinais "não verificado"', () => {
    const s = scoreV1({
      details: null,
      signals: { hasWebsite: null, websiteIsSocialOnly: null, websiteReachable: null },
    });
    expect(s.score).toBe(0);
    expect(s.breakdown.filter((r) => r.reason.startsWith('não avaliado'))).toHaveLength(4);
    expect(s.breakdown.filter((r) => r.reason === 'não verificado')).toHaveLength(3);
  });
});

describe('normalização', () => {
  it.each(GOLDEN.map((g) => [g.name, g] as const))('telefone/wa.me: %s', (_, g) => {
    const e164 = normalizePhone(g.intl ?? g.national);
    expect(e164 ? `https://wa.me/${e164.slice(1)}` : undefined).toBe(g.wa);
  });
  it('telefone curto ou vazio → null; E.164 válido', () => {
    expect(normalizePhone('12345')).toBeNull();
    expect(normalizePhone(null)).toBeNull();
    expect(normalizePhone('(81) 3456-7890')).toBe('+558134567890');
    expect(normalizePhone('+55 81 3456-7890')).toBe('+558134567890');
  });
  it('tipo do telefone BR: celular, fixo ou inválido', () => {
    expect(phoneKind('+5555991234567')).toBe('MOBILE');
    expect(phoneKind('+558134567890')).toBe('LANDLINE');
    expect(phoneKind('+55991234567')).toBeNull(); // o erro antigo do DDD 55
    expect(phoneKind('+14155550100')).toBeNull();
    expect(phoneKind(null)).toBeNull();
  });
  it('DDD 55 (RS) sem DDI recebe 55; com DDI fica como está', () => {
    expect(normalizePhone('(55) 99123-4567')).toBe('+5555991234567');
    expect(normalizePhone('(55) 3222-1234')).toBe('+555532221234');
    expect(normalizePhone('+55 55 99123-4567')).toBe('+5555991234567');
    expect(normalizePhone('+55 55 3222-1234')).toBe('+555532221234');
  });
  it('domínio: minúsculo, sem www; rede social não vira domínio', () => {
    expect(normalizeDomain('https://WWW.PetFeliz.example/banho')).toBe('petfeliz.example');
    expect(normalizeDomain('petfeliz.example')).toBe('petfeliz.example');
    expect(normalizeDomain('HTTPS://INSTAGRAM.COM/MERCADO')).toBeNull();
    expect(normalizeDomain('https://m.facebook.com/x')).toBeNull();
    expect(normalizeDomain('')).toBeNull();
    expect(isSocialOnly('https://api.whatsapp.com/send?phone=55')).toBe(true);
    expect(isSocialOnly('https://myinstagram.com.br')).toBe(false);
  });
  it('chave nome+endereço ignora acento, caixa, pontuação e espaços', () => {
    expect(nameAddressKey('  PADARIA Pão  Quente ', 'Av. Conde da Boa Vista, 250')).toBe(
      nameAddressKey('padaria pao quente', 'av conde da boa vista 250'),
    );
    expect(nameAddressKey('Padaria', null)).toBeNull();
  });
  it('chave nome+endereço é hash (sem nome/endereço da Places em claro), igual ao sha256 do SQL de retenção', () => {
    const k = nameAddressKey('Padaria Pão Quente', 'Av. Conde da Boa Vista, 250')!;
    expect(k).toMatch(/^[0-9a-f]{64}$/);
    expect(k).not.toMatch(/padaria/);
    // encode(sha256(convert_to('padaria pao quente|av conde da boa vista 250','UTF8')),'hex')
    expect(k).toBe(createHash('sha256').update('padaria pao quente|av conde da boa vista 250').digest('hex'));
  });
});

describe('identidade em níveis (FR-LEAD-005)', () => {
  const a = { id: 'a' };
  const b = { id: 'b' };
  it('place_id e CNPJ = alta e mesma empresa; domínio+telefone = média; nome+endereço = baixa', () => {
    expect(resolveIdentity({ byPlaceId: a, byCnpj: b, byNameAddress: b })).toMatchObject({
      method: 'PLACE_ID',
      confidence: 'HIGH',
      matched: a,
      sameCompany: true,
    });
    expect(resolveIdentity({ byCnpj: b, byDomainPhone: a })).toMatchObject({ method: 'CNPJ', sameCompany: true });
    expect(resolveIdentity({ byDomainPhone: a, byNameAddress: b })).toMatchObject({
      method: 'DOMAIN_PHONE',
      confidence: 'MEDIUM',
      sameCompany: false,
    });
    expect(resolveIdentity({ byNameAddress: b })).toMatchObject({
      method: 'NAME_ADDRESS',
      confidence: 'LOW',
      sameCompany: false,
    });
    expect(resolveIdentity({})).toEqual({ method: 'NONE', confidence: 'NONE', matched: null, sameCompany: false });
  });
});

describe('motivo de exclusão', () => {
  const none = { prospectingStatus: 'NEW' as const, lead: null, suppressed: false };
  const lead = (status: string, lostReason: string | null = null) => ({ status, lostReason }) as never;
  it('empresa sem trabalho comercial é nova', () => expect(exclusionFor(none)).toBeNull());
  it.each([
    [{ ...none, lead: lead('NEW') }, 'ALREADY_LEAD'],
    [{ ...none, lead: lead('LOST', 'NO_INTEREST') }, 'ALREADY_LEAD'],
    [{ ...none, lead: lead('CONTACTED') }, 'ALREADY_CONTACTED'],
    [{ ...none, lead: lead('PROPOSAL') }, 'IN_NEGOTIATION'],
    [{ ...none, lead: lead('LOST', 'PROPOSAL_REJECTED') }, 'PROPOSAL_REJECTED'],
    [{ ...none, lead: lead('WON') }, 'CLIENT'],
    [{ ...none, suppressed: true }, 'DO_NOT_CONTACT'],
    [{ ...none, lead: lead('WON'), suppressed: true }, 'DO_NOT_CONTACT'],
    [{ ...none, prospectingStatus: 'PROPOSAL_REJECTED' as const, lead: lead('RESEARCHED') }, 'PROPOSAL_REJECTED'],
  ])('%o → %s', (state, expected) => expect(exclusionFor(state)).toBe(expected));
  it('prioridade DO_NOT_CONTACT > CLIENT > PROPOSAL_REJECTED > IN_NEGOTIATION > ALREADY_CONTACTED > ALREADY_LEAD', () => {
    expect(topExclusion(['ALREADY_LEAD', 'IN_NEGOTIATION', 'ALREADY_CONTACTED'])).toBe('IN_NEGOTIATION');
    expect(topExclusion(['CLIENT', 'DO_NOT_CONTACT'])).toBe('DO_NOT_CONTACT');
    expect(topExclusion(['PROPOSAL_REJECTED', 'CLIENT'])).toBe('CLIENT');
    expect(topExclusion([null, undefined])).toBeNull();
  });
  it('visões disjuntas: excluída → previous; baixa/média sem exclusão → uncertain', () => {
    expect(bucketOf('CLIENT', 'LOW')).toBe('previous');
    expect(bucketOf(null, 'LOW')).toBe('uncertain');
    expect(bucketOf(null, 'MEDIUM')).toBe('uncertain');
    expect(bucketOf(null, 'HIGH')).toBe('new');
    expect(bucketOf(null, 'NONE')).toBe('new');
  });
});
