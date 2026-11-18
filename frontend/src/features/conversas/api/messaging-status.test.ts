import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessagingStatus } from './conversas';

vi.mock('@/lib/env', async (orig) => ({
  ...(await orig<typeof import('@/lib/env')>()),
  isMock: () => false,
}));

afterEach(() => vi.unstubAllGlobals());

const stub = (body: unknown, status: number) =>
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })));

describe('getMessagingStatus (GET /v1/messaging/status)', () => {
  it('404 vira null: a UI diz "não informado" em vez de inventar estado', async () => {
    stub({ title: 'Not Found', status: 404, code: 'NOT_FOUND' }, 404);
    await expect(getMessagingStatus()).resolves.toBeNull();
  });

  it('200 devolve o estado observado', async () => {
    const status = {
      provider: 'whatsapp_gateway',
      gateway_mode: 'baileys',
      real_sending_enabled: false,
      connection: 'disconnected',
    };
    stub(status, 200);
    await expect(getMessagingStatus()).resolves.toEqual(status);
  });

  it('outros erros continuam sendo erro', async () => {
    stub({ title: 'Erro', status: 500, code: 'INTERNAL' }, 500);
    await expect(getMessagingStatus()).rejects.toThrow();
  });
});
