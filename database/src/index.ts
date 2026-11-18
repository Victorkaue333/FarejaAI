/**
 * Ponto de entrada de @fareja/database: cliente Prisma pronto (adapter-pg) + tipos e enums gerados.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import type { PoolConfig } from 'pg';

import { PrismaClient } from './generated/prisma/client';

export * from './generated/prisma/client';

/**
 * Cria o PrismaClient conectado via @prisma/adapter-pg.
 * Aceita a URL ou um PoolConfig (ex.: `ssl` com CA própria). Um `pg.Pool` pronto não é aceito:
 * sob `link:` o `pg` do backend é outra cópia e o adapter não o reconhece.
 * Quem chama é responsável por `$disconnect()` no shutdown.
 */
export function createPrismaClient(connection: string | PoolConfig): PrismaClient {
  if (!connection) throw new Error('createPrismaClient: databaseUrl vazia.');
  const config = typeof connection === 'string' ? { connectionString: connection } : connection;
  return new PrismaClient({ adapter: new PrismaPg(config) });
}
