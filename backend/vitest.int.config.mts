import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['test/**/*.int.ts'],
    exclude: ['node_modules', 'dist', 'gateways/**'],
    globalSetup: ['test/global-setup.ts'],
    env: { LOG_LEVEL: 'error' },
    // Um banco por execução: arquivos em série evitam disputa de estado.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
    // @fareja/database é CJS compilado com Prisma: carregar pelo Node, sem transformar.
    server: { deps: { external: [/@fareja\/database/, /generated\/prisma/] } },
  },
});
