/**
 * Массовая правка текстов (T5.1): транзакция, откат и лимит батча (Q9).
 * Тесты поднимают настоящее приложение на :memory: — data/*.db не затрагиваются.
 */

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type AppContext } from '../src/app';
import type { Config } from '../src/config';
import { openStore, type NodeInput, type Store } from '../src/db';
import { setLogLevel } from '../src/logger';

const ADMIN_HEADERS = { 'x-admin-token': 'batch-test-token' };

function makeConfig(): Config {
  return {
    repoRoot: process.cwd(),
    nodeEnv: 'test',
    port: 0,
    host: '127.0.0.1',
    adminToken: 'batch-test-token',
    dbFile: ':memory:',
    webDist: join(tmpdir(), `ai-teacher-batch-no-dist-${process.pid}`),
    logLevel: 'silent',
    quizPassThreshold: 80,
    warnings: [],
  };
}

function makeNode(id: string, title: string): NodeInput {
  return {
    id,
    branchId: 'br',
    title,
    summary: `Описание ${id}`,
    contentMd: `# Теория ${id}`,
    practiceMd: '',
    resourcesMd: '',
    tier: 1,
    xp: 10,
    requires: [],
    requiredLevel: 1,
    positionX: 0,
    positionY: 0,
    status: 'draft',
    sortOrder: 0,
    achievementId: null,
    quiz: [],
  };
}

let app: FastifyInstance;
let store: Store;

beforeEach(async () => {
  setLogLevel('silent');
  const config = makeConfig();
  store = openStore(config);
  app = await buildApp({ config, store } as AppContext);
  store.upsertBranch({
    id: 'br',
    title: 'Ветвь',
    icon: '',
    color: '#e8b15c',
    description: null,
    positionX: 0,
    positionY: 0,
    requiredLevel: 1,
    status: 'published',
    sortOrder: 0,
  });
  store.upsertNode(makeNode('n1', 'Первый'));
  store.upsertNode(makeNode('n2', 'Второй'));
});

afterEach(async () => {
  await app.close();
  store.close();
});

function postBatch(body: unknown) {
  return app.inject({
    method: 'POST',
    url: '/api/admin/nodes/batch-text',
    headers: ADMIN_HEADERS,
    payload: body,
  });
}

describe('batch-text', () => {
  it('dry-run проверяет пачку и не меняет БД (T8.1)', async () => {
    const response = await postBatch({
      dryRun: true,
      items: [
        { id: 'n1', version: 1, fields: { title: 'Черновик' } },
        { id: 'n2', version: 1, fields: { quiz: [] } },
      ],
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      ok: true,
      dryRun: true,
      count: 2,
      preview: [
        { id: 'n1', version: 1, nextVersion: 2, fields: ['title'] },
        { id: 'n2', version: 1, nextVersion: 2, fields: ['quiz'] },
      ],
    });
    // Ни одна строка не записана: версии и тексты прежние.
    expect(store.getNode('n1')).toMatchObject({ title: 'Первый', version: 1 });
    expect(store.getNode('n2')).toMatchObject({ title: 'Второй', version: 1 });
  });

  it('dry-run возвращает конфликт версии, не трогая данные', async () => {
    const response = await postBatch({
      dryRun: true,
      items: [
        { id: 'n1', version: 1, fields: { title: 'Ок' } },
        { id: 'n2', version: 7, fields: { title: 'Конфликт' } },
      ],
    });

    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('VERSION_CONFLICT');
    expect(store.getNode('n1')).toMatchObject({ title: 'Первый', version: 1 });
    expect(store.getNode('n2')).toMatchObject({ title: 'Второй', version: 1 });
  });

  it('применяет пачку: обе версии инкрементируются, незатронутые поля остаются', async () => {
    const response = await postBatch({
      items: [
        { id: 'n1', version: 1, fields: { title: 'Первый (обновлён)', summary: 'Новое описание' } },
        { id: 'n2', version: 1, fields: { contentMd: '# Новая теория' } },
      ],
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ ok: true, count: 2 });
    expect(response.json().updated.map((node: { version: number }) => node.version)).toEqual([2, 2]);
    expect(store.getNode('n1')).toMatchObject({
      title: 'Первый (обновлён)',
      summary: 'Новое описание',
      contentMd: '# Теория n1',
      version: 2,
    });
    expect(store.getNode('n2')).toMatchObject({
      title: 'Второй',
      contentMd: '# Новая теория',
      version: 2,
    });
  });

  it('конфликт версии в одном элементе откатывает всю пачку', async () => {
    // Оба узла уже на версии 2 после успешного прохода.
    const first = await postBatch({
      items: [{ id: 'n1', version: 1, fields: { title: 'Шаг 1' } }],
    });
    expect(first.statusCode).toBe(200);

    const second = await postBatch({
      items: [
        { id: 'n2', version: 1, fields: { title: 'Должен откатиться' } },
        { id: 'n1', version: 1, fields: { title: 'Конфликт' } },
      ],
    });
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe('VERSION_CONFLICT');
    expect(second.json().error.details).toMatchObject({ id: 'n1', version: 2 });

    // Ни один из элементов пачки не применён.
    expect(store.getNode('n1')).toMatchObject({ title: 'Шаг 1', version: 2 });
    expect(store.getNode('n2')).toMatchObject({ title: 'Второй', version: 1 });
  });

  it('отвергает 51 элемент, дубликаты id, пустые поля и лишние ключи', async () => {
    const tooMany = await postBatch({
      items: Array.from({ length: 51 }, (_, index) => ({
        id: index % 2 === 0 ? 'n1' : 'n2',
        version: 1,
        fields: { title: `Заголовок ${index}` },
      })),
    });
    expect(tooMany.statusCode).toBe(400);
    expect(tooMany.json().error.code).toBe('validation_failed');

    const duplicates = await postBatch({
      items: [
        { id: 'n1', version: 1, fields: { title: 'A' } },
        { id: 'n1', version: 1, fields: { title: 'B' } },
      ],
    });
    expect(duplicates.statusCode).toBe(400);
    expect(duplicates.json().error.code).toBe('duplicate_id');

    const noFields = await postBatch({ items: [{ id: 'n1', version: 1, fields: {} }] });
    expect(noFields.statusCode).toBe(400);

    const extraField = await postBatch({
      items: [{ id: 'n1', version: 1, fields: { title: 'A', status: 'published' } }],
    });
    expect(extraField.statusCode).toBe(400);
  });
});
