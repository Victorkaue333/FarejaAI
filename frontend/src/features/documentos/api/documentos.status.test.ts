import { describe, expect, it } from 'vitest';
import { mockLeads } from '@/features/crm/mocks/leads';
import { mockDocs } from '../mocks/documentos';
import { type Proposal, setProposalStatus } from './documentos';

// "É a proposta quem move o card": o mock faz o mesmo que o backend (recusada → Perdido; aceita fica em Proposta).
const proposal = (id: string, leadId: string): Proposal => ({
  id,
  number: null,
  opportunity_id: `o-${id}`,
  lead_id: leadId,
  title: 'Proposta',
  status: 'SENT',
  amount: 1000,
  currency: 'BRL',
  valid_until: null,
  sent_at: null,
  created_at: '2026-11-20T00:00:00Z',
  updated_at: '2026-11-20T00:00:00Z',
  details: null,
  whatsapp_message: null,
});

describe('status da proposta move o card do CRM (mock)', () => {
  it('recusada → lead Perdido; aceita → lead continua em Proposta', async () => {
    const [refused, accepted] = mockLeads.filter((l) => l.status === 'PROPOSAL');
    mockDocs.proposals.push(proposal('p-recusa', refused!.id), proposal('p-aceita', accepted!.id));
    await setProposalStatus('p-aceita', 'ACCEPTED');
    expect(accepted!.status).toBe('PROPOSAL');
    await setProposalStatus('p-recusa', 'REJECTED');
    expect(refused!.status).toBe('LOST');
  });
});
