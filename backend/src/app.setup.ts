import { type INestApplication, RequestMethod } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import type { Express } from 'express';

import { ProblemDetailsFilter } from './common/errors';
import { APP_CONFIG, type AppConfig } from './config/env';

/** Rotas internas (rede Docker) fora do prefixo público /v1 e do OpenAPI público. */
export const INTERNAL_ROUTES = [{ path: 'internal/*path', method: RequestMethod.ALL }];

/** Configuração HTTP comum a main.ts e aos testes de integração. */
export function configureApp(app: INestApplication) {
  const config = app.get<AppConfig>(APP_CONFIG);
  const express = app.getHttpAdapter().getInstance() as Express;
  express.disable('x-powered-by');
  app.setGlobalPrefix('v1', { exclude: INTERNAL_ROUTES });
  app.use(cookieParser());
  app.enableCors({
    origin: config.WEB_ORIGIN,
    credentials: true,
    allowedHeaders: ['content-type', 'idempotency-key', 'x-request-id', 'x-requested-with'],
    exposedHeaders: ['x-request-id', 'idempotent-replayed', 'retry-after'],
  });
  app.useGlobalFilters(new ProblemDetailsFilter());
  app.enableShutdownHooks();

  if (config.isDevLike) {
    // OpenAPI gerado só fora de produção: GET /v1/docs-json.
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Fareja.AI — Backend API')
        .setVersion('1.0.0')
        .addCookieAuth('fareja_session')
        .build(),
    );
    SwaggerModule.setup('v1/docs', app, doc, { jsonDocumentUrl: 'v1/docs-json', ui: false });
  }
  return config;
}
