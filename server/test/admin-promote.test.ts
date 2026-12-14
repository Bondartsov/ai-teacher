/**
 * CLI promote (волна 3): повышение до admin на `:memory:`-базе.
 *
 * Проверяем идемпотентность (twice ok), регистронезависимый поиск и отказ
 * для несуществующего/удалённого логина. Живая БД не открывается.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { promoteAdmin } from '../src/cli/admin-promote';
import type { Config } from '../src/config';
import { openStore, type Store } from '../src/db';
import { setLogLevel } from '../src/logger';
import { hashPassword } from '../src/password';

function makeConfig(): Config {
  return {
    repoRoot: process.cwd(),
    nodeEnv: 'test',
    port: 0,
    host: '127.0.0.1',
    adminToken: 'promote-test-token',
    dbFile: ':memory:',
    webDist: join(tmpdir(), `ai-teacher-promote-no-dist-${process.pid}`),
    logLevel: 'silent',
    quizPassThreshold: 80,
    warnings: [],
  };
}

let store: Store;
let passwordHash: string;

beforeEach(async () => {
  setLogLevel('silent');
  store = openStore(makeConfig());
  passwordHash = await hashPassword('password-for-promote-test');
});

afterEach(() => {
  store.close();
});

describe('promoteAdmin', () => {
  it('повышает пользователя и идемпотентен при повторном вызове', async () => {
    store.createUser({ login: 'Future-Admin', loginNorm: 'future-admin', passwordHash });

    const first = promoteAdmin(store, 'Future-Admin');
    expect(first).toEqual({ ok: true, login: 'Future-Admin', role: 'admin' });
    const record = store.findUserByLoginNorm('future-admin');
    expect(record?.role).toBe('admin');

    // Другой регистр + пробелы: нормализация та же, что у регистрации.
    const second = promoteAdmin(store, '  FUTURE-ADMIN ');
    expect(second).toEqual({ ok: true, login: 'Future-Admin', role: 'admin' });
    expect(store.findUserByLoginNorm('future-admin')?.role).toBe('admin');
  });

  it('несуществующий логин → throw, роль никого не меняет', () => {
    expect(() => promoteAdmin(store, 'No-Such-User')).toThrow(/не найден/i);
    expect(() => promoteAdmin(store, '   ')).toThrow(/логин обязателен/i);
  });

  it('CLI без --login: exit != 0 и файл БД не создан (БД не открывается)', async () => {
    const dbPath = join(
      tmpdir(),
      `ai-teacher-promote-cli-noargs-${process.pid}-${Date.now()}.db`,
    );
    const tsxCli = join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
    const cliEntry = join(process.cwd(), 'server', 'src', 'cli', 'admin-promote.ts');
    const exitCode = await new Promise<number | null>((resolvePromise) => {
      const child = spawn(process.execPath, [tsxCli, cliEntry], {
        cwd: join(process.cwd(), 'server'),
        env: { ...process.env, DB_PATH: dbPath },
        stdio: 'ignore',
      });
      child.on('error', () => resolvePromise(null));
      child.on('close', (code) => resolvePromise(code));
    });
    expect(exitCode).not.toBe(0);
    expect(existsSync(dbPath)).toBe(false);
  }, 60_000);

  it('soft-deleted пользователь → throw', async () => {
    const deleted = store.createUser({
      login: 'Gone-User',
      loginNorm: 'gone-user',
      passwordHash,
    });
    store.softDeleteUser(deleted.id, new Date().toISOString());
    expect(() => promoteAdmin(store, 'Gone-User')).toThrow(/не найден/i);
    expect(store.findUserById(deleted.id)?.role).toBe('user');
  });
});
