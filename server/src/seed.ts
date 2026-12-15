/**
 * Первичное наполнение дерева.
 *
 * Сид применяется только к пустой базе и никогда не перетирает прогресс.
 * 12 веток, 141 узел, 40 узлов с полноценным контентом и квизами, 8 достижений.
 * Все даты в БД — ISO (машинный формат); человеку они показываются как ДД.ММ.ГГГГ.
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BranchStatus, Quiz } from '@skill-tree/shared';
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
import { QUIZ_BANK } from './quiz-bank';
import { RICH_NODES } from './seed-content';
import {
  ACHIEVEMENTS,
  BRANCHES,
  NODE_TITLES,
  type RichSpec,
  type SeedQuiz,
} from './seed-data';

/** Результат применения сида. */
export interface SeedResult {
  seeded: boolean;
  branches: number;
  nodes: number;
  achievements: number;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function markdown(spec: RichSpec): string {
  const parts: string[] = [spec.lead, '', '## Ключевые идеи', ''];
  for (const point of spec.points) {
    parts.push(`- ${point}`);
  }
  if (spec.table) {
    parts.push('', `## ${spec.table.title}`, '');
    parts.push(`| ${spec.table.headers.join(' | ')} |`);
    parts.push(`| ${spec.table.headers.map(() => '---').join(' | ')} |`);
    for (const row of spec.table.rows) {
      parts.push(`| ${row.join(' | ')} |`);
    }
  }
  if (spec.code) {
    parts.push('', `## ${spec.code.title}`, '', `~~~${spec.code.lang}`);
    parts.push(...spec.code.lines);
    parts.push('~~~');
  }
  parts.push('', '## Что запомнить', '');
  for (const takeaway of spec.takeaways) {
    parts.push(`- ${takeaway}`);
  }
  return `${parts.join('\n')}\n`;
}

function practiceMarkdown(spec: RichSpec): string {
  return ['## Чек-лист практики', '', ...spec.practice.map((item) => `- [ ] ${item}`)].join('\n');
}

function resourcesMarkdown(spec: RichSpec): string {
  if (spec.resources.length === 0) {
    return '';
  }
  return [
    '## Материалы',
    '',
    ...spec.resources.map((resource) => {
      const note = resource.note ? ` — ${resource.note}` : '';
      return resource.url ? `- [${resource.title}](${resource.url})${note}` : `- ${resource.title}${note}`;
    }),
  ].join('\n');
}

/** Присваивает вопросам стабильные id вида `<nodeId>-q<N>`. */
function toQuiz(nodeId: string, questions: readonly SeedQuiz[]): Quiz[] {
  return questions.map((question, index) => ({
    id: `${nodeId}-q${pad(index + 1)}`,
    ...question,
  })) as Quiz[];
}

/** Для новых БД расширенный банк имеет приоритет над старыми вопросами узла. */
function quizQuestions(nodeId: string, spec: RichSpec): Quiz[] {
  return toQuiz(nodeId, QUIZ_BANK[nodeId] ?? spec.quiz);
}

/** Готовый JSON квиза для узла; null — узел не покрыт расширенным банком. */
function quizJsonFor(nodeId: string): string | null {
  const questions = QUIZ_BANK[nodeId];
  return questions ? JSON.stringify(toQuiz(nodeId, questions)) : null;
}

interface QuizUpdate {
  id: string;
  quizJson: string;
}

/** Список опубликованных узлов, чей квиз отличается от расширенного банка. */
function listQuizCandidates(db: SqliteDatabase): QuizUpdate[] {
  const rows = db
    .prepare("SELECT id, quiz_json AS quizJson FROM nodes WHERE status = 'published'")
    .all<{ id: string; quizJson: string }>();
  const result: QuizUpdate[] = [];
  for (const row of rows) {
    const quizJson = quizJsonFor(row.id);
    if (quizJson !== null && quizJson !== row.quizJson) {
      result.push({ id: row.id, quizJson });
    }
  }
  return result;
}

/** Собирает узлы ветки: rich-узлы публикуются, остальные остаются «скоро». */
function buildNodes(): NodeInput[] {
  const result: NodeInput[] = [];
  let globalIndex = 0;

  for (const [branchIndex, branch] of BRANCHES.entries()) {
    const titles = NODE_TITLES[branch.id] ?? [];
    let previousPublished: string | null = null;

    for (const [nodeIndex, title] of titles.entries()) {
      const nodeId = `${branch.id}-${pad(nodeIndex + 1)}`;
      const spec = RICH_NODES[nodeId];
      const status: BranchStatus = spec ? 'published' : 'soon';
      const achievement = ACHIEVEMENTS.find((item) => item.id === `branch-${branch.id}`);
      const isLastRich = Boolean(spec) && nodeIndex === titles.length - 1;

      result.push({
        id: nodeId,
        branchId: branch.id,
        title,
        summary: spec ? spec.lead.slice(0, 220) : `${title} — материал готовится.`,
        contentMd: spec ? markdown(spec) : '',
        practiceMd: spec ? practiceMarkdown(spec) : '',
        resourcesMd: spec ? resourcesMarkdown(spec) : '',
        tier: Math.floor(nodeIndex / 3) + 1,
        xp: spec ? 20 : 10,
        requires: previousPublished ? [previousPublished] : [],
        requiredLevel: branch.requiredLevel,
        positionX: (globalIndex % 12) * 200 - 1100 + (branchIndex % 3) * 7,
        positionY: Math.floor(globalIndex / 12) * 170 - 550 + (branchIndex % 5) * 11,
        status,
        achievementId: isLastRich && achievement ? achievement.id : null,
        sortOrder: nodeIndex,
        quiz: spec ? quizQuestions(nodeId, spec) : [],
      });

      globalIndex += 1;
      if (spec) {
        previousPublished = nodeId;
      }
    }
  }

  return result;
}

function buildBranches(): BranchInput[] {
  return BRANCHES.map((branch) => ({
    id: branch.id,
    title: branch.title,
    icon: branch.icon,
    color: branch.color,
    description: branch.description,
    positionX: branch.positionX,
    positionY: branch.positionY,
    requiredLevel: branch.requiredLevel,
    status: 'published' as const,
    sortOrder: branch.sortOrder,
  }));
}

function buildAchievements(): AchievementInput[] {
  return ACHIEVEMENTS.map((achievement) => ({
    id: achievement.id,
    title: achievement.title,
    description: achievement.description,
    icon: achievement.icon,
    conditionJson: achievement.conditionJson,
    hidden: achievement.hidden,
  }));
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
  npm run seed --workspace server -- --help`;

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
