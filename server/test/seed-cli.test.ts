/**
 * Smoke тест CLI сида: `tsx src/seed.ts` на пустой временной БД наполняет её,
 * повторный запуск ничего не перетирает. data/app.db не затрагивается.
 */

import { spawnSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const serverRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(serverRoot, '..');
const tsxCli = join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const seedScript = join(serverRoot, 'src', 'seed.ts');
const directories: string[] = [];

afterEach(() => {
  for (const dir of directories.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function runSeed(dbFile: string) {
  return spawnSync(process.execPath, [tsxCli, seedScript], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, DB_PATH: dbFile, LOG_LEVEL: 'silent' },
    windowsHide: true,
  });
}

describe('seed CLI', () => {
  it('наполняет пустую БД и идемпотентно отвечает seeded=false при повторе', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ai-teacher-seed-cli-'));
    directories.push(dir);
    const dbFile = join(dir, 'app.db');

    const first = runSeed(dbFile);
    expect(first.status).toBe(0);
    expect(first.stdout).toContain('"seeded":true');
    expect(first.stdout).toContain('"branches":12');
    expect(first.stdout).toContain('"nodes":170');
    expect(first.stdout).toContain('"achievements":8');

    const db = new Database(dbFile, { readonly: true });
    try {
      const statuses = db.prepare('SELECT status, COUNT(*) AS count FROM nodes GROUP BY status').all();
      expect(statuses).toEqual([{ status: 'published', count: 170 }]);
    } finally {
      db.close();
    }

    const second = runSeed(dbFile);
    expect(second.status).toBe(0);
    expect(second.stdout).toContain('"seeded":false');
  });
});
