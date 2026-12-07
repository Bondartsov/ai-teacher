/**
 * Тестовая конфигурация vitest.
 *
 * Алиасы повторяют алиасы сборки: `@skill-tree/shared` — исходники общего
 * контракта, `@` — исходники веб-клиента. Большинство тестов лежит вне `src/`
 * и не попадает в рабочую сборку; компонентные smoke-тесты живут рядом с
 * компонентами (`web/src/**`).
 *
 * По умолчанию окружение `node`. Компонентные тесты (`*.test.tsx`) объявляют
 * `// @vitest-environment jsdom` docblock'ом в начале файла: в vitest 5 опции
 * `environmentMatchGlobs` больше нет, а docblock — поддерживаемый способ
 * (парсер `detectCodeBlock` в vitest).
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
    include: ['{shared,server,web}/**/*.test.{ts,tsx}'],
    testTimeout: 20_000,
  },
});
