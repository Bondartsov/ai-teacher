/**
 * CLI-миграция quiz_json (T7.4): dry-run по умолчанию только читает БД,
 * --apply работает только на указанной копии, запись в data/app.db запрещена.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { openSqlite } from '../src/sqlite';

const SCRIPT = fileURLToPath(new URL('../scripts/migrate-quiz-explanation.mjs', import.meta.url));
const APP_DB = fileURLToPath(new URL('../../data/app.db', import.meta.url));

const OLD_JSON = JSON.stringify([
  { id: 'q1', type: 'single', q: 'Старый?', options: ['a', 'b'], answer: 0 },
]);
const NEW_JSON = JSON.stringify([
  { id: 'q2', type: 'single', q: 'Новый?', options: ['a', 'b'], answer: 1, explanation: 'Уже есть' },
]);

const directories: string[] = [];

afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeCopy(name = 'copy.db'): string {
  const dir = mkdtempSync(join(tmpdir(), 'ai-teacher-explanation-migrate-'));
  directories.push(dir);
  const dbFile = join(dir, name);
  mkdirSync(dirname(dbFile), { recursive: true });
  const db = openSqlite(dbFile);
  db.exec("CREATE TABLE nodes (id TEXT PRIMARY KEY, quiz_json TEXT NOT NULL DEFAULT '[]')");
  db.prepare('INSERT INTO nodes (id, quiz_json) VALUES (?, ?)').run('old', OLD_JSON);
  db.prepare('INSERT INTO nodes (id, quiz_json) VALUES (?, ?)').run('new', NEW_JSON);
  db.close();
  return dbFile;
}

function quizJson(dbFile: string, id: string): string {
  const db = openSqlite(dbFile);
  try {
    return db
      .prepare('SELECT quiz_json AS quizJson FROM nodes WHERE id = ?')
      .get<{ quizJson: string }>(id)?.quizJson ?? '';
  } finally {
    db.close();
  }
}

function run(args: string[]) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
}

describe('migrate-quiz-explanation.mjs', () => {
  it('dry-run по умолчанию считает записи и ничего не меняет', () => {
    const dbFile = makeCopy();
    const result = run(['--db', dbFile]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('DRY-RUN');
    expect(result.stdout).toContain('записей без explanation: 1; вопросов: 1');
    expect(quizJson(dbFile, 'old')).toBe(OLD_JSON);
    expect(quizJson(dbFile, 'new')).toBe(NEW_JSON);
  });

  it('--apply на копии добавляет explanation и повторно не меняет данные', () => {
    const dbFile = makeCopy();
    const applied = run(['--apply', '--db', dbFile]);

    expect(applied.status).toBe(0);
    expect(applied.stdout).toContain('APPLY');
    expect(applied.stdout).toContain('обновлено записей: 1');
    expect(JSON.parse(quizJson(dbFile, 'old'))[0].explanation).toBe('');
    expect(quizJson(dbFile, 'new')).toBe(NEW_JSON);

    const second = run(['--apply', '--db', dbFile]);
    expect(second.status).toBe(0);
    expect(second.stdout).toContain('записей без explanation: 0');
  });

  it('--apply отказывается писать в data/app.db и без --db', () => {
    const forbidden = run(['--apply', '--db', APP_DB]);
    expect(forbidden.status).toBe(1);
    expect(forbidden.stderr).toContain('data/app.db запрещено');

    const noDb = run(['--apply']);
    expect(noDb.status).toBe(1);
    expect(noDb.stderr).toContain('нужен --db');

    const noValue = run(['--db']);
    expect(noValue.status).toBe(1);
    expect(noValue.stderr).toContain('--db требует путь');
  });

  it('dry-run по копии с именем data/app.db только читает, а --apply к ней не допускается', () => {
    const dbFile = makeCopy(join('data', 'app.db'));

    const dry = run(['--dry-run', '--db', dbFile]);
    expect(dry.status).toBe(0);
    expect(dry.stdout).toContain('DRY-RUN');
    expect(quizJson(dbFile, 'old')).toBe(OLD_JSON);

    const applied = run(['--apply', '--db', dbFile]);
    expect(applied.status).toBe(1);
    expect(applied.stderr).toContain('data/app.db запрещено');
    expect(quizJson(dbFile, 'old')).toBe(OLD_JSON);
  });
});
