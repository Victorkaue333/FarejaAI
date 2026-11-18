/**
 * Cria um banco novo e vazio no Postgres local de TEST_DATABASE_URL, aplica as migrations com
 * `prisma migrate deploy` (prova que a migration sobe do zero) e o remove ao final.
 * Só o banco criado por esta execução é removido.
 */
import { spawnSync } from 'node:child_process';
import * as path from 'node:path';

import { Client } from 'pg';
import type { TestProject } from 'vitest/node';

import { requireLocalTestUrl } from '../scripts/local-db';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

export default async function setup(project: TestProject) {
  const serverUrl = new URL(requireLocalTestUrl());
  // Conecta no banco de manutenção "postgres" para criar/remover o banco desta execução.
  const adminUrl = Object.assign(new URL(serverUrl), { pathname: '/postgres' }).toString();
  const dbName = `fareja_it_${Date.now()}_${process.pid}`;
  const testUrl = new URL(serverUrl);
  testUrl.pathname = `/${dbName}`;

  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${dbName}"`);
  await admin.end();

  const cli = path.join(__dirname, '..', 'node_modules', 'prisma', 'build', 'index.js');
  const prisma = (...args: string[]) =>
    spawnSync(process.execPath, [cli, ...args], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, DATABASE_URL: testUrl.toString() },
      encoding: 'utf8',
    });
  const deploy = prisma('migrate', 'deploy');
  if (deploy.status !== 0) throw new Error(`migrate deploy falhou:\n${deploy.stdout}\n${deploy.stderr}`);
  // Drift: schema.prisma alterado sem migration correspondente falha a suíte.
  const diff = prisma('migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--exit-code');
  if (diff.status !== 0) throw new Error(`schema.prisma diverge das migrations (rode pnpm migrate:dev):\n${diff.stdout}\n${diff.stderr}`);

  project.provide('databaseUrl', testUrl.toString());

  return async () => {
    const c = new Client({ connectionString: adminUrl });
    await c.connect();
    await c.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await c.end();
  };
}
