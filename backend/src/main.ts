import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { logger } from './common/logger';
import { DevBootstrap } from './modules/auth/auth.controller';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger, bufferLogs: true });
  const config = configureApp(app);
  await app.get(DevBootstrap).run();
  await app.listen(config.PORT, '0.0.0.0');
  logger.event('info', 'api_listening', { port: config.PORT, env: config.NODE_ENV });
}

bootstrap().catch((err: Error) => {
  logger.event('error', 'api_boot_failed', { error: err.message });
  process.exit(1);
});
