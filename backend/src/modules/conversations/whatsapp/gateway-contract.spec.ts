import { describe, expect, it } from 'vitest';

import { GatewayEvent, sha256Hex, signSendAuthorization } from './gateway-contract';

// Vetor de backend/gateways/whatsapp/docs/backend-contract.md §3.1 (o mesmo do teste do gateway).
describe('assinatura de autorização de envio (fareja-wa-send-v1)', () => {
  it('reproduz o vetor de teste do gateway', () => {
    const text = 'Olá! Podemos conversar amanhã?';
    expect(sha256Hex(text)).toBe('f62a67b267a89b5bef8a004cacf18198c491199fc6212c9b479c3818bf125b6e');
    const signature = signSendAuthorization('test-secret-do-not-use-in-production-0001', {
      organization_id: '0b6f3c1e-8a59-4c7e-9b1d-2f4a6c8e0a11',
      session_id: 'org-acme-01',
      conversation_id: '5d2e7f90-1a3b-4c5d-8e9f-0a1b2c3d4e5f',
      recipient: '5511987654321',
      text_sha256: sha256Hex(text),
      authorization_id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
      expires_at: '2026-11-18T12:05:00.000Z',
    });
    expect(signature).toBe('72b21b07f85310a3d25b43aaa27305a8cef9d20bd80c4bfdb49beea573cb70e6');
  });

  it('recusa evento fora do schema 1.0', () => {
    expect(GatewayEvent.safeParse({ schema_version: '2.0', event_type: 'whatsapp.message.received' }).success).toBe(
      false,
    );
  });
});
