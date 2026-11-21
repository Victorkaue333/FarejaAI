import { describe, expect, it } from 'vitest';

import { parseCommercialCatalog } from '../conversations/commercial-guardrails';
import { BLOCKING_NOTES, templateDraft, validateOutreachDraft } from '../campaigns/campaign-rules';
import {
  businessDaysBetween,
  type FollowupFacts,
  followupCancelReason,
  followupTemplate,
  isFollowupDue,
  latest,
} from './followup-rules';

// 2026-11-20 é sexta-feira; 21 sábado; 22 domingo; 23 segunda.
describe('dias úteis', () => {
  it('fim de semana não conta', () => {
    expect(businessDaysBetween('2026-11-20', '2026-11-22')).toBe(0);
    expect(businessDaysBetween('2026-11-20', '2026-11-23')).toBe(1);
    expect(businessDaysBetween('2026-11-20', '2026-11-24')).toBe(2);
    expect(businessDaysBetween('2026-11-16', '2026-11-18')).toBe(2); // seg → qua
    expect(businessDaysBetween('2026-11-18', '2026-11-18')).toBe(0);
  });
  it('vence depois de N dias úteis; 0 desliga', () => {
    // Enviado na sexta, padrão 2: vence na terça, não na segunda.
    expect(isFollowupDue('2026-11-20', '2026-11-23', 2)).toBe(false);
    expect(isFollowupDue('2026-11-20', '2026-11-24', 2)).toBe(true);
    // Enviado no sábado: segunda = 1, terça = 2.
    expect(isFollowupDue('2026-11-21', '2026-11-24', 2)).toBe(true);
    expect(isFollowupDue('2026-11-16', '2026-11-30', 0)).toBe(false);
  });
  it('mais recente de duas datas', () => {
    const a = new Date('2026-11-20T10:00:00Z');
    const b = new Date('2026-11-20T11:00:00Z');
    expect(latest(a, b)).toBe(b);
    expect(latest(null, a)).toBe(a);
    expect(latest(a, null)).toBe(a);
    expect(latest(null, null)).toBeNull();
  });
});

describe('cancelamento do follow-up', () => {
  const ok: FollowupFacts = {
    leadStatus: 'CONTACTED',
    suppressed: false,
    replied: false,
    conversationState: 'AI_ACTIVE',
    outboundAfterFirst: 0,
    campaignStatus: 'RUNNING',
  };
  it('segue quando ninguém respondeu e nada mudou', () => {
    expect(followupCancelReason(ok)).toBeNull();
    expect(followupCancelReason({ ...ok, conversationState: null })).toBeNull();
  });
  it('lead respondeu, pediu para sair, foi para humano ou mudou de estado', () => {
    expect(followupCancelReason({ ...ok, replied: true, leadStatus: 'REPLIED' })).toBe('REPLIED');
    expect(followupCancelReason({ ...ok, leadStatus: 'OPTED_OUT', replied: true })).toBe('OPTED_OUT');
    expect(followupCancelReason({ ...ok, suppressed: true })).toBe('OPTED_OUT');
    expect(followupCancelReason({ ...ok, conversationState: 'HUMAN_PENDING' })).toBe('HUMAN');
    expect(followupCancelReason({ ...ok, conversationState: 'HUMAN_ACTIVE' })).toBe('HUMAN');
    expect(followupCancelReason({ ...ok, conversationState: 'CLOSED' })).toBe('HUMAN');
    expect(followupCancelReason({ ...ok, leadStatus: 'QUALIFIED' })).toBe('STATUS_CHANGED');
  });
  it('nunca 3 mensagens sem resposta: outra saída depois da 1ª cancela', () => {
    expect(followupCancelReason({ ...ok, outboundAfterFirst: 1 })).toBe('ALREADY_FOLLOWED_UP');
  });
  it('campanha cancelada', () => {
    expect(followupCancelReason({ ...ok, campaignStatus: 'CANCELLED' })).toBe('CAMPAIGN_ENDED');
  });
});

describe('modelo do follow-up', () => {
  const catalog = parseCommercialCatalog([]).catalog;
  const t = {
    leadId: '7c1f8d2e-0000-4000-8000-000000000001',
    companyName: 'Padaria Sol',
    senderName: 'Victor',
    senderCompany: 'VK Software',
  };
  it('curto, assinado, com opção de sair e sem bloqueio', () => {
    const text = followupTemplate(t);
    const v = validateOutreachDraft(text, catalog, 'Victor', ['Padaria Sol', 'VK Software']);
    expect(v.notes.filter((n) => BLOCKING_NOTES.has(n))).toEqual([]);
    expect(v.notes).not.toContain('UNSIGNED');
    expect(text.length).toBeLessThan(400);
  });
  it('diferente da 1ª mensagem e variado entre leads', () => {
    const first = templateDraft({ ...t, niche: 'Padaria', city: 'Campinas', gaps: ['NO_WEBSITE'], index: 0 });
    expect(followupTemplate(t)).not.toBe(first);
    const texts = new Set(
      Array.from({ length: 8 }, (_, i) =>
        followupTemplate({ ...t, leadId: `7c1f8d2e-0000-4000-8000-00000000000${i}` }),
      ),
    );
    expect(texts.size).toBeGreaterThan(1);
  });
  it('sem nome da empresa (conteúdo da Google vencido) continua legível', () => {
    expect(followupTemplate({ ...t, companyName: null })).not.toContain('null');
  });
});
