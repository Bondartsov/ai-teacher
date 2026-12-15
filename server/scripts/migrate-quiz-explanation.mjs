#!/usr/bin/env node
/**
 * Мягкая миграция quiz_json → explanation: '' (решение Q10).
 *
 * Режимы:
 * - по умолчанию DRY-RUN: открывает БД ТОЛЬКО на чтение, считает записи и
 *   вопросы без `explanation`, ничего не меняет. Без `--db` проверяется
 *   рабочая БД `data/app.db` — это безопасно, потому что соединение read-only;
 * - `--apply` требует явный `--db <path>` (заранее сделанная копия БД) и
 *   отказывается работать с `data/app.db`: туда изменения вносит только код
 *   приложения. В применяемом режиме добавляет `explanation: ''` в quiz_json.
 *
 * Драйвер — `node:sqlite` (встроенный, без зависимостей): тот же fallback,
 * что использует сервер, если better-sqlite3 недоступен.
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..', '..');
const liveDb = path.resolve(projectRoot, 'data', 'app.db');

function fail(message) {
  console.error(`[migrate-quiz-explanation] ОШИБКА: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  let dbPath = null;
  let apply = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--apply') {
      apply = true;
    } else if (arg === '--dry-run') {
      apply = false;
    } else if (arg === '--db') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) {
        fail('--db требует путь к файлу БД');
      }
      dbPath = value;
      index += 1;
    } else if (arg.startsWith('--db=')) {
      const value = arg.slice('--db='.length);
      if (!value) {
        fail('--db требует путь к файлу БД');
      }
      dbPath = value;
    } else {
      fail(`неизвестный аргумент: ${arg}`);
    }
  }
  if (apply && !dbPath) {
    fail(
      'нужен --db <path> (путь к копии БД). Пример: node server/scripts/migrate-quiz-explanation.mjs --apply --db backup.db',
    );
  }
  return { dbPath: dbPath ?? liveDb, apply };
}

/** Рабочая БД проекта: запись в неё этим скриптом запрещена при любом пути. */
function isLiveDb(file) {
  const absolute = path.resolve(file);
  if (absolute === liveDb) return true;
  if (absolute === path.resolve(process.cwd(), 'data', 'app.db')) return true;
  // Защита от обхода через относительные пути и другой cwd.
  return path.basename(absolute) === 'app.db' && path.basename(path.dirname(absolute)) === 'data';
}

function main() {
  const { dbPath, apply } = parseArgs(process.argv.slice(2));
  if (apply && isLiveDb(dbPath)) {
    fail('data/app.db запрещено изменять этим скриптом. Сделайте копию БД и укажите её через --db.');
  }
  if (!existsSync(dbPath)) {
    fail(`файл БД не найден: ${dbPath}`);
  }

  const db = new DatabaseSync(dbPath, { readOnly: !apply });
  try {
    const rows = db.prepare('SELECT id, quiz_json AS quizJson FROM nodes').all();
    const targets = [];
    let questionCount = 0;
    for (const row of rows) {
      let quiz;
      try {
        quiz = JSON.parse(row.quizJson);
      } catch {
        continue; // битый JSON не трогаем: это отдельная задача.
      }
      if (!Array.isArray(quiz)) continue;
      const missing = quiz.filter(
        (question) => question && typeof question === 'object' && !('explanation' in question),
      );
      if (missing.length === 0) continue;
      targets.push({ id: row.id, quiz });
      questionCount += missing.length;
    }

    const mode = apply ? 'APPLY' : 'DRY-RUN';
    console.log(
      `[migrate-quiz-explanation] ${mode}: ${dbPath}; записей без explanation: ${targets.length}; вопросов: ${questionCount}.`,
    );
    if (!apply || targets.length === 0) return;

    const now = new Date().toISOString();
    const columns = new Set(
      db
        .prepare('PRAGMA table_info(nodes)')
        .all()
        .map((column) => column.name),
    );
    const assignments = ['quiz_json = ?'];
    if (columns.has('version')) assignments.push('version = version + 1');
    if (columns.has('updated_at')) assignments.push('updated_at = ?');
    const update = db.prepare(`UPDATE nodes SET ${assignments.join(', ')} WHERE id = ?`);
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const { id, quiz } of targets) {
        for (const question of quiz) {
          if (question && typeof question === 'object' && !('explanation' in question)) {
            question.explanation = '';
          }
        }
        const params = [JSON.stringify(quiz)];
        if (columns.has('updated_at')) params.push(now);
        params.push(id);
        update.run(...params);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    console.log(`[migrate-quiz-explanation] обновлено записей: ${targets.length}.`);
  } finally {
    db.close();
  }
}

try {
  main();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
