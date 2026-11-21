/**
 * Regras puras dos alertas no WhatsApp pessoal do dono (2026-11-21). O número pessoal é destino INTERNO:
 * nunca lead, nunca campanha, fora da política comercial; a mensagem leva só empresa, motivo e link.
 */

export const ALERT_EVENTS = ['PURCHASE_INTENT', 'HUMAN_REQUESTED', 'PROPOSAL_ACCEPTED', 'CAMPAIGN_REPLY'] as const;
export type AlertEvent = (typeof ALERT_EVENTS)[number];
export type AlertKind = AlertEvent | 'TEST';

export const ALERT_REASON: Record<AlertKind, string> = {
  PURCHASE_INTENT: 'quer fechar, mostrou intenção de compra ou pediu preço',
  HUMAN_REQUESTED: 'pediu para falar com uma pessoa',
  PROPOSAL_ACCEPTED: 'aceitou a proposta',
  CAMPAIGN_REPLY: 'respondeu a mensagem da campanha',
  TEST: 'alerta de teste: se chegou aqui, os alertas estão funcionando',
};

/** Celular BR em E.164 (+55 DDD 9 XXXX-XXXX): o alerta vai para um WhatsApp pessoal. */
export const isAlertPhone = (p: string) => /^\+55[1-9]{2}9\d{8}$/.test(p);

/** Mesmo intervalo para a mesma conversa e o mesmo evento; teste pode repetir a cada minuto. */
export const SAME_KEY_WINDOW_MS: Record<AlertKind, number> = {
  PURCHASE_INTENT: 30 * 60_000,
  HUMAN_REQUESTED: 30 * 60_000,
  PROPOSAL_ACCEPTED: 30 * 60_000,
  CAMPAIGN_REPLY: 30 * 60_000,
  TEST: 60_000,
};
/** Teto de alertas no WhatsApp por organização e dia local (o resto fica só no sino). */
export const ALERTS_PER_DAY = 30;

/** Nome curto numa linha: o alerta nunca carrega conteúdo da conversa nem quebra de linha. */
export const oneLine = (s: string, max = 80) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

export function alertText(kind: AlertKind, company: string | null, link: string) {
  return kind === 'TEST'
    ? `🔔 Fareja: ${ALERT_REASON.TEST}. Abrir: ${link}`
    : `🔔 Fareja: ${oneLine(company || 'Um lead')} ${ALERT_REASON[kind]}. Abrir: ${link}`;
}

export type AlertGate =
  | { action: 'SEND' }
  | { action: 'SKIP'; reason: 'DISABLED' | 'NO_PHONE' }
  | { action: 'RATE_LIMITED'; reason: 'SAME_CONVERSATION' | 'DAILY_LIMIT' }
  | { action: 'BELL_ONLY'; reason: 'WHATSAPP_UNAVAILABLE' };

export interface AlertGateInput {
  kind: AlertKind;
  /** Eventos ligados nas configurações (o teste ignora). */
  enabledEvents: readonly string[];
  phone: string | null;
  now: Date;
  /** Último alerta (qualquer desfecho exceto RATE_LIMITED) da mesma conversa e evento. */
  lastSameKeyAt: Date | null;
  /** Alertas que saíram (ou podem ter saído) pelo WhatsApp hoje. */
  whatsappToday: number;
  whatsappConnected: boolean;
}

/** Ordem: desligado → sem número → mesma conversa → teto do dia → canal. */
export function gateAlert(i: AlertGateInput): AlertGate {
  if (i.kind !== 'TEST' && !i.enabledEvents.includes(i.kind)) return { action: 'SKIP', reason: 'DISABLED' };
  if (!i.phone) return { action: 'SKIP', reason: 'NO_PHONE' };
  if (i.lastSameKeyAt && i.now.getTime() - i.lastSameKeyAt.getTime() < SAME_KEY_WINDOW_MS[i.kind])
    return { action: 'RATE_LIMITED', reason: 'SAME_CONVERSATION' };
  if (i.whatsappToday >= ALERTS_PER_DAY) return { action: 'RATE_LIMITED', reason: 'DAILY_LIMIT' };
  if (!i.whatsappConnected) return { action: 'BELL_ONLY', reason: 'WHATSAPP_UNAVAILABLE' };
  return { action: 'SEND' };
}

/** Evento de domínio → tipo de alerta (null = não alerta). */
export function alertKindFor(eventType: string, payload: unknown): AlertEvent | null {
  const p = (payload ?? {}) as { reason?: unknown; to?: unknown };
  if (eventType === 'handoff.created') {
    if (p.reason === 'PURCHASE_INTENT') return 'PURCHASE_INTENT';
    if (p.reason === 'REQUESTED_BY_CONTACT') return 'HUMAN_REQUESTED';
    return null;
  }
  if (eventType === 'lead.status_changed') return p.to === 'REPLIED' ? 'CAMPAIGN_REPLY' : null;
  if (eventType === 'proposal.accepted') return 'PROPOSAL_ACCEPTED';
  return null;
}
