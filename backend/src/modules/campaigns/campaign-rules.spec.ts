import { describe, expect, it } from 'vitest';

import { parseCommercialCatalog } from '../conversations/commercial-guardrails';
import {
  asksIfAutomated,
  DEFAULT_WINDOWS,
  type EligibilityFacts,
  ensureOptOut,
  exclusionReason,
  gapsOf,
  isValidE164,
  isValidTimeZone,
  localClock,
  matchesWebsiteFilter,
  nextWindow,
  nicheMatches,
  planSend,
  policySkipCode,
  type SendPlanInput,
  sortedWindows,
  startOfLocalDay,
  templateDraft,
  validateOutreachDraft,
  windowCaps,
} from './campaign-rules';

const TZ = 'America/Sao_Paulo';
/** 2026-11-19 às HH:MM em São Paulo (UTC-3, sem horário de verão). */
const sp = (hhmm: string) => new Date(`2026-11-19T${hhmm}:00-03:00`);

describe('relógio local (fuso da organização)', () => {
  it('data e minuto vêm do fuso, não do UTC', () => {
    // 01:30 UTC do dia 20 ainda é dia 19 em São Paulo.
    expect(localClock(new Date('2026-11-20T01:30:00Z'), TZ)).toMatchObject({
      dateKey: '2026-11-19',
      minute: 22 * 60 + 30,
    });
  });
  it('início do dia local', () => {
    expect(startOfLocalDay(sp('10:15'), TZ).toISOString()).toBe('2026-11-19T03:00:00.000Z');
  });
  it('teto do dia dividido entre as janelas (metade em cada)', () => {
    expect(windowCaps(DEFAULT_WINDOWS, 20)).toEqual([10, 10]);
    expect(windowCaps(DEFAULT_WINDOWS, 5)).toEqual([3, 2]);
  });
  it('próxima janela', () => {
    expect(nextWindow(DEFAULT_WINDOWS, 8 * 60)).toEqual({ today: true, start: 540 });
    expect(nextWindow(DEFAULT_WINDOWS, 13 * 60)).toEqual({ today: true, start: 840 });
    expect(nextWindow(DEFAULT_WINDOWS, 19 * 60)).toEqual({ today: false, start: 540 });
  });
});

describe('planSend: teto diário, janelas, intervalo e pausa', () => {
  const base: SendPlanInput = {
    now: sp('10:00'),
    tz: TZ,
    windows: DEFAULT_WINDOWS,
    dailyCap: 20,
    minIntervalSeconds: 180,
    sentTodayAt: [],
    lastOrgSendAt: null,
    failuresToday: 0,
    maxDailyFailures: 3,
  };
  it('envia dentro da janela, sem tetos atingidos', () => {
    expect(planSend(base)).toEqual({ action: 'SEND' });
  });
  it('fora da janela espera (almoço e noite)', () => {
    expect(planSend({ ...base, now: sp('12:30') })).toMatchObject({ reason: 'OUTSIDE_WINDOW' });
    expect(planSend({ ...base, now: sp('18:00') })).toMatchObject({ reason: 'OUTSIDE_WINDOW' });
    expect(planSend({ ...base, now: sp('08:59') })).toMatchObject({ reason: 'OUTSIDE_WINDOW' });
  });
  it('teto da janela da manhã: 10 de 20', () => {
    const morning = Array.from({ length: 10 }, (_, i) => new Date(sp('09:00').getTime() + i * 600_000));
    expect(planSend({ ...base, now: sp('11:50'), sentTodayAt: morning })).toMatchObject({ reason: 'WINDOW_CAP' });
    // À tarde a outra metade está livre.
    expect(planSend({ ...base, now: sp('14:10'), sentTodayAt: morning })).toEqual({ action: 'SEND' });
  });
  it('teto diário', () => {
    const all = Array.from({ length: 20 }, () => sp('09:30'));
    expect(planSend({ ...base, now: sp('15:00'), sentTodayAt: all })).toMatchObject({ reason: 'DAILY_CAP' });
  });
  it('intervalo mínimo entre envios da organização', () => {
    expect(planSend({ ...base, lastOrgSendAt: new Date(sp('10:00').getTime() - 60_000) })).toMatchObject({
      reason: 'MIN_INTERVAL',
    });
    expect(planSend({ ...base, lastOrgSendAt: new Date(sp('10:00').getTime() - 181_000) })).toEqual({ action: 'SEND' });
  });
  it('limite de falhas do dia pausa antes de tudo', () => {
    expect(planSend({ ...base, now: sp('03:00'), failuresToday: 3 })).toEqual({
      action: 'PAUSE',
      reason: 'FAILURE_LIMIT',
    });
  });
});

describe('elegibilidade (seleção e revalidação no envio)', () => {
  const ok: EligibilityFacts = {
    leadStatus: 'NEW',
    allowedStatuses: ['NEW', 'RESEARCHED', 'QUALIFIED'],
    suppressed: false,
    doNotContact: false,
    client: false,
    humanConversation: false,
    lastOutboundAt: null,
    recontactDays: 30,
    now: sp('10:00'),
    inOtherLiveCampaign: false,
    phone: '+5511987654321',
    score: 70,
    minScore: 50,
    websiteOk: true,
  };
  it('lead limpo é elegível', () => expect(exclusionReason(ok)).toBeNull());
  it.each([
    [{ suppressed: true }, 'SUPPRESSED'],
    [{ leadStatus: 'OPTED_OUT' as const }, 'SUPPRESSED'],
    [{ doNotContact: true }, 'DO_NOT_CONTACT'],
    [{ client: true }, 'CLIENT'],
    [{ leadStatus: 'WON' as const }, 'CLIENT'],
    [{ leadStatus: 'CONTACTED' as const }, 'STATUS_NOT_ALLOWED'],
    [{ humanConversation: true }, 'HUMAN_CONVERSATION'],
    [{ lastOutboundAt: new Date(sp('10:00').getTime() - 5 * 86_400_000) }, 'RECENTLY_CONTACTED'],
    [{ inOtherLiveCampaign: true }, 'IN_OTHER_CAMPAIGN'],
    [{ phone: '+11987654321' }, 'NO_VALID_PHONE'],
    [{ phone: '+12025550123' }, 'NO_VALID_PHONE'],
    [{ phone: null }, 'NO_VALID_PHONE'],
    [{ score: null }, 'NO_SCORE'],
    [{ score: 40 }, 'BELOW_MIN_SCORE'],
    [{ websiteOk: false }, 'WEBSITE_FILTER'],
  ])('%o → %s', (over, code) => {
    expect(exclusionReason({ ...ok, ...over })).toBe(code);
  });
  it('contato antigo (fora da janela de recontato) não exclui', () => {
    expect(exclusionReason({ ...ok, lastOutboundAt: new Date(sp('10:00').getTime() - 40 * 86_400_000) })).toBeNull();
  });
  it('celular E.164 com DDI', () => {
    expect(isValidE164('+5511987654321')).toBe(true);
    expect(isValidE164('+551133334444')).toBe(false); // fixo: o gateway não confere WhatsApp
    expect(isValidE164('+11987654321')).toBe(false); // DDD sem DDI
    expect(isValidE164('11987654321')).toBe(false);
  });
  it('filtro "sem site" / "só rede social"', () => {
    const noSite = { hasWebsite: false, websiteIsSocialOnly: false, rating: null, userRatingCount: null };
    const social = { hasWebsite: true, websiteIsSocialOnly: true, rating: 4.8, userRatingCount: 3 };
    expect(matchesWebsiteFilter(noSite, 'NO_WEBSITE')).toBe(true);
    expect(matchesWebsiteFilter(social, 'NO_WEBSITE')).toBe(false);
    expect(matchesWebsiteFilter(social, 'SOCIAL_ONLY')).toBe(true);
    expect(matchesWebsiteFilter(noSite, 'NO_SITE_OR_SOCIAL')).toBe(true);
    expect(gapsOf(social)).toEqual(['SOCIAL_ONLY', 'FEW_REVIEWS']);
  });
});

describe('rascunho: validação e modelo', () => {
  const catalog = parseCommercialCatalog([
    { service_id: 'site', name: 'Site institucional', aliases: ['site', 'sites'], price_text: null },
  ]).catalog;
  const good =
    'Olá, aqui é Victor. Vi que a Padaria Sol ainda não tem site. Faz sentido conversarmos? Se não quiser receber esse tipo de mensagem, é só avisar.';
  it('texto bom passa', () => {
    expect(validateOutreachDraft(good, catalog, 'Victor')).toMatchObject({ ok: true, notes: [] });
  });
  it('link, falta de saída, preço inventado e assinatura ausente marcam', () => {
    expect(validateOutreachDraft(`${good} Veja www.exemplo.com.br`, catalog).notes).toContain('LINK');
    expect(validateOutreachDraft('Oi, aqui é Victor. Vamos conversar?', catalog).notes).toContain('OPT_OUT_MISSING');
    expect(validateOutreachDraft(`${good} O site sai por R$ 500.`, catalog).notes).toContain('COMMERCIAL');
    expect(validateOutreachDraft(`${good} Entrego em 3 dias.`, catalog).notes).toContain('COMMERCIAL');
    expect(validateOutreachDraft(good, catalog, 'Mariana').notes).toEqual(['UNSIGNED']);
  });
  it('ensureOptOut acrescenta a frase de saída só quando falta', () => {
    expect(ensureOptOut('Oi!')).toMatch(/é só avisar/);
    expect(ensureOptOut(good)).toBe(good);
  });
  it('modelo: primeira pessoa, assinado, variado por lead, sem link e com saída', () => {
    const base = {
      companyName: 'Padaria Sol',
      niche: 'Padarias',
      city: 'Campinas',
      gaps: ['NO_WEBSITE' as const],
      senderName: 'Victor',
      senderCompany: 'Kaue Digital',
    };
    const texts = Array.from({ length: 6 }, (_, i) => templateDraft({ ...base, leadId: `lead-${i}`, index: i }));
    expect(new Set(texts).size).toBeGreaterThan(3);
    for (const t of texts) {
      expect(t).toContain('Victor');
      expect(validateOutreachDraft(t, catalog, 'Victor')).toMatchObject({ ok: true });
    }
    const social = templateDraft({ ...base, gaps: ['SOCIAL_ONLY'], leadId: 'x', index: 0 });
    expect(social).toMatch(/Instagram|rede social/);
  });
});

describe('pergunta "é robô?" (guarda de honestidade)', () => {
  it.each([
    'É robô?',
    'vc é um bot?',
    'isso é automático?',
    'Estou falando com uma IA?',
    'é uma pessoa de verdade?',
    'tem alguém aí de verdade',
  ])('detecta: %s', (t) => expect(asksIfAutomated(t)).toBe(true));
  it.each(['Quanto custa o site?', 'Não tenho interesse', 'Robótica é nosso ramo', 'O pagamento é por boleto?'])(
    'não confunde: %s',
    (t) => expect(asksIfAutomated(t)).toBe(false),
  );
});

describe('correções da revisão', () => {
  it('fuso IANA: válido passa, inválido é recusado (Intl lançaria no tick)', () => {
    expect(isValidTimeZone('America/Sao_Paulo')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Marte/Olimpo')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
  });
  it('janelas: ordena e recusa sobreposição (encostadas valem)', () => {
    expect(
      sortedWindows([
        { start: 840, end: 1080 },
        { start: 540, end: 720 },
      ]),
    ).toEqual([
      { start: 540, end: 720 },
      { start: 840, end: 1080 },
    ]);
    expect(
      sortedWindows([
        { start: 540, end: 720 },
        { start: 720, end: 800 },
      ]),
    ).not.toBeNull();
    expect(
      sortedWindows([
        { start: 540, end: 720 },
        { start: 700, end: 800 },
      ]),
    ).toBeNull();
  });
  it('nicho por palavra inteira: "bar" não casa "barbearia"', () => {
    expect(nicheMatches('Barbearias', [], 'Bar')).toBe(false);
    expect(nicheMatches('Bar e restaurante', [], 'bar')).toBe(true);
    expect(nicheMatches('Padarias', [], 'padarias')).toBe(true);
    expect(nicheMatches('Clínicas odontológicas', [], 'clinicas odontologicas')).toBe(true);
    expect(nicheMatches(null, ['Barbearia'], 'Bar')).toBe(false);
    expect(nicheMatches(null, ['Barbearia'], 'barbearia')).toBe(true);
  });
  it('bloqueio da política vira pulo não contado; recusa do gateway continua contando', () => {
    expect(policySkipCode('CONVERSATION_STATE_BLOCKS_SEND')).toBe('SKIPPED_HUMAN_CONVERSATION');
    expect(policySkipCode('CONTACT_SUPPRESSED')).toBe('SKIPPED_SUPPRESSED');
    expect(policySkipCode('SEND_BLOCKED')).toBeNull();
    expect(policySkipCode('GATEWAY_SEND_FAILED')).toBeNull();
  });
});
