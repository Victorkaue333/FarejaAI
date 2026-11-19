// Ciclo de vida da sessão com o adaptador Baileys REAL e um socket falso injetado:
// nenhum WebSocket é aberto e nenhuma mensagem sai deste processo.
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { MessageNormalizer } from '../src/normalizer.js';
import { BaileysProvider, createCredentialStore } from '../src/providers/baileys.js';
import { SessionManager } from '../src/session-manager.js';
import { captureLogger, CollectingPublisher, fakeSocketFactory, flush, key32, ORG, SESSION, tmp } from './helpers.js';

async function setup(opts: { dir?: string; random?: () => number } = {}) {
  const dir = opts.dir ?? (await tmp());
  const { logger } = captureLogger();
  const credentials = createCredentialStore(join(dir, 'creds'), key32());
  const sock = fakeSocketFactory();
  const provider = new BaileysProvider(credentials, logger, sock.factory);
  const publisher = new CollectingPublisher();
  const timers: { fn: () => void; ms: number }[] = [];
  const session = new SessionManager({
    provider,
    credentials,
    publisher,
    normalizer: new MessageNormalizer(),
    logger,
    organizationId: ORG,
    sessionId: SESSION,
    reconnect: { baseMs: 1000, maxMs: 8000, maxAttempts: 3 },
    random: opts.random ?? (() => 0.5),
    setTimer: (fn, ms) => timers.push({ fn, ms }),
    clearTimer: () => undefined,
  });
  return { dir, credentials, sock, provider, publisher, session, timers };
}

const states = (p: CollectingPublisher) => p.ofType('whatsapp.connection.updated').map((e) => e.payload.state);

describe('SessionManager + BaileysProvider (socket falso)', () => {
  it('1. init sem credencial: fica idle e NÃO cria socket', async () => {
    const t = await setup();
    await t.session.start();
    expect(t.session.getState()).toBe('idle');
    expect(t.sock.factory).not.toHaveBeenCalled();
  });

  it('2. QR: pareamento autorizado expõe QR só no snapshot, nunca no evento', async () => {
    const t = await setup();
    await t.session.start();
    await t.session.startPairing({ method: 'qr' });
    t.sock.last().ev.emit('connection.update', { qr: 'QR-SECRET-PAYLOAD' });
    await flush();
    expect(t.session.getState()).toBe('qr_pending');
    expect(t.session.snapshot().qr).toBe('QR-SECRET-PAYLOAD');
    const ev = t.publisher.ofType('whatsapp.connection.updated').at(-1)!;
    expect(ev.payload.pairing_available).toBe(true);
    expect(JSON.stringify(t.publisher.events)).not.toContain('QR-SECRET-PAYLOAD');
  });

  it('2b. código de pareamento: pede o código ao invés de expor QR', async () => {
    const t = await setup();
    await t.session.startPairing({ method: 'code', phone: '5511987654321' });
    t.sock.last().ev.emit('connection.update', { qr: 'QR' });
    await flush();
    await flush();
    expect(t.sock.last().requestPairingCode).toHaveBeenCalledOnce();
    expect(t.session.getState()).toBe('pairing_code_pending');
    expect(t.session.snapshot().pairing_code).toBe('ABCD-1234');
    expect(t.session.snapshot().qr).toBeNull();
  });

  it('2c. validade: 1º QR 60 s, renovação 20 s; código 60 s; trocar de método durante o pareamento é permitido', async () => {
    const t = await setup();
    await t.session.startPairing({ method: 'qr' });
    const t0 = Date.now();
    t.sock.last().ev.emit('connection.update', { qr: 'QR-1' });
    await flush();
    const first = Date.parse(t.session.snapshot().pairing_expires_at!);
    expect(first - t0).toBeGreaterThanOrEqual(59_000);
    expect(first - t0).toBeLessThanOrEqual(61_000);
    t.sock.last().ev.emit('connection.update', { qr: 'QR-2' });
    await flush();
    expect(t.session.snapshot().qr).toBe('QR-2');
    expect(Date.parse(t.session.snapshot().pairing_expires_at!) - Date.now()).toBeLessThanOrEqual(20_500);

    // qr_pending → código: socket novo, QR antigo some
    await t.session.startPairing({ method: 'code', phone: '5511987654321' });
    expect(t.sock.factory).toHaveBeenCalledTimes(2);
    expect(t.session.snapshot().qr).toBeNull();
    t.sock.last().ev.emit('connection.update', { qr: 'QR' });
    await flush();
    await flush();
    expect(t.session.getState()).toBe('pairing_code_pending');
    expect(Date.parse(t.session.snapshot().pairing_expires_at!) - Date.now()).toBeGreaterThan(55_000);

    t.sock.last().open();
    await flush();
    expect(t.session.snapshot().pairing_expires_at).toBeNull();
    await expect(t.session.startPairing({ method: 'qr' })).rejects.toMatchObject({ code: 'SESSION_BUSY' });
  });

  it('3. conexão bem-sucedida: estado open, contador zerado', async () => {
    const t = await setup();
    await t.session.startPairing({ method: 'qr' });
    t.sock.last().open();
    await flush();
    expect(t.session.getState()).toBe('open');
    expect(t.session.isOpen()).toBe(true);
    expect(states(t.publisher)).toEqual(['connecting', 'open']);
  });

  it('4. desconexão inesperada: publica disconnected com will_reconnect e agenda reconexão', async () => {
    const t = await setup();
    await t.session.startPairing({ method: 'qr' });
    t.sock.last().open();
    await flush();
    t.sock.last().close(428); // connectionClosed
    await flush();
    expect(t.session.getState()).toBe('reconnecting');
    const d = t.publisher.ofType('whatsapp.session.disconnected').at(-1)!;
    expect(d.payload).toMatchObject({ reason: 'transient', will_reconnect: true });
    expect(t.timers).toHaveLength(1);
  });

  it('5. logout remoto (401): sem reconexão automática, exige novo pareamento', async () => {
    const t = await setup();
    await t.session.startPairing({ method: 'qr' });
    t.sock.last().open();
    await flush();
    t.sock.last().close(401);
    await flush();
    expect(t.session.getState()).toBe('logged_out');
    expect(t.timers).toHaveLength(0);
    expect(t.publisher.ofType('whatsapp.session.disconnected').at(-1)!.payload).toMatchObject({
      reason: 'logged_out',
      will_reconnect: false,
    });
    expect(t.sock.factory).toHaveBeenCalledTimes(1);
  });

  it('5b. logout autorizado: desvincula, apaga credenciais e não reconecta', async () => {
    const t = await setup();
    await t.session.startPairing({ method: 'qr' });
    t.sock.last().ev.emit('creds.update', {});
    t.sock.last().open();
    await vi.waitFor(async () => expect(await t.credentials.has('creds')).toBe(true));
    expect(await t.credentials.has('creds')).toBe(true);
    await t.session.logout();
    expect(t.sock.last().logout).toHaveBeenCalledOnce();
    expect(await t.credentials.has('creds')).toBe(false);
    expect(t.session.getState()).toBe('logged_out');
    expect(t.timers).toHaveLength(0);
  });

  it('6. reconexão com backoff exponencial + jitter, limitada e com teto de tentativas', async () => {
    const t = await setup({ random: () => 1 }); // jitter máximo → delay = cap
    await t.session.startPairing({ method: 'qr' });
    t.sock.last().open();
    await flush();
    const delays: number[] = [];
    for (let i = 0; i < 3; i++) {
      t.sock.last().close(408);
      await flush();
      const timer = t.timers.shift()!;
      delays.push(timer.ms);
      timer.fn(); // dispara a reconexão → novo socket
      await vi.waitFor(() => expect(t.sock.factory).toHaveBeenCalledTimes(i + 2));
    }
    expect(delays).toEqual([1000, 2000, 4000]);
    expect(t.sock.factory).toHaveBeenCalledTimes(4);
    t.sock.last().close(408); // 4ª falha: esgotou maxAttempts=3
    await flush();
    expect(t.session.getState()).toBe('failed');
    expect(t.publisher.ofType('whatsapp.session.disconnected').at(-1)!.payload.reason).toBe('reconnect_exhausted');

    // jitter: com random=0 o atraso é metade do teto; nunca passa do maxMs
    const j = await setup({ random: () => 0 });
    expect([0, 1, 2, 3, 10].map((a) => j.session.backoff(a))).toEqual([500, 1000, 2000, 4000, 4000]);
  });

  it('6b. sucesso zera o contador; 515 (restart required) reconecta já', async () => {
    const t = await setup();
    await t.session.startPairing({ method: 'qr' });
    t.sock.last().close(408);
    await flush();
    t.timers.shift()!.fn();
    await vi.waitFor(() => expect(t.sock.factory).toHaveBeenCalledTimes(2));
    t.sock.last().open();
    await flush();
    expect(t.session.snapshot().reconnect_attempt).toBe(0);
    t.sock.last().close(515);
    await vi.waitFor(() => expect(t.sock.factory).toHaveBeenCalledTimes(3));
    expect(t.timers).toHaveLength(0);
  });

  it('logout durante reconexão pendente: timer antigo não reconecta', async () => {
    const t = await setup();
    await t.session.startPairing({ method: 'qr' });
    t.sock.last().open();
    await flush();
    t.sock.last().close(408);
    const logout = t.session.logout(); // antes de o onClose terminar de publicar
    await logout;
    await flush();
    for (const timer of t.timers.splice(0)) timer.fn();
    await flush();
    await flush();
    expect(t.sock.factory).toHaveBeenCalledTimes(1);
    expect(t.session.getState()).toBe('logged_out');
  });

  it('515 repetido não vira loop: só o primeiro é imediato, o seguinte usa backoff', async () => {
    const t = await setup();
    await t.session.startPairing({ method: 'qr' });
    t.sock.last().close(515);
    await vi.waitFor(() => expect(t.sock.factory).toHaveBeenCalledTimes(2));
    t.sock.last().close(515);
    await flush();
    expect(t.sock.factory).toHaveBeenCalledTimes(2);
    expect(t.timers).toHaveLength(1);
    expect(t.session.getState()).toBe('reconnecting');
  });

  it('creds.update de socket descartado (após wipe) não regrava credenciais', async () => {
    const t = await setup();
    await t.session.startPairing({ method: 'qr' });
    const old = t.sock.last();
    await t.session.wipe();
    old.ev.emit('creds.update', {});
    await flush();
    await flush();
    expect(await t.credentials.has('creds')).toBe(false);
  });

  it('9. falha de autenticação (403/500/411): authentication_failed e sem reconexão', async () => {
    for (const code of [403, 500, 411]) {
      const t = await setup();
      await t.session.startPairing({ method: 'qr' });
      t.sock.last().close(code);
      await flush();
      expect(t.session.getState()).toBe('auth_failed');
      expect(t.publisher.ofType('whatsapp.session.authentication_failed').at(-1)!.payload).toEqual({
        reason: 'credentials_rejected',
        provider_code: code,
      });
      expect(t.timers).toHaveLength(0);
    }
  });

  it('440 (conexão substituída): para e não briga pela sessão', async () => {
    const t = await setup();
    await t.session.startPairing({ method: 'qr' });
    t.sock.last().open();
    await flush();
    t.sock.last().close(440);
    await flush();
    expect(t.session.getState()).toBe('replaced');
    expect(t.timers).toHaveLength(0);
  });

  it('14. reinício: recupera a sessão do store cifrado, sem novo pareamento', async () => {
    const first = await setup();
    await first.session.startPairing({ method: 'qr' });
    const creds = first.sock.last().config.auth.creds as { registered: boolean; noiseKey: unknown };
    creds.registered = true; // simula pareamento concluído pelo Baileys
    first.sock.last().ev.emit('creds.update', { registered: true });
    first.sock.last().open();
    await vi.waitFor(async () => expect((await first.credentials.get<{ registered: boolean }>('creds'))?.registered).toBe(true));
    await first.session.stop();

    // "novo processo": mesmos arquivos, novas instâncias
    const second = await setup({ dir: first.dir });
    await second.session.start();
    await vi.waitFor(() => expect(second.sock.factory).toHaveBeenCalledOnce());
    const recovered = second.sock.last().config.auth.creds as { registered: boolean; noiseKey: unknown };
    expect(recovered.registered).toBe(true);
    expect(recovered.noiseKey).toEqual(creds.noiseKey); // chaves Buffer reidratadas
    second.sock.last().open();
    await flush();
    expect(second.session.getState()).toBe('open');
  });

  it('14b. credencial adulterada no reinício: auth_failed, não conecta, não apaga em silêncio', async () => {
    const first = await setup();
    await first.session.startPairing({ method: 'qr' });
    first.sock.last().ev.emit('creds.update', {});
    await vi.waitFor(async () => expect(await first.credentials.has('creds')).toBe(true));
    await first.session.stop();
    const { readdir, readFile, writeFile } = await import('node:fs/promises');
    const credsDir = join(first.dir, 'creds');
    const [file] = await readdir(credsDir);
    const blob = await readFile(join(credsDir, file!));
    blob[blob.length - 1] = blob[blob.length - 1]! ^ 0xff;
    await writeFile(join(credsDir, file!), blob);

    const second = await setup({ dir: first.dir });
    await second.session.start();
    expect(second.session.getState()).toBe('auth_failed');
    expect(second.sock.factory).not.toHaveBeenCalled();
    expect(second.publisher.ofType('whatsapp.session.authentication_failed')[0]!.payload.reason).toBe(
      'credentials_unreadable',
    );
    expect((await readdir(credsDir)).length).toBe(1);
  });
});
