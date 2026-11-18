import { ConfigError, loadConfig } from './config.js';
import { createGateway } from './gateway.js';
import { createLogger } from './logger.js';

const bootLogger = createLogger(process.env.LOG_LEVEL ?? 'info');

let config;
try {
  config = loadConfig(process.env);
} catch (err) {
  bootLogger.fatal({ reason: err instanceof ConfigError ? err.message : 'unknown' }, 'refusing to start');
  process.exit(1);
}

const logger = createLogger(config.logLevel);
const gateway = await createGateway(config, logger);
await gateway.start();
gateway.http.listen(config.port, config.host, () => {
  logger.info({ mode: config.mode, host: config.host, port: config.port }, 'whatsapp gateway listening');
});

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'shutting down');
    gateway.stop().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
}
