/**
 * Тонкий адаптер SQLite с двумя драйверами.
 *
 * 1. better-sqlite3 — основной драйвер (нативный, быстрый).
 * 2. node:sqlite — встроенный драйвер Node 22+, fallback, если нативный
 *    модуль не собрался под текущую версию Node (например, Node 26 без
 *    prebuild). Интерфейс у обоих драйверов одинаковый.
 */

import { createRequire } from 'node:module';
import { logWarn } from './logger';

export type SqlParam = string | number | bigint | null | Uint8Array;

export interface SqliteRunResult {
  changes: number;
  lastInsertRowid: number | bigint;
}

export interface SqliteStatement {
  run(...params: SqlParam[]): SqliteRunResult;
  get<T = unknown>(...params: SqlParam[]): T | undefined;
  all<T = unknown>(...params: SqlParam[]): T[];
}

export interface SqliteDatabase {
  readonly driver: 'better-sqlite3' | 'node:sqlite';
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  transaction<T>(fn: () => T): () => T;
  /** Чтение PRAGMA (например, `user_version`). */
  pragma(statement: string, simple?: boolean): unknown;
  close(): void;
}

interface BetterStatement {
  run(...params: SqlParam[]): SqliteRunResult;
  get(...params: SqlParam[]): unknown;
  all(...params: SqlParam[]): unknown[];
}

interface BetterDatabase {
  exec(sql: string): void;
  prepare(sql: string): BetterStatement;
  transaction<T>(fn: () => T): () => T;
  pragma(statement: string, options?: { simple?: boolean }): unknown;
  close(): void;
}

export interface OpenSqliteOptions {
  readOnly?: boolean;
}

class BetterSqliteAdapter implements SqliteDatabase {
  readonly driver = 'better-sqlite3' as const;

  constructor(private readonly db: BetterDatabase) {}

  exec(sql: string): void {
    this.db.exec(sql);
  }

  prepare(sql: string): SqliteStatement {
    const statement = this.db.prepare(sql);
    return {
      run: (...params: SqlParam[]): SqliteRunResult => {
        const result = statement.run(...params);
        return { changes: Number(result.changes), lastInsertRowid: result.lastInsertRowid };
      },
      get: <T = unknown>(...params: SqlParam[]): T | undefined =>
        statement.get(...params) as T | undefined,
      all: <T = unknown>(...params: SqlParam[]): T[] => statement.all(...params) as T[],
    };
  }

  transaction<T>(fn: () => T): () => T {
    return this.db.transaction(fn);
  }

  pragma(statement: string, simple = false): unknown {
    return this.db.pragma(statement, simple ? { simple: true } : undefined);
  }

  close(): void {
    this.db.close();
  }
}

interface NodeStatement {
  run(...params: SqlParam[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...params: SqlParam[]): unknown;
  all(...params: SqlParam[]): unknown[];
}

interface NodeDatabase {
  exec(sql: string): void;
  prepare(sql: string): NodeStatement;
  close(): void;
  readonly [key: string]: unknown;
}

class NodeSqliteAdapter implements SqliteDatabase {
  readonly driver = 'node:sqlite' as const;

  constructor(private readonly db: NodeDatabase) {}

  exec(sql: string): void {
    this.db.exec(sql);
  }

  prepare(sql: string): SqliteStatement {
    const statement = this.db.prepare(sql);
    return {
      run: (...params: SqlParam[]): SqliteRunResult => {
        const result = statement.run(...params);
        return { changes: Number(result.changes), lastInsertRowid: result.lastInsertRowid };
      },
      get: <T = unknown>(...params: SqlParam[]): T | undefined =>
        statement.get(...params) as T | undefined,
      all: <T = unknown>(...params: SqlParam[]): T[] => statement.all(...params) as T[],
    };
  }

  transaction<T>(fn: () => T): () => T {
    return () => {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const result = fn();
        this.db.exec('COMMIT');
        return result;
      } catch (error) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // Откат уже не нужен, если транзакция не началась.
        }
        throw error;
      }
    };
  }

  pragma(statement: string, simple = false): unknown {
    const rows = this.db.prepare(`PRAGMA ${statement}`).all() as Record<string, unknown>[];
    if (!simple) {
      return rows;
    }
    const first = rows[0];
    return first ? Object.values(first)[0] : undefined;
  }

  close(): void {
    this.db.close();
  }
}

/**
 * Открывает БД, выбирая драйвер: better-sqlite3, при неудаче node:sqlite.
 * Причина fallback логируется (без путей с секретами — путь к БД не секрет).
 */
export function openSqlite(file: string, options: OpenSqliteOptions = {}): SqliteDatabase {
  const require = createRequire(import.meta.url);

  try {
    const loaded: unknown = require('better-sqlite3');
    const ctor = (typeof loaded === 'function'
      ? loaded
      : (loaded as { default?: unknown }).default) as
      | (new (path: string, options?: { readonly?: boolean }) => BetterDatabase)
      | undefined;
    if (typeof ctor !== 'function') {
      throw new Error('better-sqlite3: конструктор не найден');
    }
    const db = new ctor(file, options.readOnly ? { readonly: true } : undefined);
    return new BetterSqliteAdapter(db);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    logWarn('db', 'better-sqlite3 недоступен, используется node:sqlite', { reason });
  }

  try {
    const loaded = require('node:sqlite') as {
      DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => NodeDatabase;
    };
    const db = new loaded.DatabaseSync(file, options.readOnly ? { readOnly: true } : undefined);
    return new NodeSqliteAdapter(db);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Не удалось открыть SQLite (${file}): ${reason}`);
  }
}
