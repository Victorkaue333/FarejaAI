import { describe, expect, it } from 'vitest';
import {
  failureLabel,
  fmtWindows,
  isBlocked,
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
