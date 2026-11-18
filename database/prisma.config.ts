/**
 * Configuração da CLI do Prisma 7 (validate, generate, migrate, seed).
 *
 * A aplicação não usa este arquivo: ela conecta pelo adapter-pg em src/index.ts.
 * `prisma generate` e `prisma validate` rodam sem DATABASE_URL (só migrate/seed precisam dela).
 */
import * as path from 'node:path';

import * as dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';

// database/.env primeiro; o .env da raiz (compose) como alternativa. Variável já exportada vence.
dotenv.config({ path: [path.join(__dirname, '.env'), path.join(__dirname, '..', '.env')], quiet: true });

export default defineConfig({
  schema: path.join(__dirname, 'prisma', 'schema.prisma'),
  migrations: {
    path: path.join(__dirname, 'prisma', 'migrations'),
    seed: 'tsx seeds/seed.ts',
  },
  datasource: {
    // env() do Prisma 7.10.1 falha já no load sem a variável; process.env deixa generate/validate rodarem sem URL.
    url: process.env.DATABASE_URL,
  },
});
