import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { createPrismaClient, type PrismaClient } from '../src/index';
import { SEED_IDS, seed } from '../seeds/seed';

let db: PrismaClient;

beforeAll(() => {
  db = createPrismaClient(inject('databaseUrl'));
});
afterAll(async () => {
  await db.$disconnect();
});

describe('seed fictício', () => {
  it('roda duas vezes sem erro e sem duplicar', async () => {
    await seed(db);
    const snapshot = async () => ({
      companies: await db.company.count({ where: { organizationId: SEED_IDS.ORG } }),
      leads: await db.lead.count({ where: { organizationId: SEED_IDS.ORG } }),
      messages: await db.message.count({ where: { organizationId: SEED_IDS.ORG } }),
      history: await db.stageHistory.count({ where: { organizationId: SEED_IDS.ORG } }),
      members: await db.membership.count({ where: { organizationId: SEED_IDS.ORG } }),
    });
    const first = await snapshot();
    await seed(db);
    expect(await snapshot()).toEqual(first);
    expect(first).toEqual({ companies: 2, leads: 1, messages: 1, history: 1, members: 1 });
  });

  it('não contém e-mail fora do domínio reservado .test', async () => {
    const users = await db.user.findMany({ where: { id: SEED_IDS.USER } });
    expect(users.every((u) => u.email.endsWith('.test'))).toBe(true);
  });
});
