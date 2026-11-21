import { createHash } from 'node:crypto';

import type { LeadStatus } from '@fareja/database';

import { type CommercialCatalog, checkCommercialDraft } from '../conversations/commercial-guardrails';

/**
 * Regras puras da campanha diária (FR-CAMP-001/002/003). Relógio sempre injetado; "hoje" e janelas no fuso da
 * organização (Intl), nunca em UTC.
 */

export interface SendWindow {
  /** Minutos do dia no fuso da organização (540 = 09:00). */
  start: number;
  end: number;
}
export const DEFAULT_WINDOWS: SendWindow[] = [
  { start: 9 * 60, end: 12 * 60 },
  { start: 14 * 60, end: 18 * 60 },
];
export const DEFAULT_STATUSES: LeadStatus[] = ['NEW', 'RESEARCHED', 'QUALIFIED'];
export const WEBSITE_FILTERS = ['ANY', 'NO_WEBSITE', 'SOCIAL_ONLY', 'NO_SITE_OR_SOCIAL'] as const;
export type WebsiteFilter = (typeof WEBSITE_FILTERS)[number];

// --- relógio local ---

/** Data (YYYY-MM-DD) e minuto do dia no fuso `tz`. */
export function localClock(now: Date, tz: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const minute = Number(parts.hour) * 60 + Number(parts.minute);
  return {
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
    minute,
    second: Number(parts.second),
  };
}

/** Fuso IANA que o Intl aceita (ex.: America/Sao_Paulo). Fuso inválido faz o Intl lançar em localClock. */
export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Janelas em ordem de início; null se alguma se sobrepõe à seguinte. */
export function sortedWindows(windows: SendWindow[]): SendWindow[] | null {
  const ws = [...windows].sort((a, b) => a.start - b.start);
  return ws.every((w, i) => i === 0 || ws[i - 1]!.end <= w.start) ? ws : null;
}

/** Instante (UTC) da meia-noite local de hoje em `tz`. */
export function startOfLocalDay(now: Date, tz: string): Date {
  const c = localClock(now, tz);
  return new Date(now.getTime() - (c.minute * 60 + c.second) * 1000 - now.getMilliseconds());
}

/** Teto de cada janela: o do dia dividido por igual; sobra vai para as primeiras ("metade em cada"). */
export function windowCaps(windows: SendWindow[], dailyCap: number): number[] {
  const n = windows.length;
  if (n === 0) return [];
  return windows.map((_, i) => Math.floor(dailyCap / n) + (i < dailyCap % n ? 1 : 0));
}

export const windowIndexAt = (windows: SendWindow[], minute: number) =>
  windows.findIndex((w) => minute >= w.start && minute < w.end);

export const fmtMinute = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Próxima janela aberta (ou a atual): { today, start } com o horário de início. Sem janelas: null. */
export function nextWindow(windows: SendWindow[], minute: number): { today: boolean; start: number } | null {
  if (windows.length === 0) return null;
  const sorted = [...windows].sort((a, b) => a.start - b.start);
  const current = sorted.find((w) => minute < w.end);
  return current ? { today: true, start: Math.max(current.start, minute) } : { today: false, start: sorted[0]!.start };
}

export interface SendPlanInput {
  now: Date;
  tz: string;
  windows: SendWindow[];
  dailyCap: number;
  minIntervalSeconds: number;
  /** Horários dos envios de hoje desta campanha (para teto do dia e da janela). */
  sentTodayAt: Date[];
  /** Último envio de campanha da ORGANIZAÇÃO (um número: intervalo vale entre campanhas). */
  lastOrgSendAt: Date | null;
  /** Recusas, bloqueios, erros e opt-outs de hoje. */
  failuresToday: number;
  maxDailyFailures: number;
}
export type SendPlan =
  | { action: 'SEND' }
  | { action: 'WAIT'; reason: 'OUTSIDE_WINDOW' | 'DAILY_CAP' | 'WINDOW_CAP' | 'MIN_INTERVAL' }
  | { action: 'PAUSE'; reason: 'FAILURE_LIMIT' };

/** Decide se a campanha pode enviar AGORA. A ordem importa: limite de falhas pausa antes de tudo. */
export function planSend(i: SendPlanInput): SendPlan {
  if (i.failuresToday >= i.maxDailyFailures) return { action: 'PAUSE', reason: 'FAILURE_LIMIT' };
  if (i.sentTodayAt.length >= i.dailyCap) return { action: 'WAIT', reason: 'DAILY_CAP' };
  const minute = localClock(i.now, i.tz).minute;
  const idx = windowIndexAt(i.windows, minute);
  if (idx < 0) return { action: 'WAIT', reason: 'OUTSIDE_WINDOW' };
  const w = i.windows[idx]!;
  const inWindow = i.sentTodayAt.filter((d) => windowIndexAt([w], localClock(d, i.tz).minute) === 0).length;
  if (inWindow >= windowCaps(i.windows, i.dailyCap)[idx]!) return { action: 'WAIT', reason: 'WINDOW_CAP' };
  if (i.lastOrgSendAt && i.now.getTime() - i.lastOrgSendAt.getTime() < i.minIntervalSeconds * 1000) {
    return { action: 'WAIT', reason: 'MIN_INTERVAL' };
  }
  return { action: 'SEND' };
}

// --- elegibilidade (seleção e revalidação no envio) ---

export type ExclusionCode =
  | 'STATUS_NOT_ALLOWED'
  | 'SUPPRESSED'
  | 'DO_NOT_CONTACT'
  | 'CLIENT'
  | 'HUMAN_CONVERSATION'
  | 'RECENTLY_CONTACTED'
  | 'IN_OTHER_CAMPAIGN'
  | 'NO_VALID_PHONE'
  | 'NO_SCORE'
  | 'BELOW_MIN_SCORE'
  | 'WEBSITE_FILTER';

export interface EligibilityFacts {
  leadStatus: LeadStatus;
  allowedStatuses: readonly LeadStatus[];
  suppressed: boolean;
  doNotContact: boolean;
  /** Lead WON ou oportunidade WON. */
  client: boolean;
  /** Conversa aberta em HUMAN_PENDING/HUMAN_ACTIVE. */
  humanConversation: boolean;
  lastOutboundAt: Date | null;
  recontactDays: number;
  now: Date;
  inOtherLiveCampaign: boolean;
  phone: string | null;
  score: number | null;
  minScore: number;
  websiteOk: boolean;
}

/**
 * CELULAR brasileiro em E.164 (+55, DDD, 9 + 8 dígitos). Fixo, sem DDI ou de outro país = inválido: o gateway não
 * confere se o número tem WhatsApp antes de enviar, e mandar para fixo só gasta o teto e aumenta o risco do número.
 * shortcut: só Brasil (mercado do dono); aceitar outros países com libphonenumber se a prospecção sair do país.
 */
export const isValidE164 = (p: string | null | undefined) => Boolean(p && /^\+55[1-9]{2}9\d{8}$/.test(p));

/** Motivo de exclusão (o primeiro), ou null se o lead pode entrar/receber. Usado na seleção e no envio. */
export function exclusionReason(f: EligibilityFacts): ExclusionCode | null {
  if (f.suppressed || f.leadStatus === 'OPTED_OUT') return 'SUPPRESSED';
  if (f.doNotContact) return 'DO_NOT_CONTACT';
  if (f.client || f.leadStatus === 'WON') return 'CLIENT';
  if (!f.allowedStatuses.includes(f.leadStatus)) return 'STATUS_NOT_ALLOWED';
  if (f.humanConversation) return 'HUMAN_CONVERSATION';
  if (f.lastOutboundAt && f.now.getTime() - f.lastOutboundAt.getTime() < f.recontactDays * 86_400_000) {
    return 'RECENTLY_CONTACTED';
  }
  if (f.inOtherLiveCampaign) return 'IN_OTHER_CAMPAIGN';
  if (!isValidE164(f.phone)) return 'NO_VALID_PHONE';
  if (f.score === null) return 'NO_SCORE';
  if (f.score < f.minScore) return 'BELOW_MIN_SCORE';
  if (!f.websiteOk) return 'WEBSITE_FILTER';
  return null;
}

const words = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * Nicho casa com o segmento da busca por palavra inteira (sem acento/caixa): "Bar" casa "Bar e restaurante", nunca
 * "Barbearias". Etiqueta do CRM: igualdade.
 */
export function nicheMatches(segment: string | null, tags: string[], niche: string): boolean {
  const n = words(niche);
  if (!n) return false;
  return (segment !== null && ` ${words(segment)} `.includes(` ${n} `)) || tags.some((t) => words(t) === n);
}

/**
 * Bloqueio da política de contato (contact-policy.ts) no envio da campanha → pulo NÃO contado para a pausa
 * automática (`SKIPPED_*`), como as exclusões revalidadas antes do envio. Outro erro (gateway, recusa) → null: conta.
 */
const POLICY_SKIP: Record<string, string> = {
  CONVERSATION_STATE_BLOCKS_SEND: 'HUMAN_CONVERSATION',
  CONTACT_SUPPRESSED: 'SUPPRESSED',
  LEAD_OPTED_OUT: 'SUPPRESSED',
  LEAD_NOT_CONTACTABLE: 'STATUS_NOT_ALLOWED',
  CONTACT_PERMISSION_MISSING: 'CONTACT_PERMISSION_MISSING',
};
export const policySkipCode = (errorCode: string): string | null =>
  POLICY_SKIP[errorCode] ? `SKIPPED_${POLICY_SKIP[errorCode]}` : null;

export interface CompanySignals {
  hasWebsite: boolean | null;
  websiteIsSocialOnly: boolean | null;
  rating: number | null;
  userRatingCount: number | null;
}

export function matchesWebsiteFilter(c: CompanySignals, filter: WebsiteFilter): boolean {
  const noSite = c.hasWebsite === false;
  const social = c.websiteIsSocialOnly === true;
  switch (filter) {
    case 'NO_WEBSITE':
      return noSite;
    case 'SOCIAL_ONLY':
      return social;
    case 'NO_SITE_OR_SOCIAL':
      return noSite || social;
    default:
      return true;
  }
}

export type Gap = 'NO_WEBSITE' | 'SOCIAL_ONLY' | 'LOW_RATING' | 'FEW_REVIEWS';

/** O que falta na presença digital, para o gancho da mensagem. */
export function gapsOf(c: CompanySignals): Gap[] {
  const g: Gap[] = [];
  if (c.websiteIsSocialOnly) g.push('SOCIAL_ONLY');
  else if (c.hasWebsite === false) g.push('NO_WEBSITE');
  if (c.rating !== null && c.rating < 4) g.push('LOW_RATING');
  if (c.userRatingCount !== null && c.userRatingCount < 10) g.push('FEW_REVIEWS');
  return g;
}

// --- rascunho: validação e modelo ---

const LINK = /(https?:\/\/|www\.|wa\.me\/|\b[a-z0-9-]+\.(com|net|org|site|app|io)(\.br)?\b|\b[a-z0-9-]+\.br\b)/i;
const OPT_OUT_SENTENCE =
  /(n[ãa]o (quiser|tiver interesse|tenha interesse|queira)|pref[ei]r\w* n[ãa]o receber|parar de receber|n[ãa]o (envio|mando) mais)/i;
export const DEFAULT_OPT_OUT = 'Se não quiser receber esse tipo de mensagem, é só avisar.';
export const MAX_DRAFT_CHARS = 700;

export type DraftNote = 'LINK' | 'OPT_OUT_MISSING' | 'TOO_LONG' | 'COMMERCIAL' | 'UNSIGNED';

/**
 * Regras da primeira mensagem: sem link, com opção de sair, curta, sem preço/prazo/desconto fora do catálogo
 * (validador comercial), assinada pelo nome do remetente. Vale para rascunho da IA, modelo e edição humana.
 */
export function validateOutreachDraft(
  text: string,
  catalog: CommercialCatalog,
  senderName?: string | null,
  /** Nomes próprios conhecidos (empresa do lead e do remetente): "Padaria 24 Horas" não é preço nem prazo. */
  knownNames: (string | null | undefined)[] = [],
) {
  const notes: DraftNote[] = [];
  if (LINK.test(text)) notes.push('LINK');
  if (!OPT_OUT_SENTENCE.test(text)) notes.push('OPT_OUT_MISSING');
  if (text.length > MAX_DRAFT_CHARS) notes.push('TOO_LONG');
  const names = knownNames.filter((n): n is string => Boolean(n && n.trim().length >= 3));
  const scrubbed = names.reduce((t, n) => t.split(n).join('Empresa'), text);
  const commercial = checkCommercialDraft(scrubbed, catalog);
  if (commercial.action === 'REQUIRE_HUMAN') notes.push('COMMERCIAL');
  if (senderName && !text.toLowerCase().includes(senderName.toLowerCase())) notes.push('UNSIGNED');
  return { ok: notes.length === 0, notes, commercial: commercial.violations.map((v) => `${v.code}: ${v.detail}`) };
}

/** Bloqueiam a aprovação: o humano precisa corrigir o texto (UNSIGNED só avisa). */
export const BLOCKING_NOTES: ReadonlySet<DraftNote> = new Set(['LINK', 'OPT_OUT_MISSING', 'TOO_LONG', 'COMMERCIAL']);

/** Garante a frase de saída no fim do texto (a IA às vezes esquece). */
export const ensureOptOut = (text: string) =>
  OPT_OUT_SENTENCE.test(text) ? text.trim() : `${text.trim()}\n\n${DEFAULT_OPT_OUT}`;

export interface TemplateInput {
  leadId: string;
  companyName: string;
  niche: string | null;
  city: string | null;
  gaps: Gap[];
  senderName: string;
  senderCompany: string | null;
  /** Posição no lote: vizinhos não repetem a mesma combinação. */
  index: number;
}

const pick = <T>(list: readonly T[], seed: number, salt: number) => list[(seed + salt) % list.length]!;

/**
 * Rascunho por modelo (IA fora): primeira pessoa, assinado pelo remetente, variação real por lead (abertura,
 * gancho pelo que falta, pergunta final, frase de saída). Sempre marcado para revisão.
 */
export function templateDraft(t: TemplateInput): string {
  const seed = parseInt(createHash('sha256').update(t.leadId).digest('hex').slice(0, 8), 16) + t.index * 7;
  const rep = t.senderCompany ? `, representante da ${t.senderCompany}` : '';
  const where = t.city ? ` em ${t.city}` : '';
  const what = t.niche ? t.niche.toLowerCase() : 'empresas';
  const openings = [
    // Abertura definida pelo dono (2026-11-20): cumprimento + "Prazer, meu nome é …, representante da …".
    `Oi, tudo bem? Prazer, meu nome é ${t.senderName}${rep}.`,
    `Oi, tudo bem? Meu nome é ${t.senderName}${rep}, prazer.`,
    `Olá, tudo bem? Prazer, sou ${t.senderName}${rep}.`,
    `Oi, tudo certo? Prazer, meu nome é ${t.senderName}${rep}.`,
  ];
  const hooks: Record<'NO_WEBSITE' | 'SOCIAL_ONLY' | 'OTHER', string[]> = {
    NO_WEBSITE: [
      `Estava fazendo pesquisas no Google sobre ${what}${where} e vi que a ${t.companyName} ainda não tem site.`,
      `Encontrei a ${t.companyName} no Google procurando ${what}${where} e reparei que vocês ainda não têm um site próprio.`,
      `Vi o perfil de vocês no Google e notei que a ${t.companyName} ainda não tem site.`,
    ],
    SOCIAL_ONLY: [
      `Vi que no Google a ${t.companyName} aparece só com o Instagram no lugar do site.`,
      `Pesquisando ${what}${where}, reparei que quem procura a ${t.companyName} no Google cai direto no Instagram.`,
      `Encontrei vocês no Google e vi que o link de site da ${t.companyName} leva para a rede social.`,
    ],
    OTHER: [
      `Estava pesquisando ${what}${where} no Google e encontrei a ${t.companyName}.`,
      `Vi a ${t.companyName} no Google enquanto pesquisava ${what}${where}.`,
    ],
  };
  const middles = [
    'Trabalhamos com criação de sites e sistemas para negócios locais, com as informações e o contato de vocês num lugar só.',
    'Criamos sites e sistemas para negócios da região, pensados para o cliente achar vocês e chamar no WhatsApp.',
    'Somos uma empresa de criação de sites e sistemas e queria entender se isso faz sentido para vocês.',
  ];
  const questions = [
    'Vocês já pensaram em ter um site?',
    'Faz sentido conversarmos rapidinho sobre isso?',
    'Posso te contar em duas linhas como funcionaria?',
    'Isso é algo que vocês têm interesse em ver?',
  ];
  const optOuts = [
    'Se não quiser receber esse tipo de mensagem, é só avisar.',
    'Se não tiver interesse, é só me avisar que eu não envio mais.',
    'Caso prefira não receber mensagens assim, é só responder avisando.',
  ];
  const kind = t.gaps.includes('SOCIAL_ONLY') ? 'SOCIAL_ONLY' : t.gaps.includes('NO_WEBSITE') ? 'NO_WEBSITE' : 'OTHER';
  return [
    `${pick(openings, seed, 0)} ${pick(hooks[kind], seed, 1)}`,
    `${pick(middles, seed, 2)} ${pick(questions, seed, 3)}`,
    pick(optOuts, seed, 5),
  ].join('\n\n');
}

// --- honestidade em Conversas ---

/**
 * Contato perguntando se fala com robô/automação. A sugestão nunca afirma ser pessoa nem nega automação:
 * vai para revisão humana (motor de decisão), nunca resposta automática.
 */
export function asksIfAutomated(text: string): boolean {
  const t = text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  return (
    /\b(e|eh|vc e|voce e|isso e|ta falando com|to falando com|estou falando com|falo com)\s+(um\s+|uma\s+)?(robo|bot|chatbot|ia|inteligencia artificial|maquina|automatic[oa]|automacao|gravacao)\b/.test(
      t,
    ) ||
    /\b(robo|bot|chatbot|automatic[oa]|mensagem automatica)\s*\?/.test(t) ||
    /\b(e|eh)\s+(uma\s+)?pessoa\s+(de verdade|real)\b/.test(t) ||
    /\btem (alguem|alguma pessoa|gente)\s+(ai|real|de verdade)\b/.test(t)
  );
}
