import { createHash } from 'node:crypto';

import type { CampaignStatus, ConversationState, LeadStatus } from '@fareja/database';

import type { Db, Tx } from '../../infra/infra.module';

/**
 * Regras puras do follow-up de campanha (decisão do Victor, 2026-11-21): resgatar quem não respondeu à 1ª
 * mensagem depois de N dias ÚTEIS no fuso da organização. Um follow-up por lead, nunca 3 mensagens sem resposta.
 */

export const FOLLOWUP_STATUSES = ['DRAFTED', 'APPROVED', 'SENT', 'FAILED', 'CANCELLED', 'DISCARDED'] as const;
export type FollowupStatus = (typeof FOLLOWUP_STATUSES)[number];
/** Envio antigo demais não gera follow-up (ex.: recurso ligado depois de semanas). */
export const MAX_FOLLOWUP_AGE_DAYS = 14;

/**
 * Dias úteis (seg–sex) depois de `fromKey` até `toKey` inclusive; datas YYYY-MM-DD locais.
 * shortcut: feriados não contam como folga; usar um calendário de feriados da organização quando houver.
 */
export function businessDaysBetween(fromKey: string, toKey: string): number {
  const d = new Date(`${fromKey}T12:00:00Z`);
  const end = new Date(`${toKey}T12:00:00Z`);
  let n = 0;
  while (d < end) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}

/** Vence quando já passaram N dias úteis desde o dia do envio (N = 0 desliga). */
export const isFollowupDue = (sentKey: string, todayKey: string, afterBusinessDays: number) =>
  afterBusinessDays > 0 && businessDaysBetween(sentKey, todayKey) >= afterBusinessDays;

export type FollowupCancel =
  'OPTED_OUT' | 'REPLIED' | 'HUMAN' | 'STATUS_CHANGED' | 'ALREADY_FOLLOWED_UP' | 'CAMPAIGN_ENDED';

export interface FollowupFacts {
  leadStatus: LeadStatus;
  /** Supressão ativa da empresa/lead. */
  suppressed: boolean;
  /** Alguma mensagem do contato depois da 1ª mensagem. */
  replied: boolean;
  /** Conversa mais recente do lead (null = nenhuma). */
  conversationState: ConversationState | null;
  /** Mensagens de saída (não falhas) depois da 1ª: alguém já retomou o contato. */
  outboundAfterFirst: number;
  campaignStatus: CampaignStatus;
}

/** Motivo para cancelar (null = segue). Ordem: opt-out vence tudo; depois resposta; depois humano. */
export function followupCancelReason(f: FollowupFacts): FollowupCancel | null {
  if (f.leadStatus === 'OPTED_OUT' || f.suppressed) return 'OPTED_OUT';
  if (f.replied) return 'REPLIED';
  if (f.conversationState !== null && f.conversationState !== 'AI_ACTIVE') return 'HUMAN';
  if (f.leadStatus !== 'CONTACTED') return 'STATUS_CHANGED';
  if (f.outboundAfterFirst > 0) return 'ALREADY_FOLLOWED_UP';
  if (f.campaignStatus === 'CANCELLED') return 'CAMPAIGN_ENDED';
  return null;
}

export interface FollowupTemplateInput {
  leadId: string;
  companyName: string | null;
  senderName: string;
  senderCompany: string | null;
}

const pick = <T>(list: readonly T[], seed: number, salt: number) => list[(seed + salt) % list.length]!;

/**
 * Follow-up por modelo (sem IA): curto, retoma a 1ª mensagem sem repeti-la, assinado e com opção de sair.
 * Variação por lead; sempre vai para revisão humana.
 */
export function followupTemplate(t: FollowupTemplateInput): string {
  const seed = parseInt(createHash('sha256').update(`${t.leadId}:followup`).digest('hex').slice(0, 8), 16);
  const rep = t.senderCompany ? `, da ${t.senderCompany}` : '';
  const about = t.companyName ? ` sobre a ${t.companyName}` : '';
  const openings = [
    `Oi, tudo bem? Aqui é ${t.senderName}${rep} de novo.`,
    `Olá! ${t.senderName}${rep} por aqui outra vez, tudo certo?`,
    `Oi, tudo certo? É ${t.senderName}${rep} novamente.`,
  ];
  const middles = [
    `Passando só para saber se você chegou a ver minha mensagem${about}.`,
    `Sei que a rotina é corrida, então só retomo rapidinho a mensagem que te mandei${about}.`,
    `Só confirmando se a minha última mensagem${about} chegou até você.`,
  ];
  const questions = [
    'Faz sentido falarmos sobre isso?',
    'Posso te explicar rapidinho como funcionaria?',
    'Tem interesse em ver como ficaria?',
  ];
  const optOuts = [
    'Se não for o momento, é só avisar que eu não mando mais.',
    'Se não tiver interesse, é só me avisar que eu não envio mais.',
  ];
  return `${pick(openings, seed, 0)} ${pick(middles, seed, 1)} ${pick(questions, seed, 2)}\n\n${pick(optOuts, seed, 3)}`;
}

/** Envios de follow-up que contam no teto do dia e no intervalo da campanha (mesmo número). */
export async function followupSends(db: Db | Tx, organizationId: string, campaignId: string, dayStart: Date) {
  const [today, last] = await Promise.all([
    db.campaignFollowup.findMany({
      where: { campaignId, status: 'SENT', sentAt: { gte: dayStart } },
      select: { sentAt: true },
    }),
    db.campaignFollowup.findFirst({
      where: { organizationId, sentAt: { not: null } },
      orderBy: { sentAt: 'desc' },
      select: { sentAt: true },
    }),
  ]);
  return { todayAt: today.map((r) => r.sentAt!), lastOrgAt: last?.sentAt ?? null };
}

export const latest = (a: Date | null, b: Date | null) => (!a ? b : !b ? a : a > b ? a : b);
