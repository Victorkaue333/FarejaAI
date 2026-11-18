import { defineConfig } from 'vitest/config';

// Integração contra Redis real (container local). Nunca toca o WhatsApp.
export default defineConfig({
  test: {
    include: ['test/**/*.int.test.ts'],
    environment: 'node',
    testTimeout: 20_000,
  },
});
