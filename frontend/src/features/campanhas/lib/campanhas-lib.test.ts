import { describe, expect, it } from 'vitest';
import {
  campaignScope,
  failureLabel,
  fmtWindows,
  isBlocked,
  isRestorable,
  parseLeadIds,
  parseNiches,
  parseWindows,
  pauseLabel,
  waLink,
} from './campanhas-lib';

describe('campanhas-lib', () => {
  it('janelas: texto ↔ minutos', () => {
    expect(parseWindows('09:00-12:00, 14:00-18:00')).toEqual([
      { start: 540, end: 720 },
      { start: 840, end: 1080 },
    ]);
    expect(parseWindows('9:00 – 11:30')).toEqual([{ start: 540, end: 690 }]);
    expect(parseWindows('12:00-09:00')).toBeNull();
    expect(parseWindows('14:00-18:00, 09:00-12:00')).toEqual([
      { start: 540, end: 720 },
      { start: 840, end: 1080 },
    ]);
    expect(parseWindows('09:00-12:00, 11:00-13:00')).toBeNull(); // sobrepostas: o backend recusa
    expect(parseWindows('manhã')).toBeNull();
    expect(
      fmtWindows([
        { start: 540, end: 720 },
        { start: 840, end: 1080 },
      ]),
    ).toBe('09:00–12:00 e 14:00–18:00');
  });
  it('nichos sem repetição, no máximo 8', () => {
    expect(parseNiches('Padarias, Barbearias\nPadarias, x')).toEqual(['Padarias', 'Barbearias']);
  });
  it('rótulos e bloqueio', () => {
    expect(isBlocked({ review_notes: ['UNSIGNED'] })).toBe(false);
    expect(isBlocked({ review_notes: ['LINK'] })).toBe(true);
    expect(pauseLabel('WHATSAPP_DISCONNECTED')).toBe('WhatsApp desconectado');
    expect(failureLabel('SKIPPED_SUPPRESSED')).toBe('Pulado: opt-out ou supressão');
  });
  it('link do WhatsApp com o texto', () => {
    expect(waLink('+55 11 98765-4321', 'Olá, sou Victor!')).toBe(
      'https://wa.me/5511987654321?text=Ol%C3%A1%2C%20sou%20Victor!',
    );
  });
});

describe('lista explícita de leads', () => {
  const A = '11111111-1111-4111-8111-111111111111';
  it('?leads= aceita só uuids, sem repetição, até 100', () => {
    expect(parseLeadIds(`${A}, ${A},x,`)).toEqual([A]);
    expect(parseLeadIds(null)).toEqual([]);
    const many = Array.from(
      { length: 120 },
      (_, i) => `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`,
    );
    expect(parseLeadIds(many.join(','))).toHaveLength(100);
  });
  it('escopo: nichos ou quantidade de leads escolhidos', () => {
    const f = { statuses: [], website: 'ANY', min_score: 0 } as const;
    expect(campaignScope({ ...f, statuses: [], niches: ['Padarias', 'Barbearias'] })).toBe(
      'Padarias, Barbearias',
    );
    expect(campaignScope({ ...f, statuses: [], lead_ids: [A] })).toBe('1 lead escolhido');
  });
  it('falha conferida como não enviada nunca volta para a fila', () => {
    expect(isRestorable({ status: 'FAILED', failure_code: 'SEND_NOT_SENT' })).toBe(false);
    expect(isRestorable({ status: 'FAILED', failure_code: 'SKIPPED_HUMAN_CONVERSATION' })).toBe(
      true,
    );
    expect(failureLabel('SEND_NOT_SENT')).toMatch(/não enviado/);
  });
});
