import { describe, expect, it } from 'vitest';

import { describeAuditEvent, FEED_ACTIONS, feedWhere } from './activity-feed';

describe('atividades recentes do audit_log (FR-ANALYTICS-001)', () => {
  it('traduz ações em frases com contagens e o nome de quem agiu', () => {
    expect(describeAuditEvent('leads.import.completed', { created: 12, duplicates: 1 }, 'Ana')).toEqual({
      kind: 'LEADS_FOUND',
      title: 'Planilha importada: 12 leads novos',
      detail: 'Ana · 1 repetido',
    });
    expect(describeAuditEvent('conversation.opened', { channel: 'WHATSAPP', lead_id: 'x' }, 'Ana')).toMatchObject({
      title: 'Conversa iniciada',
      detail: 'Ana · WhatsApp',
    });
    expect(describeAuditEvent('opportunity.stage_changed', { from: 'PROPOSAL', to: 'WON' }, null)).toMatchObject({
      title: 'Oportunidade movida para Ganho',
      detail: 'Automático',
    });
  });

  it('transição de lead só conta para destinos relevantes e respeita quem fez', () => {
    expect(describeAuditEvent('lead.transitioned', { to: 'INTERESTED', actor: 'USER' }, 'Bia')).toEqual({
      kind: 'HOT',
      title: 'Lead demonstrou interesse',
      detail: 'Bia',
    });
    expect(describeAuditEvent('lead.transitioned', { to: 'REPLIED', actor: 'SYSTEM' }, null)?.detail).toBe(
      'Automático',
    );
    expect(describeAuditEvent('lead.transitioned', { to: 'RESEARCHED', actor: 'SYSTEM' }, null)).toBeNull();
  });

  it('ignora ações fora da lista e nunca repete texto livre do payload', () => {
    expect(describeAuditEvent('auth.login', {}, 'Ana')).toBeNull();
    expect(describeAuditEvent('proposal.status_changed', { to: 'DRAFT' }, 'Ana')).toBeNull();
    const d = describeAuditEvent('handoff.created', { reason: 'cliente xingou fulano@x.com' }, 'Ana');
    expect(JSON.stringify(d)).not.toContain('fulano');
  });

  it('cada ação da lista tem frase', () => {
    for (const a of FEED_ACTIONS) {
      const payload = a === 'proposal.status_changed' ? { to: 'SENT' } : {};
      expect(describeAuditEvent(a, payload, 'Ana'), a).not.toBeNull();
    }
  });

  it('filtro é sempre da organização', () => {
    expect(feedWhere('org-1').organizationId).toBe('org-1');
  });
});
