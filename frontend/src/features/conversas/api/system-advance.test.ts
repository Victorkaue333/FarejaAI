import { describe, expect, it } from 'vitest';
import { leadId, mockLeads } from '@/features/crm/mocks/leads';
import {
  acceptHandoff,
  openConversation,
  requestHandoff,
  sendHumanMessage,
  simulateInbound,
} from './conversas';

describe('mock faz o papel do sistema nas transições de LeadStatus', () => {
  it('primeiro envio → CONTACTED; mensagem recebida → REPLIED', async () => {
    const lead = mockLeads.find((l) => l.id === leadId(5))!;
    expect(lead.status).toBe('CONTACT_ALLOWED');
    const conv = await openConversation(lead.id);
    expect(lead.conversation_id).toBe(conv.id);
    await requestHandoff(conv.id);
    await acceptHandoff(conv.id);
    await sendHumanMessage(conv.id, 'Olá!');
    expect(lead.status).toBe('CONTACTED');
    await simulateInbound(conv.id, 'Tenho interesse.');
    expect(lead.status).toBe('REPLIED');
  });
});
