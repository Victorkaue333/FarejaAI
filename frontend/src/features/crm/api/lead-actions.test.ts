import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordContactPermission } from '@/features/conversas/api/conversas';
import { updateLeadPhone } from './crm';

// Modo api: rota, verbo, corpo e Idempotency-Key contra o openapi.backend.v1.yaml.
vi.mock('@/lib/env', async (orig) => ({
  ...(await orig<typeof import('@/lib/env')>()),
  isMock: () => false,
}));

afterEach(() => vi.unstubAllGlobals());

function capture() {
  const calls: { url: string; method: string; headers: Record<string, string>; body: unknown }[] =
    [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: URL, init: RequestInit) => {
      calls.push({
        url: new URL(url).pathname,
        method: init.method ?? 'GET',
        headers: init.headers as Record<string, string>,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      });
      return new Response('{}', { status: 200 });
    }),
  );
  return calls;
}

const LEAD = '11111111-1111-4111-8111-111111111111';

describe('ações do lead (modo api)', () => {
  it('base legal: UMA chamada atômica ao backend, com Idempotency-Key (sem passos da FSM no cliente)', async () => {
    const calls = capture();
    await recordContactPermission(
      { id: 'c1', lead_id: LEAD, channel: 'WHATSAPP', lead_status: 'NEW' },
      '  Clínica sem site, telefone comercial público; oferta B2B  ',
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: `/v1/leads/${LEAD}/legal-basis`,
      method: 'POST',
      body: {
        channel: 'WHATSAPP',
        justification: 'Clínica sem site, telefone comercial público; oferta B2B',
      },
    });
    expect(Object.keys(calls[0]!.headers).some((h) => h.toLowerCase() === 'idempotency-key')).toBe(
      true,
    );
  });

  it('telefone: PATCH /v1/leads/{id}/phone com o texto digitado', async () => {
    const calls = capture();
    await updateLeadPhone(LEAD, ' (55) 99123-4567 ');
    expect(calls[0]).toMatchObject({
      url: `/v1/leads/${LEAD}/phone`,
      method: 'PATCH',
      body: { phone: '(55) 99123-4567' },
    });
  });
});
