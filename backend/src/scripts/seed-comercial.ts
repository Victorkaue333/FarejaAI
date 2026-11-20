/**
 * Carga do material comercial do dono (FR-ADMIN-005, só desenvolvimento): grava docs/comercial/catalogo-fareja.json
 * no catálogo da organização do DEV_OWNER_EMAIL (mesma validação e serviço do PUT /v1/settings/commercial-catalog)
 * e envia pacotes.md e abordagem.md à base de conhecimento (mesmo serviço do POST /v1/knowledge/documents).
 * Idempotente: conteúdo igual não gera revisão nem versão nova; versão ainda não indexada é reindexada.
 *
 *   pnpm --dir backend run seed:comercial        (ou, na raiz, pnpm run seed:comercial)
 */
import 'reflect-metadata';

import { readFileSync } from 'node:fs';
import * as path from 'node:path';

import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { APP_CONFIG, type AppConfig, ConfigModule } from '../config/env';
import { InfraModule, PRISMA, type Db } from '../infra/infra.module';
import { AiClientModule } from '../modules/ai-gateway/ai.module';
import { AuditModule } from '../modules/audit/audit.module';
import type { Actor } from '../modules/auth/auth.decorators';
import { CommercialCatalogV2Z } from '../modules/conversations/commercial-guardrails';
import { CreateBody, KnowledgeService } from '../modules/knowledge/knowledge.module';
import { CommercialCatalogService } from '../modules/settings/commercial-catalog.module';

export const COMERCIAL_DIR = path.resolve(__dirname, '..', '..', '..', 'docs', 'comercial');

/** Documentos comerciais: coleções permitidas (nunca as reservadas agent_policies/sales_playbooks). */
export const COMERCIAL_DOCS = [
  { file: 'pacotes.md', document_key: 'comercial-pacotes', kind: 'SERVICE', collection: 'business_knowledge' },
  { file: 'abordagem.md', document_key: 'comercial-abordagem', kind: 'PLAYBOOK', collection: 'niche_arguments' },
] as const;

const stable = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(stable).join(',')}]`
    : v && typeof v === 'object'
      ? `{${Object.entries(v)
          .filter(([k, x]) => x !== undefined && k !== 'revision')
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, x]) => `${JSON.stringify(k)}:${stable(x)}`)
          .join(',')}}`
      : JSON.stringify(v);

export async function seedComercial(
  deps: { db: Db; catalog: CommercialCatalogService; knowledge: KnowledgeService },
  actor: Actor,
  dir = COMERCIAL_DIR,
) {
  const out: string[] = [];
  const parsed = CommercialCatalogV2Z.parse(JSON.parse(readFileSync(path.join(dir, 'catalogo-fareja.json'), 'utf8')));
  const current = await deps.catalog.get(actor);
  if (stable(current) === stable({ ...parsed, version: 2 }))
    out.push(`catálogo: inalterado (revisão ${current.revision})`);
  else out.push(`catálogo: gravado (revisão ${(await deps.catalog.put(actor, parsed)).revision})`);

  for (const d of COMERCIAL_DOCS) {
    const text = readFileSync(path.join(dir, d.file), 'utf8');
    const title = (/^#\s+(.+)$/m.exec(text)?.[1] ?? d.file).trim().slice(0, 200);
    const body = CreateBody.parse({
      document_key: d.document_key,
      kind: d.kind,
      title,
      body: text,
      collection: d.collection,
    });
    const last = await deps.db.knowledgeDocument.findFirst({
      where: { organizationId: actor.organizationId, documentKey: d.document_key },
      orderBy: { version: 'desc' },
    });
    if (last && last.body === body.body && last.title === body.title && last.kind === body.kind) {
      if (last.indexStatus === 'INDEXED') out.push(`${d.file}: inalterado (versão ${last.version}, indexado)`);
      else {
        const r = await deps.knowledge.index(last, d.collection);
        out.push(`${d.file}: inalterado (versão ${last.version}), reindexação → ${r.indexStatus}`);
      }
      continue;
    }
    const doc = await deps.knowledge.create(actor, body);
    out.push(`${d.file}: versão ${doc.version} gravada, indexação → ${doc.index_status}`);
  }
  return out;
}

@Module({
  imports: [ConfigModule, InfraModule, AuditModule, AiClientModule],
  providers: [CommercialCatalogService, KnowledgeService],
})
class SeedComercialModule {}

async function main() {
  const app = await NestFactory.createApplicationContext(SeedComercialModule, { logger: ['error'] });
  try {
    const config = app.get<AppConfig>(APP_CONFIG);
    if (config.NODE_ENV === 'production') throw new Error('seed:comercial é só para desenvolvimento.');
    if (!config.DEV_OWNER_EMAIL) throw new Error('Defina DEV_OWNER_EMAIL no .env (dono de desenvolvimento).');
    const db = app.get<Db>(PRISMA);
    const user = await db.user.findUnique({ where: { email: config.DEV_OWNER_EMAIL.toLowerCase() } });
    const membership =
      user && (await db.membership.findFirst({ where: { userId: user.id }, orderBy: { createdAt: 'asc' } }));
    if (!user || !membership)
      throw new Error(
        'Owner de desenvolvimento sem organização: suba o backend uma vez (pnpm dev:backend) para criá-lo.',
      );
    const actor: Actor = {
      userId: user.id,
      sessionId: 'seed-comercial',
      organizationId: membership.organizationId,
      role: 'owner',
    };
    const lines = await seedComercial(
      { db, catalog: app.get(CommercialCatalogService), knowledge: app.get(KnowledgeService) },
      actor,
    );
    for (const l of lines)
      process.stdout.write(`seed:comercial ${l}
`);
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  main().catch((err: Error) => {
    process.stderr.write(`seed:comercial falhou: ${err.message}
`);
    process.exit(1);
  });
}
