import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC emite os metadados de decorator que o Nest usa para injeção (esbuild não emite).
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['src/**/*.spec.ts'],
    exclude: ['node_modules', 'dist', 'gateways/**'],
  },
});
