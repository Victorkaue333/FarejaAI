/**
 * Guarda de segurança: migrate dev, reset e testes só rodam contra banco local descartável.
 * Lê apenas TEST_DATABASE_URL (nunca DATABASE_URL) e recusa host que não seja loopback.
 */
import * as path from 'node:path';

import * as dotenv from 'dotenv';

dotenv.config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function requireLocalTestUrl(): string {
  const raw = process.env.TEST_DATABASE_URL;
  if (!raw) {
    throw new Error('TEST_DATABASE_URL não definida. Aponte para um Postgres local descartável (ver .env.example).');
  }
  const host = new URL(raw).hostname;
  if (!LOOPBACK.has(host)) {
    throw new Error(`TEST_DATABASE_URL aponta para "${host}". Só banco local descartável (localhost/127.0.0.1) é permitido.`);
  }
  return raw;
}
