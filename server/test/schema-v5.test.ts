/**
 * Миграция схемы v4 → v5 (ADR-001) на временной копии БД.
 *
 * Создаём «старую» БД с данными в tmpdir, открываем через openStore:
 * версия становится 5, появляются 4 новые таблицы, counts() и данные не
 * меняются, рядом создаётся файл бэкапа. Повторный старт идемпотентен,
 * ':memory:' не требует бэкапа, более новая версия — ошибка.
 */

import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Config } from '../src/config';
import { openStore, SCHEMA_VERSION } from '../src/db';
import { setLogLevel } from '../src/logger';
import { openSqlite } from '../src/sqlite';

/** Минимальный слепок схемы v4: таблицы, которые читает counts() и прогресс. */
const LEGACY_V4_DDL = `
  CREATE TABLE achievements (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT, icon TEXT,
    condition_json TEXT NOT NULL DEFAULT '{}', hidden INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE branches (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, icon TEXT, color TEXT, description TEXT,
    position_x REAL NOT NULL DEFAULT 0, position_y REAL NOT NULL DEFAULT 0,
    required_level INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'draft',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE nodes (
    id TEXT PRIMARY KEY, branch_id TEXT NOT NULL, title TEXT NOT NULL, summary TEXT,
    content_md TEXT NOT NULL DEFAULT '', practice_md TEXT NOT NULL DEFAULT '',
    resources_md TEXT NOT NULL DEFAULT '', tier INTEGER NOT NULL DEFAULT 1,
    xp INTEGER NOT NULL DEFAULT 10, requires_json TEXT NOT NULL DEFAULT '[]',
    required_level INTEGER NOT NULL DEFAULT 1, position_x REAL NOT NULL DEFAULT 0,
    position_y REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'draft',
    achievement_id TEXT, quiz_json TEXT NOT NULL DEFAULT '[]',
    sort_order INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE progress (
    user_id TEXT PRIMARY KEY, payload_json TEXT NOT NULL, updated_at TEXT NOT NULL
  );
`;

const TS = '2026-12-01T10:00:00.000Z';
const PROGRESS_JSON = JSON.stringify({
  completedNodes: ['n1'],
  practiceChecklists: {},
  notes: {},
  spentSkillPoints: [],
  quizPassed: {},
  seenAchievements: [],
  lastVisit: TS,
  formulaVersion: 1,
  revision: 2,
});

function makeConfig(dbFile: string): Config {
  return {
    repoRoot: process.cwd(),
    nodeEnv: 'test',
    port: 0,
    host: '127.0.0.1',
    adminToken: '',
    dbFile,
    webDist: join(tmpdir(), `ai-teacher-schema-v5-no-dist-${process.pid}`),
    logLevel: 'silent',
    quizPassThreshold: 80,
    warnings: [],
  };
}

const directories: string[] = [];

afterEach(() => {
  for (const dir of directories.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Создаёт файл БД версии v4 с одной ветвью, узлом, достижением и прогрессом. */
function createV4Database(dbFile: string, version = 4): void {
  const legacy = openSqlite(dbFile);
  legacy.exec(LEGACY_V4_DDL);
  legacy.exec(
    `INSERT INTO achievements (id, title, created_at, updated_at)
     VALUES ('a1', 'Первый шаг', '${TS}', '${TS}')`,
  );
  legacy.exec(
    `INSERT INTO branches (id, title, status, created_at, updated_at)
     VALUES ('br', 'Ветвь', 'published', '${TS}', '${TS}')`,
  );
  legacy.exec(
    `INSERT INTO nodes (id, branch_id, title, status, created_at, updated_at)
     VALUES ('n1', 'br', 'Узел', 'published', '${TS}', '${TS}')`,
  );
  legacy.exec(
    `INSERT INTO progress (user_id, payload_json, updated_at)
     VALUES ('local', '${PROGRESS_JSON.replace(/'/g, "''")}', '${TS}')`,
  );
  legacy.exec(`PRAGMA user_version = ${version}`);
  legacy.close();
}

describe('миграция схемы v4 → v5', () => {
  it('поднимает user_version, создаёт таблицы, сохраняет данные и делает бэкап', () => {
    setLogLevel('silent');
    const dir = mkdtempSync(join(tmpdir(), 'ai-teacher-schema-v5-'));
    directories.push(dir);
    const dbFile = join(dir, 'app.db');
    createV4Database(dbFile);

    const store = openStore(makeConfig(dbFile));
    try {
      expect(SCHEMA_VERSION).toBe(5);
      expect(Number(store.db.pragma('user_version', true))).toBe(5);

      const tables = store.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all<{ name: string }>()
        .map((row) => row.name);
      for (const name of ['users', 'sessions', 'quiz_attempts', 'activity_days']) {
        expect(tables).toContain(name);
      }

      const indexes = store.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
        .all<{ name: string }>()
        .map((row) => row.name);
      for (const name of [
        'idx_sessions_user',
        'idx_sessions_expires',
        'idx_quiz_attempts_user_created',
        'idx_quiz_attempts_user_node',
      ]) {
        expect(indexes).toContain(name);
      }

      expect(store.counts()).toEqual({
        branches: 1,
        nodes: 1,
        achievements: 1,
        progress: 1,
      });
      expect(store.getBranch('br')).toMatchObject({ title: 'Ветвь', status: 'published' });
      expect(store.getNode('n1')).toMatchObject({ title: 'Узел', branchId: 'br' });
      expect(store.getProgress('local')).toMatchObject({
        completedNodes: ['n1'],
        revision: 2,
      });

      const backups = readdirSync(join(dir, 'backups'));
      expect(backups).toHaveLength(1);
      expect(backups[0]).toMatch(/^app-v4-\d{2}\.\d{2}\.\d{4}-\d{6}\.db$/);
    } finally {
      store.close();
    }

    // Повторный старт идемпотентен: второй бэкап не создаётся, данные целы.
    const restarted = openStore(makeConfig(dbFile));
    try {
      expect(Number(restarted.db.pragma('user_version', true))).toBe(5);
      expect(restarted.counts()).toEqual({
        branches: 1,
        nodes: 1,
        achievements: 1,
        progress: 1,
      });
      expect(restarted.getProgress('local')).toMatchObject({ revision: 2 });
      expect(readdirSync(join(dir, 'backups'))).toHaveLength(1);
    } finally {
      restarted.close();
    }
  });

  it('бэкапит существующую БД версии 3 перед миграцией', () => {
    setLogLevel('silent');
    const dir = mkdtempSync(join(tmpdir(), 'ai-teacher-schema-v3-'));
    directories.push(dir);
    const dbFile = join(dir, 'app.db');
    createV4Database(dbFile, 3);

    const store = openStore(makeConfig(dbFile));
    try {
      expect(Number(store.db.pragma('user_version', true))).toBe(5);
      expect(store.counts()).toEqual({
        branches: 1,
        nodes: 1,
        achievements: 1,
        progress: 1,
      });
      const backups = readdirSync(join(dir, 'backups'));
      expect(backups).toHaveLength(1);
      expect(backups[0]).toMatch(/^app-v3-\d{2}\.\d{2}\.\d{4}-\d{6}\.db$/);
    } finally {
      store.close();
    }
  });

  it("на ':memory:' VACUUM-бэкап не выполняется, схема применяется", () => {
    setLogLevel('silent');
    const store = openStore(makeConfig(':memory:'));
    try {
      expect(Number(store.db.pragma('user_version', true))).toBe(5);
      expect(store.counts()).toEqual({ branches: 0, nodes: 0, achievements: 0, progress: 0 });
    } finally {
      store.close();
    }
  });

  it('отвергает БД более новой версии без миграции и бэкапа', () => {
    setLogLevel('silent');
    const dir = mkdtempSync(join(tmpdir(), 'ai-teacher-schema-v6-'));
    directories.push(dir);
    const dbFile = join(dir, 'app.db');
    const raw = openSqlite(dbFile);
    raw.exec('PRAGMA user_version = 6');
    raw.close();

    expect(() => openStore(makeConfig(dbFile))).toThrow(/более новой версией схемы/);
    expect(readdirSync(dir).some((name) => name === 'backups')).toBe(false);
  });
});
