/**
 * Интеграционные тесты API на in-memory SQLite.
 *
 * Поднимаем настоящее Fastify-приложение через `buildApp`, но не слушаем порт:
 * все запросы идут через `app.inject`. Каждый тест получает свежую БД `:memory:`.
 * Продуктовые исходники и data/*.db не затрагиваются.
 */

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BranchStatus, Quiz } from '@skill-tree/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type AppContext } from '../src/app';
import type { Config } from '../src/config';
import { openStore, type BranchInput, type NodeInput, type Store } from '../src/db';
import { setLogLevel } from '../src/logger';
import { registerAndLogin } from './helpers/auth';

const ADMIN_HEADERS = { 'x-admin-token': 'integration-test-token' };

const QUIZ: Quiz[] = [
  { id: 'q1', type: 'single', q: 'Вопрос?', options: ['да', 'нет'], answer: 0 },
];

function makeConfig(): Config {
  return {
    repoRoot: process.cwd(),
    nodeEnv: 'test',
    port: 0,
    host: '127.0.0.1',
    adminToken: 'integration-test-token',
    dbFile: ':memory:',
    // Заведомо несуществующий путь: статический фронтенд в тесте не нужен.
    webDist: join(tmpdir(), `ai-teacher-test-no-dist-${process.pid}`),
    logLevel: 'silent',
    quizPassThreshold: 80,
    warnings: [],
  };
}

function makeBranch(id: string, status: BranchStatus, positionX = 0): BranchInput {
  return {
    id,
    title: id,
    icon: '',
    color: '#e8b15c',
    description: null,
    positionX,
    positionY: 0,
    requiredLevel: 1,
    status,
    sortOrder: 0,
  };
}

function makeNode(
  id: string,
  branchId: string,
  status: BranchStatus,
  positionX = 0,
  overrides: Partial<NodeInput> = {},
): NodeInput {
  return {
    id,
    branchId,
    title: id,
    summary: null,
    contentMd: 'Теория',
    practiceMd: '',
    resourcesMd: '',
    tier: 1,
    xp: 100,
    requires: [],
    requiredLevel: 1,
    positionX,
    positionY: 0,
    status,
    sortOrder: 0,
    achievementId: null,
    quiz: QUIZ,
    ...overrides,
  };
}

let app: FastifyInstance;
let store: Store;
let cookie: string;

beforeEach(async () => {
  setLogLevel('silent');
  const config = makeConfig();
  store = openStore(config);
  const ctx: AppContext = { config, store };
  app = await buildApp(ctx);
  // Публичные API-роуты закрыты gate'ом (волна 2): тестам нужна сессия.
  cookie = (await registerAndLogin(app, 'api-user')).cookie;
});

afterEach(async () => {
  await app.close();
  store.close();
});

describe('health', () => {
  it('отдаёт состояние БД и счётчики', async () => {
    store.upsertBranch(makeBranch('br', 'published'));
    store.upsertNode(makeNode('n1', 'br', 'published'));

    const response = await app.inject({ method: 'GET', url: '/api/health' });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body).toMatchObject({ ok: true, name: 'ai-teacher-server', version: '0.1.0' });
    expect(body.counts).toEqual({ branches: 1, nodes: 1, achievements: 0, progress: 0 });
    expect(['better-sqlite3', 'node:sqlite']).toContain(body.db.driver);
    // x-request-id и security-заголовки выставляются всем ответам.
    expect(response.headers['x-request-id']).toEqual(expect.any(String));
    expect(response.headers['content-security-policy']).toContain("default-src 'self'");
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('DENY');
  });
});

describe('видимость дерева (F-04)', () => {
  it('пересекает фильтр по статусу узла и статусу ветви', async () => {
    store.upsertBranch(makeBranch('br-pub', 'published', 1));
    store.upsertBranch(makeBranch('br-draft', 'draft', 2));
    store.upsertBranch(makeBranch('br-soon', 'soon', 3));

    store.upsertNode(makeNode('n-pub', 'br-pub', 'published', 1));
    store.upsertNode(makeNode('n-in-draft', 'br-draft', 'published', 2));
    store.upsertNode(makeNode('n-draft', 'br-pub', 'draft', 3));
    store.upsertNode(makeNode('n-soon', 'br-soon', 'soon', 4));

    store.upsertAchievement({
      id: 'a-hidden',
      title: 'Секрет',
      description: null,
      icon: null,
      conditionJson: '{}',
      hidden: 1,
    });
    store.upsertAchievement({
      id: 'a-visible',
      title: 'Открытое',
      description: null,
      icon: null,
      conditionJson: '{}',
      hidden: 0,
    });

    const response = await app.inject({
      method: 'GET',
      url: '/api/tree',
      headers: { cookie },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();

    expect(body.nodes.map((node: { id: string }) => node.id)).toEqual(['n-pub']);
    expect(body.nodes[0]).not.toHaveProperty('contentMd');
    expect(body.branches.map((branch: { id: string }) => branch.id)).toEqual(['br-pub', 'br-soon']);
    expect(body.achievements.map((item: { id: string }) => item.id)).toEqual(['a-visible']);
    // Q3: порог сдачи квиза отдаётся публичному клиенту.
    expect(body.quizPassThreshold).toBe(80);
  });
});

describe('админская авторизация', () => {
  it('отдаёт 401 без токена на приватных маршрутах', async () => {
    for (const url of ['/api/tree/full', '/api/admin/branches', '/api/admin/export']) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode).toBe(401);
      expect(response.json().error.code).toBe('unauthorized');
    }
  });

  it('пропускает запрос с корректным токеном', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/admin/branches',
      headers: ADMIN_HEADERS,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ branches: [] });
  });
});

describe('guard публикации узла (F-09)', () => {
  beforeEach(() => {
    store.upsertBranch(makeBranch('br', 'published'));
  });

  it('запрещает публикацию без теории', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/admin/nodes',
      headers: ADMIN_HEADERS,
      payload: makeNode('n1', 'br', 'published', 1, { contentMd: '   ' }),
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('publish_incomplete');
  });

  it('запрещает публикацию без квиза', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/admin/nodes',
      headers: ADMIN_HEADERS,
      payload: makeNode('n1', 'br', 'published', 1, { quiz: [] }),
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('publish_incomplete');
  });

  it('разрешает черновик с пустой теорией', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/admin/nodes',
      headers: ADMIN_HEADERS,
      payload: makeNode('n1', 'br', 'draft', 1, { contentMd: '', quiz: [] }),
    });
    expect(response.statusCode).toBe(201);
  });
});

describe('rate-limit админ-роутов (F-08)', () => {
  it('отдаёт 429 после 60 запросов в минуту', async () => {
    const statuses: number[] = [];
    for (let index = 0; index < 61; index += 1) {
      const response = await app.inject({
        method: 'GET',
        // Роут БЕЗ собственного config.rateLimit — проверяем именно scope-хук.
        url: '/api/admin/branches',
        headers: ADMIN_HEADERS,
      });
      statuses.push(response.statusCode);
    }
    expect(statuses.slice(0, 60).every((status) => status === 200)).toBe(true);
    expect(statuses[60]).toBe(429);
  });
});

describe('ETag страницы узла (T5.3)', () => {
  beforeEach(() => {
    store.upsertBranch(makeBranch('br', 'published'));
    store.upsertNode(makeNode('n1', 'br', 'published'));
  });

  it('ETag от version, 304 по If-None-Match и новый ETag после PATCH', async () => {
    const first = await app.inject({
      method: 'GET',
      url: '/api/node/n1',
      headers: { cookie },
    });
    expect(first.statusCode).toBe(200);
    const etag = first.headers.etag;
    expect(etag).toBe('"node-n1-1"');
    expect(first.headers['cache-control']).toBe('no-cache');

    const notModified = await app.inject({
      method: 'GET',
      url: '/api/node/n1',
      headers: { cookie, 'if-none-match': etag ?? '' },
    });
    expect(notModified.statusCode).toBe(304);
    expect(notModified.body).toBe('');
    expect(notModified.headers.etag).toBe(etag);

    const patched = await app.inject({
      method: 'PATCH',
      url: '/api/admin/nodes/n1',
      headers: ADMIN_HEADERS,
      payload: { version: 1, title: 'Новый заголовок' },
    });
    expect(patched.statusCode).toBe(200);

    const stale = await app.inject({
      method: 'GET',
      url: '/api/node/n1',
      headers: { cookie, 'if-none-match': etag ?? '' },
    });
    expect(stale.statusCode).toBe(200);
    expect(stale.headers.etag).toBe('"node-n1-2"');
    expect(stale.json().title).toBe('Новый заголовок');
  });
});

describe('импорт в режиме replace (F-07)', () => {
  it('удаляет старые алиасы узлов вместе с деревом', async () => {
    store.upsertBranch(makeBranch('br-old', 'published', 1));
    store.upsertNode(makeNode('n-old', 'br-old', 'published', 1));
    store.insertNodeAlias('stale-id', 'n-old');
    expect(store.getNodeAlias('stale-id')).toBe('n-old');

    const bundle = {
      version: 1,
      exportedAt: new Date().toISOString(),
      branches: [makeBranch('br-new', 'published', 1)],
      nodes: [makeNode('n-new', 'br-new', 'published', 1)],
      achievements: [],
    };
    const response = await app.inject({
      method: 'POST',
      url: '/api/admin/import',
      headers: ADMIN_HEADERS,
      payload: { mode: 'replace', data: bundle },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().mode).toBe('replace');
    expect(store.getNodeAlias('stale-id')).toBeUndefined();
    expect(store.getNode('n-old')).toBeUndefined();
    expect(store.getNode('n-new')).toBeDefined();
  });
});

describe('PATCH узла и оптимистичная блокировка (волна 4)', () => {
  beforeEach(() => {
    store.upsertBranch(makeBranch('br', 'published'));
  });

  async function createNode(): Promise<{ id: string; version: number }> {
    const response = await app.inject({
      method: 'POST',
      url: '/api/admin/nodes',
      headers: ADMIN_HEADERS,
      payload: makeNode('n1', 'br', 'draft'),
    });
    expect(response.statusCode).toBe(201);
    const body = response.json();
    return { id: body.id as string, version: body.version as number };
  }

  it('PATCH(version=1) → OK; повтор с version=1 → 409; PATCH с актуальной версией → OK', async () => {
    const created = await createNode();
    expect(created).toEqual({ id: 'n1', version: 1 });

    const first = await app.inject({
      method: 'PATCH',
      url: '/api/admin/nodes/n1',
      headers: ADMIN_HEADERS,
      payload: { version: 1, title: 'Первая правка' },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({
      id: 'n1',
      title: 'Первая правка',
      version: 2,
      contentMd: 'Теория',
      quiz: QUIZ,
    });

    // Незатронутые поля не перетираются: patch содержит только title.
    expect(store.getNode('n1')?.contentMd).toBe('Теория');

    const stale = await app.inject({
      method: 'PATCH',
      url: '/api/admin/nodes/n1',
      headers: ADMIN_HEADERS,
      payload: { version: 1, title: 'Устаревшая правка' },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error).toMatchObject({ code: 'VERSION_CONFLICT' });
    expect(stale.json().error.details.version).toBe(2);
    expect(typeof stale.json().error.details.updatedAt).toBe('string');
    expect(store.getNode('n1')?.title).toBe('Первая правка');

    const fresh = await app.inject({
      method: 'PATCH',
      url: '/api/admin/nodes/n1',
      headers: ADMIN_HEADERS,
      payload: { version: 2, title: 'Актуальная правка' },
    });
    expect(fresh.statusCode).toBe(200);
    expect(fresh.json()).toMatchObject({ title: 'Актуальная правка', version: 3 });
    expect(store.getNode('n1')?.version).toBe(3);

    const listed = await app.inject({
      method: 'GET',
      url: '/api/admin/nodes',
      headers: ADMIN_HEADERS,
    });
    expect(listed.json().nodes[0]).toMatchObject({ id: 'n1', version: 3 });
  });

  it('отвергает PATCH без полей и без версии; 404 на неизвестный узел', async () => {
    await createNode();

    const noFields = await app.inject({
      method: 'PATCH',
      url: '/api/admin/nodes/n1',
      headers: ADMIN_HEADERS,
      payload: { version: 1 },
    });
    expect(noFields.statusCode).toBe(400);
    expect(noFields.json().error.code).toBe('validation_failed');

    const noVersion = await app.inject({
      method: 'PATCH',
      url: '/api/admin/nodes/n1',
      headers: ADMIN_HEADERS,
      payload: { title: 'Без версии' },
    });
    expect(noVersion.statusCode).toBe(400);

    const extraField = await app.inject({
      method: 'PATCH',
      url: '/api/admin/nodes/n1',
      headers: ADMIN_HEADERS,
      payload: { version: 1, title: 'С лишним полем', unexpected: true },
    });
    expect(extraField.statusCode).toBe(400);
    expect(extraField.json().error.code).toBe('validation_failed');

    const unknown = await app.inject({
      method: 'PATCH',
      url: '/api/admin/nodes/nope',
      headers: ADMIN_HEADERS,
      payload: { version: 1, title: 'Нет узла' },
    });
    expect(unknown.statusCode).toBe(404);
  });

  it('PUT остаётся совместимым: полная замена без версии и инкремент в БД', async () => {
    await createNode();

    const response = await app.inject({
      method: 'PUT',
      url: '/api/admin/nodes/n1',
      headers: ADMIN_HEADERS,
      payload: makeNode('n1', 'br', 'draft', 0, { title: 'PUT без версии' }),
    });
    expect(response.statusCode).toBe(200);
    expect(store.getNode('n1')).toMatchObject({ title: 'PUT без версии', version: 2 });
  });
});
