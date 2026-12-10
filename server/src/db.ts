/**
 * Слой доступа к данным: открытие SQLite, идемпотентная схема, репозиторий.
 *
 * Все запросы — подготовленные выражения с параметрами (без склейки значений).
 * Даты в БД — ISO (машинный формат); API отдаёт их как есть, UI форматирует
 * в ДД.ММ.ГГГГ.
 */

import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  emptyProgress,
  type Achievement,
  type Branch,
  type BranchStatus,
  type NodeDetail,
  type ProgressPayload,
  type Quiz,
  type TreeNode,
} from '@skill-tree/shared';
import type { Config } from './config';
import { logWarn, type LogEntry } from './logger';
import { openSqlite, type SqliteDatabase, type SqliteStatement } from './sqlite';

/** Версия схемы. Растёт вместе с миграциями. */
export const SCHEMA_VERSION = 4;

/** Строка ветки из БД (совпадает с контрактом Branch). */
export type BranchRow = Branch;

/** Строка узла из БД: контент и JSON-поля в сыром виде. */
export interface NodeRow {
  id: string;
  branchId: string;
  title: string;
  summary: string | null;
  contentMd: string;
  practiceMd: string;
  resourcesMd: string;
  tier: number;
  xp: number;
  requiresJson: string;
  requiredLevel: number;
  positionX: number;
  positionY: number;
  status: BranchStatus;
  achievementId: string | null;
  quizJson: string;
  sortOrder: number;
  /** Версия записи для оптимистичной блокировки (PATCH). */
  version: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * Причина ревизии. `changed_by` всегда 'admin' — в историю не попадают
 * ни токены, ни имена пользователей (без PII).
 */
export type RevisionReason = 'create' | 'update' | 'patch' | 'batch' | 'restore';

/** Retention: не более 50 ревизий на узел (решение Q8). */
export const MAX_REVISIONS_PER_NODE = 50;

/** Ревизия узла: полный снимок после успешной мутации. */
export interface NodeRevision {
  nodeId: string;
  version: number;
  snapshot: NodeDetail;
  changedBy: string;
  changedAt: string;
  reason: RevisionReason | null;
}

interface RevisionRow {
  nodeId: string;
  version: number;
  snapshotJson: string;
  changedBy: string;
  changedAt: string;
  reason: string | null;
}

/** Вход для создания/обновления ветки. */
export type BranchInput = Omit<Branch, 'createdAt' | 'updatedAt'>;

/**
 * Вход для создания/обновления узла (полное содержимое).
 * `sortOrder` необязателен: обычный CRUD не управляет порядком, новые узлы
 * получают 0, а админский reorder проставляет позицию явно.
 */
export type NodeInput = Omit<
  NodeDetail,
  'createdAt' | 'updatedAt' | 'locked' | 'sortOrder' | 'version'
> & { sortOrder?: number };

/** Вход для создания/обновления достижения. */
export type AchievementInput = Achievement;

/** Запись прогресса пользователя. */
export interface ProgressRecord {
  userId: string;
  payload: ProgressPayload;
  updatedAt: string;
}

/** Запись журнала логов. */
export interface LogRecord {
  id: number;
  ts: string;
  level: string;
  module: string;
  message: string;
  context: string | null;
  error: string | null;
}

const BRANCH_COLUMNS = `
  id, title, COALESCE(icon, '') AS icon, COALESCE(color, '') AS color, description,
  position_x AS positionX, position_y AS positionY,
  required_level AS requiredLevel, status,
  sort_order AS sortOrder, created_at AS createdAt, updated_at AS updatedAt
`;

const NODE_COLUMNS = `
  id, branch_id AS branchId, title, summary,
  content_md AS contentMd, practice_md AS practiceMd, resources_md AS resourcesMd,
  tier, xp, requires_json AS requiresJson, required_level AS requiredLevel,
  position_x AS positionX, position_y AS positionY, status,
  achievement_id AS achievementId, quiz_json AS quizJson,
  sort_order AS sortOrder, version, created_at AS createdAt, updated_at AS updatedAt
`;

const ACHIEVEMENT_COLUMNS = `
  id, title, description, icon, condition_json AS conditionJson, hidden
`;

class StatementCache {
  private readonly cache = new Map<string, SqliteStatement>();

  constructor(private readonly db: SqliteDatabase) {}

  get(sql: string): SqliteStatement {
    const cached = this.cache.get(sql);
    if (cached) {
      return cached;
    }
    const statement = this.db.prepare(sql);
    this.cache.set(sql, statement);
    return statement;
  }
}

function parseStringArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

function isQuiz(value: unknown): value is Quiz {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.q === 'string' &&
    (candidate.type === 'single' || candidate.type === 'multi' || candidate.type === 'checklist')
  );
}

/**
 * Мягкая миграция (Q10): старые quiz_json без `explanation` читаются как есть,
 * поле подставляется пустой строкой в памяти. БД автоматически не переписывается.
 */
export function parseQuiz(raw: string): Quiz[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(isQuiz).map((question) => ({
      ...question,
      explanation: typeof question.explanation === 'string' ? question.explanation : '',
    }));
  } catch {
    return [];
  }
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === 'string');
}

function asBooleanRecord(value: unknown): Record<string, boolean[]> {
  if (typeof value !== 'object' || value === null) {
    return {};
  }
  const result: Record<string, boolean[]> = {};
  for (const [key, item] of Object.entries(value)) {
    if (Array.isArray(item)) {
      result[key] = item.map((flag) => flag === true);
    }
  }
  return result;
}

function asNumberRecord(value: unknown): Record<string, number> {
  if (typeof value !== 'object' || value === null) {
    return {};
  }
  const result: Record<string, number> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'number' && Number.isFinite(item)) {
      result[key] = item;
    }
  }
  return result;
}

function asStringRecord(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string') {
      result[key] = item;
    }
  }
  return result;
}

/** Разбирает payload_json в ProgressPayload, добивая отсутствующие поля. */
export function parseProgressPayload(raw: string): ProgressPayload {
  const fallback = emptyProgress();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return fallback;
    }
    const data = parsed as Partial<ProgressPayload>;
    return {
      completedNodes: asStringArray(data.completedNodes),
      practiceChecklists: asBooleanRecord(data.practiceChecklists),
      notes: asStringRecord(data.notes),
      spentSkillPoints: asStringArray(data.spentSkillPoints),
      quizPassed: asNumberRecord(data.quizPassed),
      seenAchievements: asStringArray(data.seenAchievements),
      lastVisit: typeof data.lastVisit === 'string' ? data.lastVisit : fallback.lastVisit,
      formulaVersion:
        typeof data.formulaVersion === 'number' && Number.isFinite(data.formulaVersion)
          ? data.formulaVersion
          : 1,
      revision:
        typeof data.revision === 'number' && Number.isFinite(data.revision)
          ? Math.max(0, Math.floor(data.revision))
          : 0,
    };
  } catch {
    return fallback;
  }
}

/** Преобразует строку БД в узел карты. */
export function toTreeNode(row: NodeRow, branchStatus: BranchStatus = 'published'): TreeNode {
  return {
    id: row.id,
    branchId: row.branchId,
    title: row.title,
    summary: row.summary,
    tier: row.tier,
    xp: row.xp,
    requires: parseStringArray(row.requiresJson),
    requiredLevel: row.requiredLevel,
    positionX: row.positionX,
    positionY: row.positionY,
    status: row.status,
    achievementId: row.achievementId,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    locked: row.status === 'soon' || branchStatus === 'soon',
  };
}

/** Преобразует строку БД в полное содержимое узла. */
export function toNodeDetail(row: NodeRow, branchStatus: BranchStatus = 'published'): NodeDetail {
  return {
    ...toTreeNode(row, branchStatus),
    contentMd: row.contentMd,
    practiceMd: row.practiceMd,
    resourcesMd: row.resourcesMd,
    quiz: parseQuiz(row.quizJson),
    version: row.version,
  };
}

/** Преобразует снимок ревизии; битые данные не должны ронять список истории. */
function parseRevision(row: RevisionRow): NodeRevision | null {
  let snapshot: NodeDetail;
  try {
    const parsed: unknown = JSON.parse(row.snapshotJson);
    if (typeof parsed !== 'object' || parsed === null) return null;
    snapshot = parsed as NodeDetail;
    if (typeof snapshot.id !== 'string' || typeof snapshot.version !== 'number') return null;
  } catch {
    return null;
  }
  return {
    nodeId: row.nodeId,
    version: row.version,
    snapshot,
    changedBy: row.changedBy,
    changedAt: row.changedAt,
    reason: row.reason as RevisionReason | null,
  };
}

/** Снимок → вход полной замены (используется при откате). */
function nodeInputFromDetail(detail: NodeDetail): NodeInput {
  return {
    id: detail.id,
    branchId: detail.branchId,
    title: detail.title,
    summary: detail.summary,
    contentMd: detail.contentMd,
    practiceMd: detail.practiceMd,
    resourcesMd: detail.resourcesMd,
    tier: detail.tier,
    xp: detail.xp,
    requires: [...detail.requires],
    requiredLevel: detail.requiredLevel,
    positionX: detail.positionX,
    positionY: detail.positionY,
    status: detail.status,
    sortOrder: detail.sortOrder,
    achievementId: detail.achievementId,
    quiz: detail.quiz.map((question) => ({ ...question })),
  };
}

/** Фабрика хранилища. */
export interface Store {
  readonly db: SqliteDatabase;
  readonly driver: 'better-sqlite3' | 'node:sqlite';
  close(): void;
  runInTransaction<T>(fn: () => T): T;
  counts(): { branches: number; nodes: number; achievements: number; progress: number };
  listBranches(statuses?: readonly BranchStatus[]): BranchRow[];
  getBranch(id: string): BranchRow | undefined;
  upsertBranch(input: BranchInput, now?: string): void;
  deleteBranch(id: string): number;
  listNodes(options?: { statuses?: readonly BranchStatus[]; branchId?: string }): NodeRow[];
  getNode(id: string): NodeRow | undefined;
  upsertNode(input: NodeInput, now?: string, reason?: RevisionReason): void;
  /**
   * Частичное обновление узла с оптимистичной блокировкой.
   * Возвращает число изменённых строк: 0 — версия не совпала.
   */
  patchNode(
    input: NodeInput,
    expectedVersion: number,
    now?: string,
    reason?: RevisionReason,
  ): number;
  /** История правок узла, от самой новой версии к старой. */
  listRevisions(nodeId: string): NodeRevision[];
  getRevision(nodeId: string, version: number): NodeRevision | undefined;
  /**
   * Откат к снимку: применяет его полной заменой и создаёт НОВУЮ ревизию
   * reason='restore'. 0 — нет узла/ревизии или версия не совпала.
   */
  restoreRevision(
    nodeId: string,
    version: number,
    expectedVersion: number,
    now?: string,
  ): number;
  deleteNode(id: string): number;
  /** Прямой алиас старого ID узла: undefined, если алиаса нет. */
  getNodeAlias(oldId: string): string | undefined;
  /** Идемпотентная запись алиаса oldId → newId. */
  insertNodeAlias(oldId: string, newId: string, now?: string): void;
  listAchievements(): Achievement[];
  getAchievement(id: string): Achievement | undefined;
  upsertAchievement(input: AchievementInput, now?: string): void;
  deleteAchievement(id: string): number;
  getProgress(userId: string): ProgressPayload | null;
  saveProgress(userId: string, payload: ProgressPayload, now?: string): void;
  listProgress(): ProgressRecord[];
  deleteProgress(userId?: string): number;
  insertLog(entry: LogEntry): void;
  listLogs(filter?: { level?: string; module?: string; limit?: number }): LogRecord[];
}

class SqliteStore implements Store {
  private readonly statements: StatementCache;

  private logging = false;

  constructor(readonly db: SqliteDatabase) {
    this.statements = new StatementCache(db);
  }

  get driver(): 'better-sqlite3' | 'node:sqlite' {
    return this.db.driver;
  }

  close(): void {
    this.db.close();
  }

  runInTransaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

  counts(): { branches: number; nodes: number; achievements: number; progress: number } {
    const read = (table: 'branches' | 'nodes' | 'achievements' | 'progress'): number => {
      const row = this.statements
        .get(`SELECT COUNT(*) AS n FROM ${table}`)
        .get<{ n: number }>();
      return Number(row?.n ?? 0);
    };
    return {
      branches: read('branches'),
      nodes: read('nodes'),
      achievements: read('achievements'),
      progress: read('progress'),
    };
  }

  listBranches(statuses?: readonly BranchStatus[]): BranchRow[] {
    if (statuses && statuses.length > 0) {
      const placeholders = statuses.map(() => '?').join(', ');
      return this.statements
        .get(`SELECT ${BRANCH_COLUMNS} FROM branches WHERE status IN (${placeholders}) ORDER BY sort_order, id`)
        .all<BranchRow>(...statuses);
    }
    return this.statements
      .get(`SELECT ${BRANCH_COLUMNS} FROM branches ORDER BY sort_order, id`)
      .all<BranchRow>();
  }

  getBranch(id: string): BranchRow | undefined {
    return this.statements
      .get(`SELECT ${BRANCH_COLUMNS} FROM branches WHERE id = ?`)
      .get<BranchRow>(id);
  }

  upsertBranch(input: BranchInput, now = new Date().toISOString()): void {
    this.statements
      .get(
        `INSERT INTO branches (
           id, title, icon, color, description,
           position_x, position_y, required_level, status, sort_order,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           icon = excluded.icon,
           color = excluded.color,
           description = excluded.description,
           position_x = excluded.position_x,
           position_y = excluded.position_y,
           required_level = excluded.required_level,
           status = excluded.status,
           sort_order = excluded.sort_order,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.id,
        input.title,
        input.icon,
        input.color,
        input.description,
        input.positionX,
        input.positionY,
        input.requiredLevel,
        input.status,
        input.sortOrder,
        now,
        now,
      );
  }

  deleteBranch(id: string): number {
    return this.statements.get('DELETE FROM branches WHERE id = ?').run(id).changes;
  }

  listNodes(options: { statuses?: readonly BranchStatus[]; branchId?: string } = {}): NodeRow[] {
    const conditions: string[] = [];
    const params: string[] = [];
    if (options.statuses && options.statuses.length > 0) {
      conditions.push(`status IN (${options.statuses.map(() => '?').join(', ')})`);
      params.push(...options.statuses);
    }
    if (options.branchId) {
      conditions.push('branch_id = ?');
      params.push(options.branchId);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    return this.statements
      .get(`SELECT ${NODE_COLUMNS} FROM nodes ${where} ORDER BY branch_id, sort_order, tier, id`)
      .all<NodeRow>(...params);
  }

  getNode(id: string): NodeRow | undefined {
    return this.statements
      .get(`SELECT ${NODE_COLUMNS} FROM nodes WHERE id = ?`)
      .get<NodeRow>(id);
  }

  /** Ревизия + retention пишутся в той же транзакции, что и сама мутация. */
  private recordRevision(detail: NodeDetail, reason: RevisionReason, now: string): void {
    this.statements
      .get(
        `INSERT OR REPLACE INTO node_revisions
           (node_id, version, snapshot_json, changed_by, changed_at, reason)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        detail.id,
        detail.version,
        JSON.stringify(detail),
        'admin',
        now,
        reason,
      );
    this.statements
      .get(
        `DELETE FROM node_revisions WHERE node_id = ? AND version NOT IN (
           SELECT version FROM node_revisions WHERE node_id = ? ORDER BY version DESC LIMIT ?
         )`,
      )
      .run(detail.id, detail.id, MAX_REVISIONS_PER_NODE);
  }

  upsertNode(input: NodeInput, now = new Date().toISOString(), reason?: RevisionReason): void {
    const existed = Boolean(this.getNode(input.id));
    this.statements
      .get(
        `INSERT INTO nodes (
           id, branch_id, title, summary, content_md, practice_md, resources_md,
           tier, xp, requires_json, required_level, position_x, position_y,
           status, achievement_id, quiz_json, sort_order, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           branch_id = excluded.branch_id,
           title = excluded.title,
           summary = excluded.summary,
           content_md = excluded.content_md,
           practice_md = excluded.practice_md,
           resources_md = excluded.resources_md,
           tier = excluded.tier,
           xp = excluded.xp,
           requires_json = excluded.requires_json,
           required_level = excluded.required_level,
           position_x = excluded.position_x,
           position_y = excluded.position_y,
           status = excluded.status,
           achievement_id = excluded.achievement_id,
           quiz_json = excluded.quiz_json,
           sort_order = excluded.sort_order,
           version = nodes.version + 1,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.id,
        input.branchId,
        input.title,
        input.summary,
        input.contentMd,
        input.practiceMd,
        input.resourcesMd,
        input.tier,
        input.xp,
        JSON.stringify(input.requires),
        input.requiredLevel,
        input.positionX,
        input.positionY,
        input.status,
        input.achievementId,
        JSON.stringify(input.quiz),
        input.sortOrder ?? 0,
        now,
        now,
      );

    const row = this.getNode(input.id);
    if (row) {
      this.recordRevision(toNodeDetail(row), reason ?? (existed ? 'update' : 'create'), now);
    }
  }

  patchNode(
    input: NodeInput,
    expectedVersion: number,
    now = new Date().toISOString(),
    reason: RevisionReason = 'patch',
  ): number {
    const result = this.statements
      .get(
        `UPDATE nodes SET
           branch_id = ?,
           title = ?,
           summary = ?,
           content_md = ?,
           practice_md = ?,
           resources_md = ?,
           tier = ?,
           xp = ?,
           requires_json = ?,
           required_level = ?,
           position_x = ?,
           position_y = ?,
           status = ?,
           achievement_id = ?,
           quiz_json = ?,
           sort_order = ?,
           version = version + 1,
           updated_at = ?
         WHERE id = ? AND version = ?`,
      )
      .run(
        input.branchId,
        input.title,
        input.summary,
        input.contentMd,
        input.practiceMd,
        input.resourcesMd,
        input.tier,
        input.xp,
        JSON.stringify(input.requires),
        input.requiredLevel,
        input.positionX,
        input.positionY,
        input.status,
        input.achievementId,
        JSON.stringify(input.quiz),
        input.sortOrder ?? 0,
        now,
        input.id,
        expectedVersion,
      );

    if (result.changes > 0) {
      const row = this.getNode(input.id);
      if (row) this.recordRevision(toNodeDetail(row), reason, now);
    }
    return result.changes;
  }

  listRevisions(nodeId: string): NodeRevision[] {
    return this.statements
      .get(
        `SELECT node_id AS nodeId, version, snapshot_json AS snapshotJson,
                changed_by AS changedBy, changed_at AS changedAt, reason
         FROM node_revisions WHERE node_id = ? ORDER BY version DESC`,
      )
      .all<RevisionRow>(nodeId)
      .map(parseRevision)
      .filter((revision): revision is NodeRevision => revision !== null);
  }

  getRevision(nodeId: string, version: number): NodeRevision | undefined {
    const row = this.statements
      .get(
        `SELECT node_id AS nodeId, version, snapshot_json AS snapshotJson,
                changed_by AS changedBy, changed_at AS changedAt, reason
         FROM node_revisions WHERE node_id = ? AND version = ?`,
      )
      .get<RevisionRow>(nodeId, version);
    return row ? parseRevision(row) ?? undefined : undefined;
  }

  restoreRevision(
    nodeId: string,
    version: number,
    expectedVersion: number,
    now = new Date().toISOString(),
  ): number {
    const revision = this.getRevision(nodeId, version);
    if (!revision) return 0;
    return this.patchNode(nodeInputFromDetail(revision.snapshot), expectedVersion, now, 'restore');
  }

  deleteNode(id: string): number {
    return this.statements.get('DELETE FROM nodes WHERE id = ?').run(id).changes;
  }

  getNodeAlias(oldId: string): string | undefined {
    return this.statements
      .get('SELECT new_id AS newId FROM node_id_aliases WHERE old_id = ?')
      .get<{ newId: string }>(oldId)?.newId;
  }

  insertNodeAlias(oldId: string, newId: string, now = new Date().toISOString()): void {
    if (oldId === newId) {
      return;
    }
    this.statements
      .get(
        `INSERT OR IGNORE INTO node_id_aliases (old_id, new_id, created_at) VALUES (?, ?, ?)`,
      )
      .run(oldId, newId, now);
  }

  listAchievements(): Achievement[] {
    return this.statements
      .get(`SELECT ${ACHIEVEMENT_COLUMNS} FROM achievements ORDER BY id`)
      .all<Achievement>();
  }

  getAchievement(id: string): Achievement | undefined {
    return this.statements
      .get(`SELECT ${ACHIEVEMENT_COLUMNS} FROM achievements WHERE id = ?`)
      .get<Achievement>(id);
  }

  upsertAchievement(input: AchievementInput, now = new Date().toISOString()): void {
    this.statements
      .get(
        `INSERT INTO achievements (id, title, description, icon, condition_json, hidden, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           description = excluded.description,
           icon = excluded.icon,
           condition_json = excluded.condition_json,
           hidden = excluded.hidden,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.id,
        input.title,
        input.description,
        input.icon,
        input.conditionJson,
        input.hidden,
        now,
        now,
      );
  }

  deleteAchievement(id: string): number {
    return this.statements.get('DELETE FROM achievements WHERE id = ?').run(id).changes;
  }

  getProgress(userId: string): ProgressPayload | null {
    const row = this.statements
      .get('SELECT payload_json AS payloadJson FROM progress WHERE user_id = ?')
      .get<{ payloadJson: string }>(userId);
    return row ? parseProgressPayload(row.payloadJson) : null;
  }

  saveProgress(userId: string, payload: ProgressPayload, now = new Date().toISOString()): void {
    this.statements
      .get(
        `INSERT INTO progress (user_id, payload_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           payload_json = excluded.payload_json,
           updated_at = excluded.updated_at`,
      )
      .run(userId, JSON.stringify(payload), now);
  }

  listProgress(): ProgressRecord[] {
    const rows = this.statements
      .get('SELECT user_id AS userId, payload_json AS payloadJson, updated_at AS updatedAt FROM progress ORDER BY user_id')
      .all<{ userId: string; payloadJson: string; updatedAt: string }>();
    return rows.map((row) => ({
      userId: row.userId,
      payload: parseProgressPayload(row.payloadJson),
      updatedAt: row.updatedAt,
    }));
  }

  deleteProgress(userId?: string): number {
    if (userId) {
      return this.statements.get('DELETE FROM progress WHERE user_id = ?').run(userId).changes;
    }
    return this.statements.get('DELETE FROM progress').run().changes;
  }

  insertLog(entry: LogEntry): void {
    if (this.logging) {
      return;
    }
    this.logging = true;
    try {
      const context = entry.context === undefined ? null : JSON.stringify(entry.context).slice(0, 8000);
      const error = entry.error === undefined ? null : JSON.stringify(entry.error).slice(0, 8000);
      this.statements
        .get(
          'INSERT INTO logs (ts, level, module, message, context_json, error_json) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(
          entry.timestamp ?? new Date().toISOString(),
          entry.level ?? 'info',
          entry.module ?? 'app',
          (entry.message ?? '').slice(0, 2000),
          context,
          error,
        );
    } catch (error) {
      // Логирование не должно ронять приложение: сообщаем в stderr.
      const reason = error instanceof Error ? error.message : String(error);
      process.stderr.write(`log sink error: ${reason}\n`);
    } finally {
      this.logging = false;
    }
  }

  listLogs(filter: { level?: string; module?: string; limit?: number } = {}): LogRecord[] {
    const conditions: string[] = [];
    const params: Array<string | number> = [];
    if (filter.level) {
      conditions.push('level = ?');
      params.push(filter.level);
    }
    if (filter.module) {
      conditions.push('module = ?');
      params.push(filter.module);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(Math.max(filter.limit ?? 100, 1), 200);
    params.push(limit);
    return this.statements
      .get(
        `SELECT id, ts, level, module, message, context_json AS context, error_json AS error
         FROM logs ${where} ORDER BY id DESC LIMIT ?`,
      )
      .all<LogRecord>(...params);
  }
}

/**
 * Открывает БД, применяет схему и возвращает хранилище.
 * Схема идемпотентна: повторный запуск данные не перетирает.
 */
export function openStore(config: Config): Store {
  if (config.dbFile !== ':memory:') {
    mkdirSync(dirname(config.dbFile), { recursive: true });
  }
  const db = openSqlite(config.dbFile);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');

  const currentVersion = Number(db.pragma('user_version', true) ?? 0);
  if (currentVersion > SCHEMA_VERSION) {
    db.close();
    throw new Error(
      `База создана более новой версией схемы (${currentVersion} > ${SCHEMA_VERSION}). Обновите сервер.`,
    );
  }

  // Миграции до применения schema.sql: старые таблицы nodes не содержат
  // sort_order/version, поэтому индексы и код версии требуют ALTER.
  migrateNodesSortOrder(db);
  migrateNodesVersion(db);

  const schemaPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'schema.sql');
  db.exec(readFileSync(schemaPath, 'utf8'));
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);

  logWarnIfNoForeignKeys(db);
  return new SqliteStore(db);
}

/**
 * Идемпотентная миграция v1 → v2: добавляет sort_order и заполняет его
 * текущим индексом узла внутри ветви (порядок branch_id, tier, id).
 */
function migrateNodesSortOrder(db: SqliteDatabase): void {
  const columns = db.pragma('table_info(nodes)');
  if (!Array.isArray(columns) || columns.length === 0) {
    return;
  }
  const names = columns.map((column) => (column as { name: string }).name);
  if (names.includes('sort_order')) {
    return;
  }
  db.exec('ALTER TABLE nodes ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0');
  db.exec(
    `UPDATE nodes SET sort_order = (
       SELECT COUNT(*) - 1 FROM nodes AS other
       WHERE other.branch_id = nodes.branch_id
         AND (other.tier < nodes.tier OR (other.tier = nodes.tier AND other.id <= nodes.id))
     )`,
  );
}

/**
 * Идемпотентная миграция v2 → v3: добавляет version для оптимистичной
 * блокировки. Существующие узлы получают версию 1.
 */
function migrateNodesVersion(db: SqliteDatabase): void {
  const columns = db.pragma('table_info(nodes)');
  if (!Array.isArray(columns) || columns.length === 0) {
    return;
  }
  const names = columns.map((column) => (column as { name: string }).name);
  if (names.includes('version')) {
    return;
  }
  db.exec('ALTER TABLE nodes ADD COLUMN version INTEGER NOT NULL DEFAULT 1');
}

function logWarnIfNoForeignKeys(db: SqliteDatabase): void {
  const enabled = Number(db.pragma('foreign_keys', true) ?? 0);
  if (enabled !== 1) {
    logWarn('db', 'PRAGMA foreign_keys не включился — проверьте драйвер', { enabled });
  }
}
