import { describe, expect, it } from 'vitest';

import {
  ALERT_EVENTS,
  ALERTS_PER_DAY,
  type AlertGateInput,
  alertKindFor,
  alertText,
  gateAlert,
  isAlertPhone,
} from './alert-rules';

const now = new Date('2026-11-21T14:00:00-03:00');
const base: AlertGateInput = {
  kind: 'PURCHASE_INTENT',
  enabledEvents: [...ALERT_EVENTS],
  phone: '+5511987654321',
  now,
  lastSameKeyAt: null,
  whatsappToday: 0,
  whatsappConnected: true,
};
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);

describe('alertas ao dono: portão (gateAlert)', () => {
  it('envia quando ligado, com número, sem alerta recente e WhatsApp conectado', () => {
    expect(gateAlert(base)).toEqual({ action: 'SEND' });
  });
  it('evento desligado ou sem número: nada sai', () => {
    expect(gateAlert({ ...base, enabledEvents: ['HUMAN_REQUESTED'] })).toEqual({ action: 'SKIP', reason: 'DISABLED' });
    expect(gateAlert({ ...base, phone: null })).toEqual({ action: 'SKIP', reason: 'NO_PHONE' });
  });
  it('no máximo 1 alerta a cada 30 min por conversa e evento', () => {
    expect(gateAlert({ ...base, lastSameKeyAt: minutesAgo(29) })).toEqual({
      action: 'RATE_LIMITED',
      reason: 'SAME_CONVERSATION',
    });
    expect(gateAlert({ ...base, lastSameKeyAt: minutesAgo(31) })).toEqual({ action: 'SEND' });
  });
  it('teto por dia', () => {
    expect(gateAlert({ ...base, whatsappToday: ALERTS_PER_DAY })).toEqual({
      action: 'RATE_LIMITED',
      reason: 'DAILY_LIMIT',
    });
    expect(gateAlert({ ...base, whatsappToday: ALERTS_PER_DAY - 1 })).toEqual({ action: 'SEND' });
  });
  it('WhatsApp desconectado cai no sino', () => {
    expect(gateAlert({ ...base, whatsappConnected: false })).toEqual({
      action: 'BELL_ONLY',
      reason: 'WHATSAPP_UNAVAILABLE',
    });
  });
  it('teste ignora os eventos ligados e repete a cada minuto', () => {
    const t = { ...base, kind: 'TEST' as const, enabledEvents: [] };
    expect(gateAlert(t)).toEqual({ action: 'SEND' });
    expect(gateAlert({ ...t, lastSameKeyAt: minutesAgo(0.5) }).action).toBe('RATE_LIMITED');
    expect(gateAlert({ ...t, lastSameKeyAt: minutesAgo(2) }).action).toBe('SEND');
  });
});

describe('alertas ao dono: texto, número e eventos', () => {
  it('mensagem curta: só empresa, motivo e link, numa linha', () => {
    const text = alertText('HUMAN_REQUESTED', 'Padaria\nSol  Nascente', 'https://app/conversas?c=1');
    expect(text).toBe(
      '🔔 Fareja: Padaria Sol Nascente pediu para falar com uma pessoa. Abrir: https://app/conversas?c=1',
    );
    expect(alertText('CAMPAIGN_REPLY', null, 'x')).toContain('Um lead respondeu');
    expect(alertText('PURCHASE_INTENT', 'A'.repeat(200), 'x').length).toBeLessThan(200);
  });
  it('só celular BR em E.164', () => {
    expect(isAlertPhone('+5511987654321')).toBe(true);
    expect(isAlertPhone('+551187654321')).toBe(false); // fixo
    expect(isAlertPhone('11987654321')).toBe(false);
    expect(isAlertPhone('+15551234567')).toBe(false);
  });
  it('eventos de domínio → tipo de alerta', () => {
    expect(alertKindFor('handoff.created', { reason: 'PURCHASE_INTENT' })).toBe('PURCHASE_INTENT');
    expect(alertKindFor('handoff.created', { reason: 'REQUESTED_BY_CONTACT' })).toBe('HUMAN_REQUESTED');
    expect(alertKindFor('handoff.created', { reason: 'LOW_CONFIDENCE' })).toBeNull();
    expect(alertKindFor('lead.status_changed', { from: 'CONTACTED', to: 'REPLIED' })).toBe('CAMPAIGN_REPLY');
    expect(alertKindFor('lead.status_changed', { to: 'QUALIFIED' })).toBeNull();
    expect(alertKindFor('proposal.accepted', {})).toBe('PROPOSAL_ACCEPTED');
    expect(alertKindFor('lead.created', {})).toBeNull();
  });
});
