/**
 * Roda a CLI do Prisma com DATABASE_URL = TEST_DATABASE_URL validada como local.
 * Uso: tsx scripts/prisma-local.ts migrate dev [--name x]
 */
import { spawnSync } from 'node:child_process';
import * as path from 'node:path';

import { requireLocalTestUrl } from './local-db';

const url = requireLocalTestUrl();
// node + caminho do CLI: no Windows o spawn do binário .CMD do pnpm falha sem shell.
const cli = path.join(__dirname, '..', 'node_modules', 'prisma', 'build', 'index.js');
const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: url },
});
process.exit(result.status ?? 1);
