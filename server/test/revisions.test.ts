/**
 * История правок узлов (T6.1–T6.3): ревизии на каждую мутацию, retention 50,
 * откат без стирания истории, 409 при устаревшей версии и идемпотентная
 * миграция на временной копии БД. data/*.db не затрагиваются.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type AppContext } from '../src/app';
import type { Config } from '../src/config';
import { openStore, type NodeInput, type Store } from '../src/db';
import { setLogLevel } from '../src/logger';
import { openSqlite } from '../src/sqlite';

const ADMIN_HEADERS = { 'x-admin-token': 'revisions-test-token' };

function makeConfig(dbFile = ':memory:'): Config {
  return {
    repoRoot: process.cwd(),
    nodeEnv: 'test',
    port: 0,
    host: '127.0.0.1',
    adminToken: 'revisions-test-token',
    dbFile,
    webDist: join(tmpdir(), `ai-teacher-revisions-no-dist-${process.pid}`),
    logLevel: 'silent',
    quizPassThreshold: 80,
    warnings: [],
  };
}

function makeNode(title = 'Начальный', contentMd = '# Теория'): NodeInput {
  return {
    id: 'n1',
    branchId: 'br',
    title,
    summary: null,
    contentMd,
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
});

afterEach(async () => {
  await app.close();
  store.close();
});

async function createNode() {
  const response = await app.inject({
    method: 'POST',
    url: '/api/admin/nodes',
    headers: ADMIN_HEADERS,
    payload: makeNode(),
  });
  expect(response.statusCode).toBe(201);
  return response.json();
}

async function revisions() {
  const response = await app.inject({
    method: 'GET',
    url: '/api/admin/nodes/n1/revisions',
    headers: ADMIN_HEADERS,
  });
  expect(response.statusCode).toBe(200);
  return response.json().items as Array<{
    version: number;
    reason: string;
    changedBy: string;
    changedAt: string;
    snapshot: { title: string; contentMd: string; version: number };
  }>;
}

describe('ревизии узла', () => {
  it('пишутся на create/PUT/PATCH/batch с полным снимком', async () => {
    await createNode();
    let list = await revisions();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ version: 1, reason: 'create', changedBy: 'admin' });
    expect(typeof list[0]!.changedAt).toBe('string');
    expect(list[0]!.snapshot).toMatchObject({ title: 'Начальный', contentMd: '# Теория', version: 1 });

    const put = await app.inject({
      method: 'PUT',
      url: '/api/admin/nodes/n1',
      headers: ADMIN_HEADERS,
      payload: makeNode('После PUT'),
    });
    expect(put.statusCode).toBe(200);

    const patch = await app.inject({
      method: 'PATCH',
      url: '/api/admin/nodes/n1',
      headers: ADMIN_HEADERS,
      payload: { version: 2, title: 'После PATCH' },
    });
    expect(patch.statusCode).toBe(200);

    const batch = await app.inject({
      method: 'POST',
      url: '/api/admin/nodes/batch-text',
      headers: ADMIN_HEADERS,
      payload: { items: [{ id: 'n1', version: 3, fields: { contentMd: '# После batch' } }] },
    });
    expect(batch.statusCode).toBe(200);

    list = await revisions();
    expect(list.map((item) => item.reason)).toEqual(['batch', 'patch', 'update', 'create']);
    expect(list.map((item) => item.version)).toEqual([4, 3, 2, 1]);
    expect(list[0]!.snapshot).toMatchObject({
      title: 'После PATCH',
      contentMd: '# После batch',
      version: 4,
    });
  });

  it('держит не более 50 ревизий на узел и удаляет самые старые', async () => {
    await createNode();
    // 55 PATCH + create = 56 админ-запросов: ниже лимита rate-limit (60/мин).
    for (let version = 1; version <= 55; version += 1) {
      const response = await app.inject({
        method: 'PATCH',
        url: '/api/admin/nodes/n1',
        headers: ADMIN_HEADERS,
        payload: { version, title: `Шаг ${version}` },
      });
      expect(response.statusCode).toBe(200);
    }

    const list = await revisions();
    expect(list).toHaveLength(50);
    expect(list[0]!.version).toBe(56);
    expect(list[list.length - 1]!.version).toBe(7);
    expect(store.getNode('n1')?.version).toBe(56);
  });

  it('откат создаёт новую ревизию, не стирая старые; 409 на устаревшую версию', async () => {
    await createNode();
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/nodes/n1',
      headers: ADMIN_HEADERS,
      payload: { version: 1, title: 'Вторая' },
    });
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/nodes/n1',
      headers: ADMIN_HEADERS,
      payload: { version: 2, title: 'Третья' },
    });

    const restored = await app.inject({
      method: 'POST',
      url: '/api/admin/nodes/n1/revisions/1/restore',
      headers: ADMIN_HEADERS,
      payload: { version: 3 },
    });
    expect(restored.statusCode).toBe(200);
    expect(restored.json()).toMatchObject({ id: 'n1', title: 'Начальный', version: 4 });

    const list = await revisions();
    expect(list.map((item) => item.version)).toEqual([4, 3, 2, 1]);
    expect(list[0]!.reason).toBe('restore');
    expect(list[0]!.snapshot).toMatchObject({ title: 'Начальный', version: 4 });

    const stale = await app.inject({
      method: 'POST',
      url: '/api/admin/nodes/n1/revisions/1/restore',
      headers: ADMIN_HEADERS,
      payload: { version: 3 },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe('VERSION_CONFLICT');
    expect(stale.json().error.details.version).toBe(4);
    expect(await revisions()).toHaveLength(4);

    const missing = await app.inject({
      method: 'POST',
      url: '/api/admin/nodes/n1/revisions/999/restore',
      headers: ADMIN_HEADERS,
      payload: { version: 4 },
    });
    expect(missing.statusCode).toBe(404);
  });
});

describe('миграция node_revisions', () => {
  it('создаёт таблицу на копии старой БД и остаётся идемпотентной', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ai-teacher-revisions-migrate-'));
    try {
      const dbFile = join(dir, 'old.db');
      const config = makeConfig(dbFile);

      const fresh = openStore(config);
      fresh.close();

      // Имитация БД схемы v3: удаляем таблицу истории и ставим старый user_version.
      const old = openSqlite(dbFile);
      old.exec('DROP TABLE node_revisions');
      old.exec('PRAGMA user_version = 3');
      old.close();

      const countTables = (db: Store): number =>
        Number(
          db.db
            .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'node_revisions'")
            .get<{ n: number }>()?.n ?? 0,
        );

      const migrated = openStore(config);
      expect(countTables(migrated)).toBe(1);
      migrated.close();

      const restarted = openStore(config);
      expect(countTables(restarted)).toBe(1);
      restarted.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
