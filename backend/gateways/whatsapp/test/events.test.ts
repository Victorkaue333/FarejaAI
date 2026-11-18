import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EncryptedFileStore } from '../src/credential-store.js';
import { MessageNormalizer } from '../src/normalizer.js';
import { SimulatedProvider } from '../src/providers/simulated.js';
import { buildEvent, OutboxPublisher } from '../src/publisher.js';
import { SessionManager } from '../src/session-manager.js';
import {
  captureLogger,
  CollectingPublisher,
  CONTACT_JID,
  FakeTransport,
  flush,
  inbound,
  key32,
  ORG,
  PHONE,
  SESSION,
  tmp,
} from './helpers.js';

async function simulated() {
  const dir = await tmp();
  const { logger } = captureLogger();
  const provider = new SimulatedProvider(logger);
  const publisher = new CollectingPublisher();
  const session = new SessionManager({
    provider,
    credentials: new EncryptedFileStore(join(dir, 'creds'), key32()),
    publisher,
    normalizer: new MessageNormalizer(),
    logger,
    organizationId: ORG,
    sessionId: SESSION,
    reconnect: { baseMs: 1000, maxMs: 60_000, maxAttempts: 3 },
  });
  await session.start();
  return { provider, publisher, session };
}

const status = (id: string, code: number) => ({
  key: { remoteJid: CONTACT_JID, id, fromMe: true },
  update: { status: code },
});

describe('normalização e eventos', () => {
  it('mensagem recebida vira evento normalizado conforme o contrato', async () => {
    const t = await simulated();
    t.provider.simulateIncoming([inbound('M1', 'quero saber o preço', { ts: 1_763_400_000 })]);
    await flush();
    const [ev] = t.publisher.ofType('whatsapp.message.received');
    expect(ev!.payload).toEqual({
      external_message_id: 'M1',
      remote_jid: CONTACT_JID,
      phone_e164: PHONE,
      contact_name: 'Cliente Teste',
      message_type: 'text',
      text: 'quero saber o preço',
      wa_timestamp: new Date(1_763_400_000 * 1000).toISOString(),
    });
    expect(ev!.organization_id).toBe(ORG);
    expect(ev!.idempotency_key).not.toContain(PHONE); // chave não vaza o número
  });

  it('7. mensagens duplicadas: um único evento, com chave e event_id estáveis', async () => {
    const t = await simulated();
    const m = inbound('DUP1', 'oi');
    t.provider.simulateIncoming([m, m]);
    t.provider.simulateIncoming([m]);
    await flush();
    expect(t.publisher.ofType('whatsapp.message.received')).toHaveLength(1);

    // mesmo fato em outro processo (memória perdida) → mesma chave/event_id → dedupe na fila e no backend
    const other = await simulated();
    other.provider.simulateIncoming([m]);
    await flush();
    const a = t.publisher.ofType('whatsapp.message.received')[0]!;
    const b = other.publisher.ofType('whatsapp.message.received')[0]!;
    expect(b.idempotency_key).toBe(a.idempotency_key);
    expect(b.event_id).toBe(a.event_id);
  });

  it('ignora histórico (append), mensagens próprias, grupos e status@broadcast', async () => {
    const t = await simulated();
    t.provider.simulateIncoming([inbound('H1', 'antiga')], 'append');
    t.provider.simulateIncoming([
      inbound('OWN', 'minha', { fromMe: true }),
      inbound('G1', 'grupo', { jid: '120363000000000000@g.us' }),
      inbound('S1', 'status', { jid: 'status@broadcast' }),
    ]);
    await flush();
    expect(t.publisher.ofType('whatsapp.message.received')).toHaveLength(0);
  });

  it('JID @lid: aceito, com telefone nulo quando desconhecido', async () => {
    const t = await simulated();
    t.provider.simulateIncoming([inbound('L1', 'oi', { jid: '123456789012345@lid' })]);
    await flush();
    expect(t.publisher.ofType('whatsapp.message.received')[0]!.payload.phone_e164).toBeNull();
  });

  it('8. eventos fora de ordem: status nunca regride; mensagem antiga mantém o próprio horário', async () => {
    const t = await simulated();
    // READ chega antes de DELIVERED e SENT
    t.provider.simulateStatus([status('OUT1', 4), status('OUT1', 3), status('OUT1', 2), status('OUT1', 4)]);
    await flush();
    let seq = t.publisher.ofType('whatsapp.message.status.updated').map((e) => e.payload.status);
    expect(seq).toEqual(['READ']);
    // em ordem: SENT → DELIVERED → READ → PLAYED; FAILED depois de entregue é ignorado
    t.provider.simulateStatus([status('OUT2', 2), status('OUT2', 3), status('OUT2', 0), status('OUT2', 4), status('OUT2', 5)]);
    await flush();
    seq = t.publisher
      .ofType('whatsapp.message.status.updated')
      .filter((e) => e.payload.external_message_id === 'OUT2')
      .map((e) => e.payload.status);
    expect(seq).toEqual(['SENT', 'DELIVERED', 'READ', 'PLAYED']);
    // FAILED antes de entregar é publicado
    t.provider.simulateStatus([status('OUT3', 2), status('OUT3', 0)]);
    await flush();
    expect(t.publisher.ofType('whatsapp.message.status.updated').at(-1)!.payload.status).toBe('FAILED');

    // mensagem mais nova chega antes da antiga: as duas são publicadas, cada uma com seu wa_timestamp
    t.provider.simulateIncoming([inbound('NEW', 'b', { ts: 1_763_400_100 })]);
    t.provider.simulateIncoming([inbound('OLD', 'a', { ts: 1_763_400_000 })]);
    await flush();
    const rcv = t.publisher.ofType('whatsapp.message.received');
    expect(rcv.map((e) => e.payload.external_message_id)).toEqual(['NEW', 'OLD']);
    expect(rcv[1]!.occurred_at < rcv[0]!.occurred_at).toBe(true);
  });
});

describe('13. outbox: backend/Redis indisponível', () => {
  const ev = (id: string) =>
    buildEvent({
      type: 'whatsapp.message.received',
      organizationId: ORG,
      sessionId: SESSION,
      idempotencyKey: `wa.rcv.${SESSION}.${id}`,
      occurredAt: new Date(),
      payload: {
        external_message_id: id,
        remote_jid: CONTACT_JID,
        phone_e164: PHONE,
        contact_name: null,
        message_type: 'text',
        text: 'x',
        wa_timestamp: new Date().toISOString(),
      },
    });

  it('guarda em disco, retenta com backoff e entrega quando o Redis volta', async () => {
    const dir = await tmp();
    const { logger } = captureLogger();
    const transport = new FakeTransport();
    transport.failing = true;
    const timers: { fn: () => void; ms: number }[] = [];
    const pub = new OutboxPublisher(
      transport,
      new EncryptedFileStore(join(dir, 'outbox'), key32()),
      logger,
      { publishTimeoutMs: 200, retryBaseMs: 1000, retryMaxMs: 30_000 },
      { setTimeout: (fn, ms) => timers.push({ fn, ms }), clearTimeout: () => undefined },
    );
    await pub.publish(ev('A'));
    await pub.publish(ev('B'));
    expect(pub.pending()).toBe(2);
    expect(pub.isHealthy()).toBe(false);
    expect(timers.map((t) => t.ms)).toEqual([1000]);

    timers.shift()!.fn(); // ainda fora
    await flush();
    expect(timers.map((t) => t.ms)).toEqual([4000]); // 3ª tentativa falha: 1s → 2s → 4s

    transport.failing = false;
    timers.shift()!.fn();
    await vi_wait(() => pub.pending() === 0);
    expect(transport.published.map((e) => e.payload)).toMatchObject([
      { external_message_id: 'A' },
      { external_message_id: 'B' },
    ]);
    expect(pub.isHealthy()).toBe(true);
  });

  it('reinício com Redis fora: eventos pendentes sobrevivem (cifrados) e são reenviados', async () => {
    const dir = await tmp();
    const { logger } = captureLogger();
    const store = () => new EncryptedFileStore(join(dir, 'outbox'), key32());
    const down = new FakeTransport();
    down.failing = true;
    const p1 = new OutboxPublisher(down, store(), logger, undefined, {
      setTimeout: () => 0,
      clearTimeout: () => undefined,
    });
    await p1.publish(ev('PERSISTED'));

    const { readdir, readFile } = await import('node:fs/promises');
    const files = await readdir(join(dir, 'outbox'));
    expect(files).toHaveLength(1);
    expect((await readFile(join(dir, 'outbox', files[0]!))).toString('latin1')).not.toContain(PHONE);

    const up = new FakeTransport();
    const p2 = new OutboxPublisher(up, store(), logger);
    await p2.start();
    expect(up.published.map((e) => e.payload)).toMatchObject([{ external_message_id: 'PERSISTED' }]);
    expect(await readdir(join(dir, 'outbox'))).toHaveLength(0);
  });

  it('registro ilegível no outbox (chave trocada) não derruba o start', async () => {
    const dir = await tmp();
    const { logger, text } = captureLogger();
    const down = new FakeTransport();
    down.failing = true;
    const old = new OutboxPublisher(down, new EncryptedFileStore(join(dir, 'outbox'), Buffer.alloc(32, 1)), logger, undefined, {
      setTimeout: () => 0,
      clearTimeout: () => undefined,
    });
    await old.publish(ev('OLDKEY'));
    const up = new FakeTransport();
    const p = new OutboxPublisher(up, new EncryptedFileStore(join(dir, 'outbox'), key32()), logger);
    await expect(p.start()).resolves.toBeUndefined();
    expect(up.published).toHaveLength(0);
    expect(text()).toContain('outbox records unreadable');
  });

  it('publish pendurado (ioredis sem resposta) cai no timeout e fica no outbox', async () => {
    const dir = await tmp();
    const { logger } = captureLogger();
    const hanging = { publish: () => new Promise<void>(() => undefined), isReady: () => true, close: async () => {} };
    const pub = new OutboxPublisher(hanging, new EncryptedFileStore(join(dir, 'outbox'), key32()), logger, {
      publishTimeoutMs: 20,
      retryBaseMs: 1000,
      retryMaxMs: 1000,
    }, { setTimeout: () => 0, clearTimeout: () => undefined });
    await pub.publish(ev('HANG'));
    expect(pub.pending()).toBe(1);
  });
});

async function vi_wait(cond: () => boolean) {
  // Limite por tempo, não por ticks: o outbox faz I/O real em disco, que demora mais com a máquina ocupada.
  const end = Date.now() + 5000;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 5));
  expect(cond()).toBe(true);
}
