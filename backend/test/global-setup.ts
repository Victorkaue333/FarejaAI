/**
 * test:int — cria um banco novo no Postgres descartável de TEST_DATABASE_URL (só localhost), aplica as
 * migrations de database/ (`prisma migrate deploy`) e remove o banco no fim. Redis: TEST_REDIS_URL.
 *
 *   docker run --rm -d --name fareja-be-it-pg -e POSTGRES_PASSWORD=test -p 127.0.0.1:55433:5432 postgres:17.12-alpine
 *   docker run --rm -d --name fareja-be-it-redis -p 127.0.0.1:56380:6379 redis:8.8-alpine
 *   TEST_DATABASE_URL=postgresql://postgres:test@127.0.0.1:55433/postgres TEST_REDIS_URL=redis://127.0.0.1:56380/0 pnpm test:int
 */
import { spawnSync } from 'node:child_process';
import * as path from 'node:path';

import { createPrismaClient } from '@fareja/database';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
    redisUrl: string;
  }
}

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

export default async function setup(project: TestProject) {
  const raw = process.env.TEST_DATABASE_URL;
  const redisUrl = process.env.TEST_REDIS_URL;
  if (!raw || !redisUrl)
    throw new Error('Defina TEST_DATABASE_URL e TEST_REDIS_URL (containers descartáveis, ver test/global-setup.ts).');
  const server = new URL(raw);
  if (!LOCAL.has(server.hostname) || !LOCAL.has(new URL(redisUrl).hostname))
    throw new Error('test:int só roda contra localhost.');

  const admin = createPrismaClient(Object.assign(new URL(server), { pathname: '/postgres' }).toString());
  const dbName = `fareja_be_it_${Date.now()}_${process.pid}`;
  await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
  const testUrl = Object.assign(new URL(server), { pathname: `/${dbName}` }).toString();

  const databaseDir = path.join(__dirname, '..', '..', 'database');
  const deploy = spawnSync(
    process.execPath,
    [path.join(databaseDir, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'],
    {
      cwd: databaseDir,
      env: { ...process.env, DATABASE_URL: testUrl },
      encoding: 'utf8',
    },
  );
  if (deploy.status !== 0) throw new Error(`migrate deploy falhou:\n${deploy.stdout}\n${deploy.stderr}`);

  project.provide('databaseUrl', testUrl);
  project.provide('redisUrl', redisUrl);

  return async () => {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.$disconnect();
  };
}
