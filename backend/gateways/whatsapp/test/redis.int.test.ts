// Integração com Redis real (ex.: docker run --rm -p 127.0.0.1:6390:6379 redis:8.8-alpine).
// Rodar com WA_TEST_REDIS_URL=redis://127.0.0.1:6390/15 pnpm test:int. Sem a variável, é pulado.
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, describe, expect, it } from 'vitest';
import { BullMqTransport, buildEvent } from '../src/publisher.js';
import { RedisReplayGuard } from '../src/send/authorization.js';
import { CONTACT_JID, ORG, PHONE, SESSION } from './helpers.js';

const url = process.env.WA_TEST_REDIS_URL;

describe.skipIf(!url)('Redis real', () => {
  const redis = new Redis(url ?? 'redis://127.0.0.1:1', { maxRetriesPerRequest: null });
  const queueName = `whatsapp-events-test-${Date.now()}`;
  const queue = new Queue(queueName, { connection: redis });
  afterAll(async () => {
    await queue.obliterate({ force: true });
    await queue.close();
    redis.disconnect();
  });

  it('BullMQ: mesmo idempotency_key (jobId) não duplica o job', async () => {
    const transport = new BullMqTransport(queue, () => redis.status === 'ready');
    const event = buildEvent({
      type: 'whatsapp.message.received',
      organizationId: ORG,
      sessionId: SESSION,
      idempotencyKey: `wa.rcv.${SESSION}.0123456789abcdef0123456789abcdef`,
      occurredAt: new Date(),
      payload: {
        external_message_id: 'INT1',
        remote_jid: CONTACT_JID,
        phone_e164: PHONE,
        contact_name: null,
        message_type: 'text',
        text: 'oi',
        wa_timestamp: new Date().toISOString(),
      },
    });
    await transport.publish(event);
    await transport.publish(event);
    expect(await queue.getJobCountByTypes('waiting')).toBe(1);
    const job = await queue.getJob(event.idempotency_key);
    expect(job?.data).toEqual(event);
    expect(transport.isReady()).toBe(true);
  });

  it('replay guard: SET NX EX aceita só o primeiro uso', async () => {
    const guard = new RedisReplayGuard(redis, `${SESSION}-${Date.now()}`);
    const id = crypto.randomUUID();
    expect(await guard.consume(id, 60)).toBe(true);
    expect(await guard.consume(id, 60)).toBe(false);
  });
});
