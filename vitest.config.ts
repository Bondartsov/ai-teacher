/**
 * Тестовая конфигурация vitest.
 *
 * Алиасы повторяют алиасы сборки: `@skill-tree/shared` — исходники общего
 * контракта, `@` — исходники веб-клиента. Тесты лежат вне `src/`, поэтому не
 * попадают в рабочую сборку и в typecheck воркспейсов.
 */

import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@skill-tree/shared': fileURLToPath(new URL('./shared/src/index.ts', import.meta.url)),
      '@': fileURLToPath(new URL('./web/src', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['{shared,server,web}/**/*.test.ts'],
    testTimeout: 20_000,
  },
});
