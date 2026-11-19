import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getPairing,
  logoutWhatsApp,
  putCatalog,
  saveAgentStep,
  startPairing,
  updateMyName,
  updateWebsite,
} from './configuracoes';

// Modo api: confere rota, verbo, corpo e Idempotency-Key contra o openapi.backend.v1.yaml.
vi.mock('@/lib/env', async (orig) => ({
  ...(await orig<typeof import('@/lib/env')>()),
  isMock: () => false,
}));

afterEach(() => vi.unstubAllGlobals());

function capture(body: unknown = {}, status = 200) {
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
      return new Response(JSON.stringify(body), { status });
    }),
  );
  return calls;
}

describe('api de Configurações (modo api)', () => {
  it('conexão WhatsApp: POST com Idempotency-Key e sem segredo; GET do QR; logout com chave', async () => {
    const calls = capture();
    await startPairing({ method: 'code', phone_e164: '+5511987654321' });
    await getPairing();
    await logoutWhatsApp();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'POST /v1/messaging/whatsapp/pairing',
      'GET /v1/messaging/whatsapp/pairing',
      'POST /v1/messaging/whatsapp/logout',
    ]);
    expect(calls[0]!.body).toEqual({ method: 'code', phone_e164: '+5511987654321' });
    expect(calls[0]!.headers['Idempotency-Key']).toMatch(/^[\w-]{8,}$/);
    expect(calls[2]!.headers['Idempotency-Key']).toBeDefined();
    expect(calls[1]!.headers['Idempotency-Key']).toBeUndefined();
  });

  it('perfil, site, rascunho do agente e catálogo usam PATCH/PUT nas rotas do contrato', async () => {
    const calls = capture({ revision: 3 });
    await updateMyName('Victor');
    await updateWebsite(null);
    await saveAgentStep('organization', { company_name: 'X', company_presentation: 'Y' }, 2);
    await putCatalog({ version: 2, services: [] });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'PATCH /v1/users/me',
      'PATCH /v1/organizations/current',
      'PUT /v1/organizations/current/agent-config/draft/organization',
      'PUT /v1/settings/commercial-catalog',
    ]);
    expect(calls[0]!.body).toEqual({ display_name: 'Victor' });
    expect(calls[1]!.body).toEqual({ website: null });
    expect(calls[2]!.body).toEqual({
      company_name: 'X',
      company_presentation: 'Y',
      draft_revision: 2,
    });
  });
});
