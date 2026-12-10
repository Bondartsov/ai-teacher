/**
 * Миграция версии узла и оптимистичная блокировка на уровне хранилища.
 *
 * Тест создаёт временную копию «старой» БД в tmpdir и открывает её через
 * `openStore`: данные и файл `data/app.db` не затрагиваются. Проверяем, что
 * миграция идемпотентна, а `patchNode` не изменяет строку при несовпадении
 * ожидаемой версии.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Config } from '../src/config';
import { openStore, type NodeInput } from '../src/db';
import { setLogLevel } from '../src/logger';
import { openSqlite } from '../src/sqlite';

/** Таблица nodes схемы v2 (до появления version). */
const LEGACY_NODES_DDL = `
  CREATE TABLE nodes (
    id             TEXT PRIMARY KEY,
    branch_id      TEXT NOT NULL,
    title          TEXT NOT NULL,
    summary        TEXT,
    content_md     TEXT NOT NULL DEFAULT '',
    practice_md    TEXT NOT NULL DEFAULT '',
    resources_md   TEXT NOT NULL DEFAULT '',
    tier           INTEGER NOT NULL DEFAULT 1,
    xp             INTEGER NOT NULL DEFAULT 10,
    requires_json  TEXT NOT NULL DEFAULT '[]',
    required_level INTEGER NOT NULL DEFAULT 1,
    position_x     REAL NOT NULL DEFAULT 0,
    position_y     REAL NOT NULL DEFAULT 0,
    status         TEXT NOT NULL DEFAULT 'draft',
    achievement_id TEXT,
    quiz_json      TEXT NOT NULL DEFAULT '[]',
    sort_order     INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
  )
`;

const UPDATED_AT = '2026-12-01T10:00:00.000Z';

function makeConfig(dbFile: string): Config {
  return {
    repoRoot: process.cwd(),
    nodeEnv: 'test',
    port: 0,
    host: '127.0.0.1',
    adminToken: 'migration-test-token',
    dbFile,
    // Заведомо несуществующий путь: статический фронтенд в тесте не нужен.
    webDist: join(tmpdir(), `ai-teacher-test-no-dist-${process.pid}`),
    logLevel: 'silent',
    quizPassThreshold: 80,
    warnings: [],
  };
}

function legacyNode(id: string): NodeInput {
  return {
    id,
    branchId: 'br',
    title: 'Старый узел',
    summary: null,
    contentMd: '',
    practiceMd: '',
    resourcesMd: '',
    tier: 1,
    xp: 10,
    requires: [],
    requiredLevel: 1,
    positionX: 0,
    positionY: 0,
    status: 'draft',
    achievementId: null,
    quiz: [],
  };
}

const directories: string[] = [];

afterEach(() => {
  for (const dir of directories.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('миграция nodes.version', () => {
  it('добавляет колонку на копии старой БД и остаётся идемпотентной', () => {
    setLogLevel('silent');
    const dir = mkdtempSync(join(tmpdir(), 'ai-teacher-version-migrate-'));
    directories.push(dir);
    const dbFile = join(dir, 'legacy.db');

    const legacy = openSqlite(dbFile);
    legacy.exec(LEGACY_NODES_DDL);
    legacy.exec(
      `INSERT INTO nodes (id, branch_id, title, created_at, updated_at)
       VALUES ('legacy', 'br', 'Старый узел', '${UPDATED_AT}', '${UPDATED_AT}')`,
    );
    legacy.close();

    const store = openStore(makeConfig(dbFile));
    expect(store.getNode('legacy')).toMatchObject({
      version: 1,
      title: 'Старый узел',
      updatedAt: UPDATED_AT,
    });

    // Upsert (PUT/импорт) тоже инкрементирует версию.
    store.upsertNode({ ...legacyNode('legacy'), title: 'После PUT' });
    expect(store.getNode('legacy')).toMatchObject({ version: 2, title: 'После PUT' });
    store.close();

    // Повторный старт не должен добавить вторую колонку или сбросить версию.
    const restarted = openStore(makeConfig(dbFile));
    expect(restarted.getNode('legacy')).toMatchObject({ version: 2, title: 'После PUT' });
    restarted.close();
  });
});

describe('patchNode с оптимистичной блокировкой', () => {
  it('меняет версию только при совпадении ожидаемой', () => {
    setLogLevel('silent');
    const store = openStore(makeConfig(':memory:'));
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
    store.upsertNode(legacyNode('n1'));
    expect(store.getNode('n1')?.version).toBe(1);

    expect(store.patchNode({ ...legacyNode('n1'), title: 'Правка' }, 1)).toBe(1);
    expect(store.getNode('n1')).toMatchObject({ version: 2, title: 'Правка' });

    expect(store.patchNode({ ...legacyNode('n1'), title: 'Устаревшая' }, 1)).toBe(0);
    expect(store.getNode('n1')).toMatchObject({ version: 2, title: 'Правка' });

    expect(store.patchNode({ ...legacyNode('n1'), title: 'Актуальная' }, 2)).toBe(1);
    expect(store.getNode('n1')).toMatchObject({ version: 3, title: 'Актуальная' });
    store.close();
  });
});
