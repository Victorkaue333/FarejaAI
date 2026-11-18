// Envio ponta a ponta pela API HTTP interna, modo simulado, com um "backend" falso local que
// responde ao callback de verificação. Nada sai da máquina.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { BlockReason, SendOutcomeResponse } from '../contracts/send.js';
import { createGateway, type Gateway } from '../src/gateway.js';
import type { SimulatedProvider } from '../src/providers/simulated.js';
import { MemoryReplayGuard, signAuthorization } from '../src/send/authorization.js';
import type { SendResultStore } from '../src/send/result-store.js';
import {
  captureLogger,
  CONV,
  FakeTransport,
  ORG,
  OTHER_ORG,
  PHONE,
  SECRET,
  SESSION,
  signedCommand,
  testConfig,
  tmp,
  TOKEN,
} from './helpers.js';

type Verdict = { status: number; body: unknown } | 'hang' | 'drop';

let closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of closers.reverse()) await c();
  closers = [];
});

async function listen(server: Server): Promise<string> {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  closers.push(() => new Promise((r) => server.close(() => r())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function fakeBackend(verdict: () => Verdict) {
  const calls: { url: string; auth: string | undefined; body: Record<string, unknown> }[] = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      calls.push({ url: req.url!, auth: req.headers.authorization, body: JSON.parse(raw || '{}') });
      const v = verdict();
      if (v === 'hang') return; // nunca responde → timeout
      if (v === 'drop') return req.socket.destroy();
      res.writeHead(v.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(v.body));
    });
  });
  server.keepAliveTimeout = 1;
  closers.push(async () => server.closeAllConnections());
  return { url: await listen(server), calls };
}

async function setup(
  verdict: () => Verdict = () => ({ status: 200, body: { decision: 'ALLOWED' } }),
  backendUrl?: string,
  results?: SendResultStore,
) {
  const backend = await fakeBackend(verdict);
  const cap = captureLogger();
  const transport = new FakeTransport();
  const gw: Gateway = await createGateway(
    testConfig(await tmp(), { backendUrl: backendUrl ?? backend.url }),
    cap.logger,
    { transport, replay: new MemoryReplayGuard(), results },
  );
  await gw.start();
  const url = await listen(gw.http);
  closers.push(() => gw.stop().catch(() => undefined));
  const post = async (path: string, body: unknown, token = TOKEN) => {
    const res = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const sendMsg = (body: unknown) => post(`/internal/v1/sessions/${SESSION}/messages`, body);
  const getSend = async (id: string, token = TOKEN) => {
    const res = await fetch(`${url}/internal/v1/sessions/${SESSION}/sends/${id}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  return { gw, url, backend, cap, transport, post, sendMsg, getSend, provider: gw.provider as SimulatedProvider };
}

describe('envio autorizado', () => {
  it('caminho feliz: assinatura válida + backend ALLOWED → enviado (simulado)', async () => {
    const t = await setup();
    const cmd = signedCommand();
    const r = await t.sendMsg(cmd);
    expect(r.status).toBe(202);
    expect(r.body).toMatchObject({ status: 'SENT_TO_PROVIDER', authorization_id: cmd.authorization.authorization_id });
    expect(t.provider.sent).toHaveLength(1);
    expect(t.provider.sent[0]!.jid).toBe(`${PHONE}@s.whatsapp.net`);
    // o callback recebeu o hash do texto, nunca o texto
    const call = t.backend.calls[0]!;
    expect(call.url).toBe(`/internal/v1/messaging/authorizations/${cmd.authorization.authorization_id}/verify`);
    expect(call.auth).toBe(`Bearer ${'b'.repeat(40)}`);
    expect(call.body).toMatchObject({ organization_id: ORG, session_id: SESSION, conversation_id: CONV, recipient: PHONE });
    expect(JSON.stringify(call.body)).not.toContain(cmd.text);
  });

  describe('10. bloqueado sem autorização válida', () => {
    it('sem autorização', async () => {
      const t = await setup();
      const noAuth: Partial<ReturnType<typeof signedCommand>> = signedCommand();
      delete noAuth.authorization;
      expect(await t.sendMsg(noAuth)).toMatchObject({ status: 401, body: { code: 'AUTH_MISSING' } });
      expect(t.provider.sent).toHaveLength(0);
      expect(t.backend.calls).toHaveLength(0);
    });

    it('assinatura inválida / texto ou destinatário trocados depois de assinar', async () => {
      const t = await setup();
      const forged = signedCommand();
      forged.authorization.signature = 'a'.repeat(64);
      const swappedText = { ...signedCommand(), text: 'texto que o backend não aprovou' };
      const swappedTo = { ...signedCommand(), recipient: '5521900000000' };
      const malformed = signedCommand();
      malformed.authorization.signature = 'xyz';
      for (const body of [forged, swappedText, swappedTo]) {
        expect(await t.sendMsg(body)).toMatchObject({ status: 401, body: { code: 'AUTH_INVALID_SIGNATURE' } });
      }
      expect((await t.sendMsg(malformed)).status).toBe(401);
      expect(t.provider.sent).toHaveLength(0);
      expect(t.backend.calls).toHaveLength(0);
    });

    it('assinada com outro segredo, ou para outra sessão', async () => {
      const t = await setup();
      const cmd = signedCommand();
      const base = {
        organization_id: ORG,
        conversation_id: CONV,
        recipient: PHONE,
        text: cmd.text,
        authorization_id: cmd.authorization.authorization_id,
        expires_at: cmd.authorization.expires_at,
      };
      const wrongSecret = { ...cmd, authorization: { ...cmd.authorization, signature: signAuthorization('x'.repeat(40), { ...base, session_id: SESSION }) } };
      const otherSession = { ...cmd, authorization: { ...cmd.authorization, signature: signAuthorization(SECRET, { ...base, session_id: 'other-session' }) } };
      expect((await t.sendMsg(wrongSecret)).body.code).toBe('AUTH_INVALID_SIGNATURE');
      expect((await t.sendMsg(otherSession)).body.code).toBe('AUTH_INVALID_SIGNATURE');
      expect(t.provider.sent).toHaveLength(0);
    });

    it('expirada e TTL acima do máximo', async () => {
      const t = await setup();
      const expired = signedCommand({ expires_at: new Date(Date.now() - 1000).toISOString() });
      const tooLong = signedCommand({ expires_at: new Date(Date.now() + 3600_000).toISOString() });
      expect(await t.sendMsg(expired)).toMatchObject({ status: 401, body: { code: 'AUTH_EXPIRED' } });
      expect(await t.sendMsg(tooLong)).toMatchObject({ status: 401, body: { code: 'AUTH_TTL_TOO_LONG' } });
      expect(t.provider.sent).toHaveLength(0);
    });

    it('replay: a mesma autorização só envia uma vez (inclusive em paralelo)', async () => {
      const t = await setup();
      const cmd = signedCommand();
      const results = await Promise.all([t.sendMsg(cmd), t.sendMsg(cmd), t.sendMsg(cmd)]);
      expect(results.map((r) => r.status).sort()).toEqual([202, 409, 409]);
      expect(results.filter((r) => r.body.code === 'AUTH_REPLAYED')).toHaveLength(2);
      expect(t.provider.sent).toHaveLength(1);
    });

    it('organização diferente da sessão', async () => {
      const t = await setup();
      const r = await t.sendMsg(signedCommand({ organization_id: OTHER_ORG }));
      expect(r).toMatchObject({ status: 403, body: { code: 'ORGANIZATION_MISMATCH' } });
    });

    it('sem bearer token interno → 401 antes de qualquer coisa', async () => {
      const t = await setup();
      const r = await t.post(`/internal/v1/sessions/${SESSION}/messages`, signedCommand(), 'wrong-token');
      expect(r).toMatchObject({ status: 401, body: { code: 'UNAUTHENTICATED' } });
      expect(t.backend.calls).toHaveLength(0);
    });
  });

  it('11. opt-out: backend responde BLOCKED/OPT_OUT → nada é enviado', async () => {
    const t = await setup(() => ({ status: 200, body: { decision: 'BLOCKED', reason: 'OPT_OUT' } }));
    const r = await t.sendMsg(signedCommand());
    expect(r).toMatchObject({ status: 403, body: { code: 'BLOCKED_OPT_OUT' } });
    expect(t.provider.sent).toHaveLength(0);
  });

  it('12. handoff humano: backend responde BLOCKED/HUMAN_HANDOFF → nada é enviado', async () => {
    const t = await setup(() => ({ status: 200, body: { decision: 'BLOCKED', reason: 'HUMAN_HANDOFF' } }));
    const r = await t.sendMsg(signedCommand());
    expect(r).toMatchObject({ status: 403, body: { code: 'BLOCKED_HUMAN_HANDOFF' } });
    expect(t.provider.sent).toHaveLength(0);
  });

  describe('13. backend indisponível → envio recusado (fail closed)', () => {
    const cases: [string, () => Verdict][] = [
      ['HTTP 500', () => ({ status: 500, body: {} })],
      ['HTTP 404', () => ({ status: 404, body: { decision: 'ALLOWED' } })],
      ['corpo inválido', () => ({ status: 200, body: { decision: 'MAYBE' } })],
      ['conexão derrubada', () => 'drop'],
      ['timeout', () => 'hang'],
    ];
    for (const [name, verdict] of cases) {
      it(name, async () => {
        const t = await setup(verdict);
        const r = await t.sendMsg(signedCommand());
        expect(r).toMatchObject({ status: 503, body: { code: 'BACKEND_UNAVAILABLE' } });
        expect(t.provider.sent).toHaveLength(0);
      });
    }

    it('backend fora do ar (porta fechada)', async () => {
      const t = await setup(undefined, 'http://127.0.0.1:9');
      const r = await t.sendMsg(signedCommand());
      expect(r).toMatchObject({ status: 503, body: { code: 'BACKEND_UNAVAILABLE' } });
      expect(t.provider.sent).toHaveLength(0);
    });

    it('armazenamento de replay (Redis) fora → recusado', async () => {
      const backend = await fakeBackend(() => ({ status: 200, body: { decision: 'ALLOWED' } }));
      const gw = await createGateway(testConfig(await tmp(), { backendUrl: backend.url }), captureLogger().logger, {
        transport: new FakeTransport(),
        replay: { consume: async () => Promise.reject(new Error('redis down')) },
      });
      await gw.start();
      closers.push(() => gw.stop());
      const r = await gw.sender.send(signedCommand());
      expect(r).toMatchObject({ ok: false, status: 503, code: 'REPLAY_STORE_UNAVAILABLE' });
      expect((gw.provider as SimulatedProvider).sent).toHaveLength(0);
      expect(backend.calls).toHaveLength(0);
    });
  });

  it('sessão fechada → 409 sem consumir a autorização', async () => {
    const t = await setup();
    await t.gw.session.stop();
    const cmd = signedCommand();
    expect((await t.sendMsg(cmd)).body.code).toBe('SESSION_NOT_CONNECTED');
    expect(t.backend.calls).toHaveLength(0);
  });

  it('limite de segurança local por minuto', async () => {
    const t = await setup();
    const codes: unknown[] = [];
    for (let i = 0; i < 21; i++) codes.push((await t.sendMsg(signedCommand())).body.code);
    expect(codes.filter((c) => c === 'GATEWAY_RATE_LIMITED')).toHaveLength(1);
    expect(t.provider.sent).toHaveLength(20);
  });
});

describe('Fase 1.3: bloqueios e falhas do envio', () => {
  for (const reason of BlockReason.options) {
    it(`BLOCKED/${reason} → 403 e nada é enviado`, async () => {
      const t = await setup(() => ({ status: 200, body: { decision: 'BLOCKED', reason } }));
      expect(await t.sendMsg(signedCommand())).toMatchObject({ status: 403, body: { code: `BLOCKED_${reason}` } });
      expect(t.provider.sent).toHaveLength(0);
    });
  }

  it('autorização bloqueada fica queimada: reenviar depois que o backend libera não passa', async () => {
    let verdict: Verdict = { status: 200, body: { decision: 'BLOCKED', reason: 'HUMAN_HANDOFF' } };
    const t = await setup(() => verdict);
    const cmd = signedCommand();
    expect((await t.sendMsg(cmd)).body.code).toBe('BLOCKED_HUMAN_HANDOFF');
    verdict = { status: 200, body: { decision: 'ALLOWED' } };
    expect(await t.sendMsg(cmd)).toMatchObject({ status: 409, body: { code: 'AUTH_REPLAYED' } });
    expect(t.provider.sent).toHaveLength(0);
    expect(t.backend.calls).toHaveLength(1);
  });

  it('falha do provedor → 502 SEND_FAILED, sem texto no log, e a autorização não é reaproveitada', async () => {
    const t = await setup();
    t.provider.sendText = async () => Promise.reject(new Error('socket closed'));
    const cmd = signedCommand({ text: 'texto que não pode ir para o log' });
    expect(await t.sendMsg(cmd)).toMatchObject({ status: 502, body: { code: 'SEND_FAILED' } });
    expect((await t.sendMsg(cmd)).body.code).toBe('AUTH_REPLAYED');
    expect(t.cap.text()).toContain('provider send failed');
    expect(t.cap.text()).not.toContain('texto que não pode ir para o log');
  });

  it('corpo inválido ou grande demais → 400/413 ProblemDetails, nada enviado', async () => {
    const t = await setup();
    const path = `${t.url}/internal/v1/sessions/${SESSION}/messages`;
    const headers = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };
    const bad = await fetch(path, { method: 'POST', headers, body: '{nope' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ code: 'INVALID_JSON' });
    const big = await fetch(path, { method: 'POST', headers, body: JSON.stringify({ text: 'x'.repeat(70 * 1024) }) });
    expect(big.status).toBe(413);
    expect(t.provider.sent).toHaveLength(0);
    expect(t.backend.calls).toHaveLength(0);
  });
});

describe('API interna', () => {
  it('/health e /ready abertos; status exige token; pareamento recusado no modo simulado', async () => {
    const t = await setup();
    expect((await fetch(`${t.url}/health`)).status).toBe(200);
    const ready = await fetch(`${t.url}/ready`);
    expect(ready.status).toBe(200);
    expect(await ready.json()).toMatchObject({ status: 'ready', session_state: 'open', outbox_pending: expect.any(Number) });
    expect((await fetch(`${t.url}/internal/v1/sessions/${SESSION}/status`)).status).toBe(401);
    const status = await fetch(`${t.url}/internal/v1/sessions/${SESSION}/status`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(await status.json()).toMatchObject({ mode: 'simulated', state: 'open', organization_id: ORG });
    const pairing = await t.post(`/internal/v1/sessions/${SESSION}/pairing`, { method: 'qr' });
    expect(pairing).toMatchObject({ status: 409, body: { code: 'PAIRING_NOT_ALLOWED' } });
    expect((await t.post(`/internal/v1/sessions/other/status`, {})).status).toBe(404);
  });

  it('logout/wipe exigem confirmação explícita do session_id', async () => {
    const t = await setup();
    expect((await t.post(`/internal/v1/sessions/${SESSION}/wipe`, {})).body.code).toBe('CONFIRMATION_REQUIRED');
    const ok = await t.post(`/internal/v1/sessions/${SESSION}/wipe`, { confirm_session_id: SESSION });
    expect(ok).toMatchObject({ status: 200, body: { state: 'idle' } });
  });

  it('erros seguem ProblemDetails', async () => {
    const t = await setup();
    const r = await t.sendMsg({ ...signedCommand(), text: '' });
    expect(r.body).toMatchObject({ type: 'about:blank', status: 422, code: 'VALIDATION_FAILED' });
    expect(typeof r.body.requestId).toBe('string');
  });
});

describe('consulta do resultado do envio (reconciliação)', () => {
  it('enviado → sent com external_message_id; replay depois não muda o registro', async () => {
    const t = await setup();
    const cmd = signedCommand();
    const id = cmd.authorization.authorization_id;
    const sent = await t.sendMsg(cmd);
    expect(sent.status).toBe(202);
    const r = await t.getSend(id);
    expect(r).toEqual({
      status: 200,
      body: { authorization_id: id, state: 'sent', external_message_id: sent.body.external_message_id },
    });
    expect(SendOutcomeResponse.parse(r.body)).toEqual(r.body);
    expect((await t.sendMsg(cmd)).body.code).toBe('AUTH_REPLAYED');
    expect((await t.getSend(id)).body.state).toBe('sent');
  });

  it('backend BLOCKED → refused com o código', async () => {
    const t = await setup(() => ({ status: 200, body: { decision: 'BLOCKED', reason: 'HUMAN_HANDOFF' } }));
    const cmd = signedCommand();
    await t.sendMsg(cmd);
    const r = await t.getSend(cmd.authorization.authorization_id);
    expect(r.body).toEqual({ authorization_id: cmd.authorization.authorization_id, state: 'refused', code: 'BLOCKED_HUMAN_HANDOFF' });
  });

  it('provedor falha → fica consumed (ambíguo)', async () => {
    const t = await setup();
    t.provider.sendText = async () => Promise.reject(new Error('socket closed'));
    const cmd = signedCommand();
    expect((await t.sendMsg(cmd)).status).toBe(502);
    expect((await t.getSend(cmd.authorization.authorization_id)).body).toEqual({
      authorization_id: cmd.authorization.authorization_id,
      state: 'consumed',
    });
  });

  it('nunca visto, ou recusado antes do uso único → unknown', async () => {
    const t = await setup();
    const id = crypto.randomUUID();
    expect(await t.getSend(id)).toEqual({ status: 200, body: { authorization_id: id, state: 'unknown' } });
    const expired = signedCommand({ expires_at: new Date(Date.now() - 1000).toISOString() });
    await t.sendMsg(expired);
    expect((await t.getSend(expired.authorization.authorization_id)).body.state).toBe('unknown');
  });

  it('token errado → 401; id que não é UUID → 422', async () => {
    const t = await setup();
    expect(await t.getSend(crypto.randomUUID(), 'wrong-token')).toMatchObject({ status: 401, body: { code: 'UNAUTHENTICATED' } });
    expect(await t.getSend('nao-e-uuid')).toMatchObject({ status: 422, body: { code: 'VALIDATION_FAILED' } });
  });

  it('armazenamento de resultados fora: envio segue 202, consulta → 503', async () => {
    const down: SendResultStore = {
      put: async () => Promise.reject(new Error('redis down')),
      get: async () => Promise.reject(new Error('redis down')),
    };
    const t = await setup(undefined, undefined, down);
    const cmd = signedCommand();
    expect((await t.sendMsg(cmd)).status).toBe(202);
    expect(t.provider.sent).toHaveLength(1);
    expect(t.cap.text()).toContain('send result store write failed');
    expect(await t.getSend(cmd.authorization.authorization_id)).toMatchObject({
      status: 503,
      body: { code: 'RESULT_STORE_UNAVAILABLE' },
    });
  });
});
