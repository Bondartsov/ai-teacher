/**
 * Первичное наполнение дерева.
 *
 * Сид применяется только к пустой базе и никогда не перетирает прогресс.
 * Источник истины — снимок проверенной живой БД (seed-snapshot.ts): 12 веток,
 * 170 узлов (все published), полный контент, практика и квизы с
 * объяснениями, 8 достижений. Все даты в БД — ISO (машинный формат);
 * человеку они показываются как ДД.ММ.ГГГГ.
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config';
import {
  nodeInputFromDetail,
  openStore,
  parseQuiz,
  toNodeDetail,
  type AchievementInput,
  type BranchInput,
  type NodeInput,
  type Store,
} from './db';
import { openSqlite, type SqliteDatabase } from './sqlite';
import { logError, logInfo, logWarn } from './logger';
import {
  SEED_ACHIEVEMENT_SNAPSHOT,
  SEED_BRANCH_SNAPSHOT,
  SEED_NODE_SNAPSHOT,
} from './seed-snapshot';

/** Результат применения сида. */
export interface SeedResult {
  seeded: boolean;
  branches: number;
  nodes: number;
  achievements: number;
}

const SNAPSHOT_NODES = new Map(SEED_NODE_SNAPSHOT.map((node) => [node.id, node]));

/** Готовый JSON квиза для узла из проверенного снимка; null — узла нет в снимке. */
function quizJsonFor(nodeId: string): string | null {
  const node = SNAPSHOT_NODES.get(nodeId);
  return node ? JSON.stringify(node.quiz) : null;
}

interface QuizUpdate {
  id: string;
  quizJson: string;
}

/** Канонический JSON для сравнения квизов без зависимости от порядка ключей. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function canonicalQuizJson(raw: string): string | null {
  try {
    return canonicalJson(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * Список опубликованных узлов, чей квиз семантически отличается от снимка.
 * Порядок ключей не важен: zod при импорте пересобирает объекты в порядке
 * схемы (items/answer иначе, чем в снимке), и raw-сравнение давало бы
 * ложных кандидатов на каждом checklist-вопросе.
 */
function listQuizCandidates(db: SqliteDatabase): QuizUpdate[] {
  const rows = db
    .prepare("SELECT id, quiz_json AS quizJson FROM nodes WHERE status = 'published'")
    .all<{ id: string; quizJson: string }>();
  const result: QuizUpdate[] = [];
  for (const row of rows) {
    const quizJson = quizJsonFor(row.id);
    if (quizJson === null) continue;
    if (canonicalQuizJson(quizJson) !== canonicalQuizJson(row.quizJson)) {
      result.push({ id: row.id, quizJson });
    }
  }
  return result;
}

/** Собирает 170 узлов из снимка живой БД: статусы, позиции, зависимости и квизы. */
function buildNodes(): NodeInput[] {
  return SEED_NODE_SNAPSHOT.map((node) => ({
    id: node.id,
    branchId: node.branchId,
    title: node.title,
    summary: node.summary,
    contentMd: node.contentMd,
    practiceMd: node.practiceMd,
    resourcesMd: node.resourcesMd,
    tier: node.tier,
    xp: node.xp,
    requires: [...node.requires],
    requiredLevel: node.requiredLevel,
    positionX: node.positionX,
    positionY: node.positionY,
    status: node.status,
    achievementId: node.achievementId,
    sortOrder: node.sortOrder,
    quiz: node.quiz,
  }));
}

function buildBranches(): BranchInput[] {
  return SEED_BRANCH_SNAPSHOT.map((branch) => ({ ...branch }));
}

function buildAchievements(): AchievementInput[] {
  return SEED_ACHIEVEMENT_SNAPSHOT.map((achievement) => ({ ...achievement }));
}

/**
 * Применяет сид, если в базе ещё нет ветвей. Прогресс и логи не трогает.
 */
export function seedIfEmpty(store: Store): SeedResult {
  const existing = store.counts();
  if (existing.branches > 0) {
    return {
      seeded: false,
      branches: existing.branches,
      nodes: existing.nodes,
      achievements: existing.achievements,
    };
  }

  const now = new Date().toISOString();
  const branches = buildBranches();
  const nodes = buildNodes();
  const achievements = buildAchievements();

  store.runInTransaction(() => {
    for (const branch of branches) {
      store.upsertBranch(branch, now);
    }
    for (const achievement of achievements) {
      store.upsertAchievement(achievement, now);
    }
    for (const node of nodes) {
      store.upsertNode(node, now);
    }
  });

  logInfo('seed', 'seed applied', {
    branches: branches.length,
    nodes: nodes.length,
    achievements: achievements.length,
    published: nodes.filter((node) => node.status === 'published').length,
  });

  return {
    seeded: true,
    branches: branches.length,
    nodes: nodes.length,
    achievements: achievements.length,
  };
}

/**
 * Обновляет только quiz_json у published-узлов через patchNode: версия,
 * updated_at и ревизия растут, поэтому ETag/кэш и история не отстают.
 */
function applyQuizUpdates(store: Store, candidates: readonly QuizUpdate[]): number {
  if (candidates.length === 0) {
    return 0;
  }
  const now = new Date().toISOString();
  return store.runInTransaction(() => {
    let changed = 0;
    for (const candidate of candidates) {
      const row = store.getNode(candidate.id);
      if (!row || row.status !== 'published' || row.quizJson === candidate.quizJson) {
        continue;
      }
      const input = {
        ...nodeInputFromDetail(toNodeDetail(row)),
        quiz: parseQuiz(candidate.quizJson),
      };
      changed += store.patchNode(input, row.version, now, 'batch');
    }
    return changed;
  });
}

/** Dry-run читает существующий файл БД в read-only режиме и ничего не пишет. */
function dryRunQuizCandidates(dbFile: string): QuizUpdate[] {
  if (dbFile === ':memory:' || !existsSync(dbFile)) {
    logWarn('seed-quiz', 'файл БД не найден — dry-run пропущен', { dbFile });
    return [];
  }
  const db = openSqlite(dbFile, { readOnly: true });
  try {
    return listQuizCandidates(db);
  } finally {
    db.close();
  }
}

function isCliEntry(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return resolve(entry) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

/**
 * CLI: `--quiz-only` — dry-run с числом кандидатов, `--quiz-only --apply` — запись.
 * Повторный apply меняет 0 строк: сравнение идёт по содержимому quiz_json.
 */
function runQuizCli(args: readonly string[]): void {
  const apply = args.includes('--apply');
  const mode = apply ? 'quiz-only-apply' : 'quiz-only-dry-run';
  logInfo('seed-quiz', 'cli mode', { mode, apply, dryRun: !apply });

  const config = loadConfig();
  for (const warning of config.warnings) {
    logWarn('seed-quiz', warning);
  }

  if (!apply) {
    const candidates = dryRunQuizCandidates(config.dbFile);
    logInfo('seed-quiz', 'dry run complete', { mode, candidates: candidates.length, changedRows: 0 });
    process.stdout.write(`кандидатов: ${candidates.length}, записано строк: 0 (dry-run)\n`);
    return;
  }

  const store = openStore(config);
  try {
    const candidates = listQuizCandidates(store.db);
    const changed = applyQuizUpdates(store, candidates);
    logInfo('seed-quiz', 'apply complete', { mode, candidates: candidates.length, changedRows: changed });
    process.stdout.write(`кандидатов: ${candidates.length}, изменено строк: ${changed}\n`);
  } finally {
    store.close();
  }
}

const SEED_USAGE = `seed — первичное наполнение дерева (только пустая БД).
Использование:
  npm run seed --workspace server
  npm run seed --workspace server -- --quiz-only [--apply]
  npm run seed --workspace server -- --help

Внимание: --quiz-only --apply перезаписывает quiz_json published-узлов данными
из снимка, включая ручные правки администратора. Запускайте осознанно или на копии БД.`;

/** Обычный запуск `npm run seed`: применяет сид, если в БД ещё нет ветвей. */
function runSeedCli(args: readonly string[]): void {
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write(`${SEED_USAGE}\n`);
    return;
  }
  const config = loadConfig();
  for (const warning of config.warnings) {
    logWarn('seed', warning);
  }
  const store = openStore(config);
  try {
    const result = seedIfEmpty(store);
    process.stdout.write(
      `${JSON.stringify({ seeded: result.seeded, branches: result.branches, nodes: result.nodes, achievements: result.achievements })}\n`,
    );
  } finally {
    store.close();
  }
}

if (isCliEntry()) {
  try {
    if (process.argv.includes('--quiz-only')) {
      runQuizCli(process.argv.slice(2));
    } else {
      runSeedCli(process.argv.slice(2));
    }
  } catch (error) {
    logError('seed', 'cli failed', error);
    process.exitCode = 1;
  }
}
