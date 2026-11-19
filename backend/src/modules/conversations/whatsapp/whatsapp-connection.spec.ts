import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppConfig } from '../../../config/env';
import type { Actor } from '../../auth/auth.decorators';
import { PairingBody, WhatsAppConnectionService } from './whatsapp-connection';

const ORG = '0b6f3c1e-8a59-4c7e-9b1d-2f4a6c8e0a11';
const QR = 'QR-SECRETO-2@abc,def,ghi';
const CODE = 'ABCD-EFGH';
const actor = (over: Partial<Actor> = {}): Actor => ({
  userId: 'u1',
  sessionId: 's1',
  organizationId: ORG,
  role: 'owner',
  ...over,
});

function setup(over: Partial<AppConfig> = {}) {
  const audits: unknown[] = [];
  const config = {
    MESSAGING_PROVIDER: 'whatsapp_gateway',
    GATEWAY_URL: 'http://gateway.test',
    GATEWAY_INTERNAL_TOKEN: 't'.repeat(40),
    GATEWAY_SESSION_ID: 'principal',
    GATEWAY_ORGANIZATION_ID: ORG,
    ...over,
  } as AppConfig;
  const db = { $transaction: (fn: (tx: unknown) => unknown) => fn({}) };
  const audit = { record: (_tx: unknown, e: unknown) => audits.push(e) };
  const seen = new Set<string>();
  const redis = { set: async (k: string) => (seen.has(k) ? null : (seen.add(k), 'OK')) };
  const svc = new WhatsAppConnectionService(db as never, config, redis as never, audit as never);
  return { svc, audits };
}

let calls: { url: string; init: RequestInit }[];
let reply: (url: string) => { status: number; body: unknown };
let out: string[];

beforeEach(() => {
  calls = [];
  out = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
    out.push(String(chunk));
    return true;
  });
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    calls.push({ url: String(url), init });
    const r = reply(String(url));
    return new Response(JSON.stringify(r.body), { status: r.status });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const snap = (state: string, mode = 'baileys') => ({
  session_id: 'principal',
  organization_id: ORG,
  mode,
  state,
  qr: state === 'qr_pending' ? QR : null,
  pairing_code: state === 'pairing_code_pending' ? CODE : null,
  pairing_expires_at: '2026-11-18T12:00:20.000Z',
  reconnect_attempt: 0,
  last_disconnect_reason: null,
  updated_at: '2026-11-18T12:00:00.000Z',
});

describe('WhatsAppConnectionService (gateway falso)', () => {
  it('QR só no GET de pareamento, com validade; código idem; fora do pareamento nada', async () => {
    const { svc } = setup();
    reply = () => ({ status: 200, body: snap('qr_pending') });
    expect(await svc.pairing(actor())).toMatchObject({
      method: 'qr',
      qr: QR,
      pairing_code: null,
      connection: 'pairing',
      expires_at: '2026-11-18T12:00:20.000Z',
    });
    reply = () => ({ status: 200, body: snap('pairing_code_pending') });
    expect(await svc.pairing(actor())).toMatchObject({ method: 'code', qr: null, pairing_code: CODE });
    reply = () => ({ status: 200, body: { ...snap('open'), qr: QR } }); // gateway com bug: nunca repassa
    expect(await svc.pairing(actor())).toMatchObject({
      method: null,
      qr: null,
      expires_at: null,
      connection: 'connected',
    });
    expect(calls[0]!.url).toBe('http://gateway.test/internal/v1/sessions/principal/status');
  });

  it('iniciar pareamento: resposta e auditoria sem QR nem telefone; gateway recebe só os dígitos', async () => {
    const { svc, audits } = setup();
    reply = () => ({ status: 202, body: snap('qr_pending') });
    const r = await svc.startPairing(actor(), PairingBody.parse({ method: 'code', phone_e164: '+5511987654321' }));
    expect(r).toEqual({ status: 'PAIRING_STARTED', method: 'code' });
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ method: 'code', phone: '5511987654321' });
    expect(JSON.stringify([r, audits])).not.toMatch(/QR-SECRETO|5511987654321|ABCD/);
    expect(audits).toEqual([
      expect.objectContaining({ action: 'whatsapp.pairing_started', payload: { method: 'code' } }),
    ]);
  });

  it('ver QR/código é auditado sem o valor, no máximo uma vez por usuário e método (polling de 2 s)', async () => {
    const { svc, audits } = setup();
    reply = () => ({ status: 200, body: snap('qr_pending') });
    await svc.pairing(actor());
    await svc.pairing(actor());
    await svc.pairing(actor({ userId: 'u2' }));
    reply = () => ({ status: 200, body: snap('open') });
    await svc.pairing(actor({ userId: 'u3' })); // sem segredo: nada a auditar
    expect(audits).toEqual([
      expect.objectContaining({ action: 'whatsapp.pairing_viewed', actorUserId: 'u1', payload: { method: 'qr' } }),
      expect.objectContaining({ action: 'whatsapp.pairing_viewed', actorUserId: 'u2', payload: { method: 'qr' } }),
    ]);
    expect(JSON.stringify(audits)).not.toMatch(/QR-SECRETO/);
  });

  it('telefone fora de E.164 é recusado na validação', () => {
    for (const phone_e164 of ['5511987654321', '+0511987654321', '+55 11 98765-4321', '+1234567']) {
      expect(PairingBody.safeParse({ method: 'code', phone_e164 }).success).toBe(false);
    }
    expect(PairingBody.safeParse({ method: 'qr', extra: 1 }).success).toBe(false);
  });

  it('simulado no servidor ou no gateway → 409 REAL_SESSION_DISABLED; outra organização → 404', async () => {
    reply = () => ({ status: 409, body: { code: 'PAIRING_NOT_ALLOWED' } });
    await expect(setup({ MESSAGING_PROVIDER: 'simulated' }).svc.pairing(actor())).rejects.toMatchObject({
      status: 409,
      code: 'REAL_SESSION_DISABLED',
    });
    expect(calls).toHaveLength(0);
    const { svc } = setup();
    await expect(svc.startPairing(actor(), { method: 'qr' })).rejects.toMatchObject({ code: 'REAL_SESSION_DISABLED' });
    await expect(svc.pairing(actor({ organizationId: 'outra' }))).rejects.toMatchObject({ status: 404 });
    reply = () => ({ status: 200, body: snap('open', 'simulated') });
    await expect(svc.logout(actor())).rejects.toMatchObject({ code: 'REAL_SESSION_DISABLED' });
    expect(calls.filter((c) => c.url.endsWith('/logout'))).toHaveLength(0);
  });

  it('sessão ocupada → 409 SESSION_BUSY; gateway fora ou corpo inesperado → 503; nada de QR no log', async () => {
    const { svc } = setup();
    reply = () => ({ status: 409, body: { code: 'SESSION_BUSY', title: QR } });
    await expect(svc.startPairing(actor(), { method: 'qr' })).rejects.toMatchObject({ code: 'SESSION_BUSY' });
    reply = () => ({ status: 500, body: { code: 'INTERNAL_ERROR', qr: QR } });
    await expect(svc.pairing(actor())).rejects.toMatchObject({ status: 503, code: 'GATEWAY_UNAVAILABLE' });
    reply = () => ({ status: 200, body: { qr: QR } });
    await expect(svc.pairing(actor())).rejects.toMatchObject({ status: 503 });
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('fetch failed');
    });
    await expect(svc.pairing(actor())).rejects.toMatchObject({ status: 503 });
    expect(out.join('')).toContain('whatsapp_gateway');
    expect(out.join('')).not.toMatch(/QR-SECRETO|ABCD-EFGH/);
  });

  it('desconectar: confirma a sessão no gateway e audita', async () => {
    const { svc, audits } = setup();
    reply = (url) => ({ status: 200, body: snap(url.endsWith('/logout') ? 'logged_out' : 'open') });
    expect(await svc.logout(actor())).toEqual({ status: 'LOGGED_OUT', connection: 'logged_out' });
    const post = calls.find((c) => c.url.endsWith('/logout'))!;
    expect(JSON.parse(String(post.init.body))).toEqual({ confirm_session_id: 'principal' });
    expect(audits).toEqual([expect.objectContaining({ action: 'whatsapp.logged_out' })]);
  });
});
