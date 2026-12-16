/**
 * Слой доступа к данным: открытие SQLite, идемпотентная схема, репозиторий.
 *
 * Все запросы — подготовленные выражения с параметрами (без склейки значений).
 * Даты в БД — ISO (машинный формат); API отдаёт их как есть, UI форматирует
 * в ДД.ММ.ГГГГ.
 */

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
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
import { logDebug, logInfo, logWarn, type LogEntry } from './logger';
import { openSqlite, type SqliteDatabase, type SqliteStatement, type SqlParam } from './sqlite';

/** Версия схемы. Растёт вместе с миграциями. v5 — пользователи и сессии (ADR-001). */
export const SCHEMA_VERSION = 5;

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
export type RevisionReason = 'create' | 'update' | 'patch' | 'batch' | 'restore' | 'reorder';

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

/** Роль пользователя. Смена роли — только через CLI promote (волна 1). */
export type UserRole = 'user' | 'admin';

/**
 * Полная запись пользователя из БД.
 *
 * Внутренняя модель хранилища: содержит хэш пароля и служебные поля админки.
 * В API отдаётся через PublicUser/AdminUser из `@skill-tree/shared` — хэш
 * пароля и login_norm наружу не попадают.
 */
export interface UserRecord {
  id: string;
  login: string;
  loginNorm: string;
  passwordHash: string;
  role: UserRole;
  createdAt: string;
  lastLoginAt: string | null;
  blockedAt: string | null;
  deletedAt: string | null;
  adminAlias: string | null;
  adminNote: string | null;
  claimedAt: string | null;
}

/** Вход создания пользователя. `loginNorm` считает вызывающий слой (auth). */
export interface CreateUserInput {
  id?: string;
  login: string;
  loginNorm: string;
  passwordHash: string;
  role?: UserRole;
  now?: string;
}

/** Поля, которые админ может менять напрямую (undefined — не трогать, null — очистить). */
export interface AdminUserFields {
  adminAlias?: string | null;
  adminNote?: string | null;
}

/** Поле сортировки списка пользователей (xp-сортировка — уровень API, волна 3). */
export type UserSortField = 'login' | 'createdAt' | 'lastLoginAt';

/** Статус пользователя для фильтров админ-списка. */
export type UserListStatus = 'active' | 'blocked' | 'deleted' | 'all';

export interface ListUsersOptions {
  /** Подстрока логина или admin_alias (регистронезависимо). */
  query?: string;
  sort?: UserSortField;
  dir?: 'asc' | 'desc';
  page?: number;
  limit?: number;
  /** По умолчанию soft-deleted пользователи скрыты; status приоритетнее. */
  includeDeleted?: boolean;
  /** Фильтр по статусу; без него — прежнее поведение includeDeleted. */
  status?: UserListStatus;
}

export interface SessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  lastSeenAt: string | null;
  remember: boolean;
  userAgent: string | null;
  ip: string | null;
  revokedAt: string | null;
}

export interface InsertSessionInput {
  tokenHash: string;
  userId: string;
  expiresAt: string;
  remember: boolean;
  userAgent?: string | null;
  ip?: string | null;
  id?: string;
  createdAt?: string;
}

/** Минимальные поля пользователя рядом с сессией (проверка доступа в auth-слое). */
export interface SessionUser {
  id: string;
  login: string;
  role: UserRole;
  blockedAt: string | null;
  deletedAt: string | null;
}

export interface SessionWithUser {
  session: SessionRecord;
  user: SessionUser;
}

/** Вход записи попытки квиза. */
export interface QuizAttemptInput {
  userId: string;
  nodeId: string;
  score: number;
  passed: boolean;
  now?: string;
}

/** Строка попытки квиза (в API отдаётся без userId — контракт QuizAttemptRecord). */
export interface QuizAttemptRow {
  id: number;
  userId: string;
  nodeId: string;
  score: number;
  passed: boolean;
  createdAt: string;
}

/** Приращение/значение активности за день; отсутствующие поля не перезаписываются. */
export interface ActivityDayInput {
  xpGained?: number;
  nodesCompleted?: number;
}

export interface ActivityDayRow {
  userId: string;
  day: string;
  xpGained: number;
  nodesCompleted: number;
}

const USER_COLUMNS = `
  id, login, login_norm AS loginNorm, password_hash AS passwordHash, role,
  created_at AS createdAt, last_login_at AS lastLoginAt, blocked_at AS blockedAt,
  deleted_at AS deletedAt, admin_alias AS adminAlias, admin_note AS adminNote,
  claimed_at AS claimedAt
`;

const SESSION_COLUMNS = `
  id, user_id AS userId, token_hash AS tokenHash, created_at AS createdAt,
  expires_at AS expiresAt, last_seen_at AS lastSeenAt, remember,
  user_agent AS userAgent, ip, revoked_at AS revokedAt
`;

/** Строка сессии: remember в SQLite — 0/1, наружу отдаётся boolean. */
interface SessionRow extends Omit<SessionRecord, 'remember'> {
  remember: number;
}

const USER_SORT_COLUMNS: Record<UserSortField, string> = {
  login: 'login_norm',
  createdAt: 'created_at',
  lastLoginAt: 'last_login_at',
};

/**
 * WHERE-фильтр статуса списка пользователей (без текстового поиска).
 * Текстовый поиск по login/admin_alias идёт в JS: SQLite lower() не
 * понижает кириллицу. Без status — прежнее поведение includeDeleted.
 */
function buildUserFilter(
  options: Pick<ListUsersOptions, 'status' | 'includeDeleted'>,
): { where: string; params: SqlParam[] } {
  const conditions: string[] = [];
  const params: SqlParam[] = [];
  switch (options.status) {
    case 'active':
      conditions.push('deleted_at IS NULL', 'blocked_at IS NULL');
      break;
    case 'blocked':
      conditions.push('deleted_at IS NULL', 'blocked_at IS NOT NULL');
      break;
    case 'deleted':
      conditions.push('deleted_at IS NOT NULL');
      break;
    case 'all':
      break;
    default:
      if (!options.includeDeleted) {
        conditions.push('deleted_at IS NULL');
      }
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { where, params };
}

function toSessionRecord(row: SessionRow): SessionRecord {
  return { ...row, remember: row.remember === 1 };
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
      resetAt: typeof data.resetAt === 'string' && data.resetAt.length > 0 ? data.resetAt : null,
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

/** Снимок → вход полной замены (используется при откате и CLI-обновлениях). */
export function nodeInputFromDetail(detail: NodeDetail): NodeInput {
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
  /** Узлы, видимые читателю: published/soon в опубликованных ветвях. */
  listPublicNodes(): NodeRow[];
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
  /** Все старые ID из таблицы алиасов: новые ID не должны с ними пересекаться. */
  listNodeAliasOldIds(): string[];
  /** Идемпотентная запись алиаса oldId → newId. */
  insertNodeAlias(oldId: string, newId: string, now?: string): void;
  /** Записывает ревизию текущего состояния узла (используется reorder и seed CLI). */
  recordNodeRevision(nodeId: string, reason: RevisionReason, now?: string): void;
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

  // --- Пользователи (ADR-001) -------------------------------------------------
  /** Создаёт пользователя; дубликат login_norm пробрасывает ошибку UNIQUE. */
  createUser(input: CreateUserInput): UserRecord;
  findUserByLoginNorm(loginNorm: string): UserRecord | undefined;
  findUserById(id: string): UserRecord | undefined;
  /** Список для админки: без deleted по умолчанию, сортировки login/createdAt/lastLoginAt. */
  listUsers(options?: ListUsersOptions): UserRecord[];
  /** Количество с той же фильтрацией (query/status), что и listUsers. */
  countUsers(options?: Pick<ListUsersOptions, 'query' | 'status' | 'includeDeleted'>): number;
  patchAdminFields(id: string, fields: AdminUserFields): number;
  setBlocked(id: string, blockedAt: string | null): number;
  softDeleteUser(id: string, deletedAt: string): number;
  restoreUser(id: string): number;
  markClaimed(id: string, claimedAt: string): number;
  touchLastLogin(id: string, lastLoginAt: string): number;
  /** Смена роли (CLI promote волны 1). */
  setUserRole(id: string, role: UserRole): number;

  // --- Сессии: в БД только хэш токена ----------------------------------------
  insertSession(input: InsertSessionInput): void;
  /** Сессия вместе с минимальными полями пользователя (роль, блокировка, удаление). */
  getSessionByHash(tokenHash: string): SessionWithUser | undefined;
  revokeSession(tokenHash: string, now?: string): number;
  /** Сдвигает last_seen_at сессии (частая запись регулируется auth-слоем). */
  touchSessionLastSeen(tokenHash: string, lastSeenAt: string): number;
  /** Отзывает только активные сессии указанного пользователя. */
  revokeAllSessions(userId: string, now?: string): number;
  listSessions(userId: string): SessionRecord[];
  /** Удаляет только истёкшие сессии (expires_at <= now). */
  purgeExpiredSessions(now?: string): number;

  // --- Попытки квизов и активность по дням -----------------------------------
  insertQuizAttempt(input: QuizAttemptInput): QuizAttemptRow;
  listQuizAttempts(userId: string, options?: { limit?: number }): QuizAttemptRow[];
  /** Лучший балл пользователя по узлу; null — попыток не было. */
  getBestQuizScore(userId: string, nodeId: string): number | null;
  /**
   * Сводка по всем попыткам: количество, средний балл (null — попыток нет)
   * и число уникальных узлов с пройденной попыткой (passed = 1 на момент
   * попытки; повторные сдачи и провалы счётчик не увеличивают).
   */
  quizAttemptSummary(userId: string): {
    count: number;
    averageScore: number | null;
    passedQuizCount: number;
  };
  /** Лучший балл по каждому узлу из quiz_attempts (MAX(score) GROUP BY node_id). */
  bestQuizScores(userId: string): Record<string, number>;
  /** Количество попыток пользователя. */
  countQuizAttempts(userId: string): number;
  /** Удаляет все попытки пользователя (reset прогресса в админке). */
  deleteQuizAttempts(userId: string): number;
  /** Удаляет все попытки всех пользователей (legacy reset прогресса). */
  deleteAllQuizAttempts(): number;
  /** Активные сессии по пользователям: userId → количество. */
  activeSessionCounts(now: string): Record<string, number>;
  /** Число попыток по пользователям: userId → количество. */
  quizAttemptCountsByUser(): Record<string, number>;
  /** Последний день активности по пользователям: userId → MAX(day). */
  lastActivityDaysByUser(): Record<string, string>;
  /** Идемпотентный upsert дня: переданные поля заменяют значения, прочие сохраняются. */
  upsertActivityDay(userId: string, day: string, values?: ActivityDayInput): void;
  /** Инкрементальный upsert дня: переданные значения прибавляются к накопленным. */
  addActivityDay(userId: string, day: string, values: ActivityDayInput): void;
  listActivityDays(
    userId: string,
    range?: { from?: string; to?: string },
  ): ActivityDayRow[];
  /** Последний день активности; null — активности не было. */
  lastActivityDay(userId: string): string | null;
  /** Удаляет все дни активности пользователя (reset прогресса в админке). */
  deleteActivityDays(userId: string): number;
  /** Удаляет все дни активности всех пользователей (legacy reset прогресса). */
  deleteAllActivityDays(): number;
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

  listPublicNodes(): NodeRow[] {
    const publishedBranchIds = new Set(
      this.listBranches(['published']).map((branch) => branch.id),
    );
    return this.listNodes({ statuses: ['published', 'soon'] }).filter((node) =>
      publishedBranchIds.has(node.branchId),
    );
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
    return this.db.transaction(() => {
      const changes = this.statements.get('DELETE FROM nodes WHERE id = ?').run(id).changes;
      if (changes > 0) {
        this.statements.get('DELETE FROM node_revisions WHERE node_id = ?').run(id);
        this.statements
          .get('DELETE FROM node_id_aliases WHERE old_id = ? OR new_id = ?')
          .run(id, id);
      }
      return changes;
    })();
  }

  getNodeAlias(oldId: string): string | undefined {
    return this.statements
      .get('SELECT new_id AS newId FROM node_id_aliases WHERE old_id = ?')
      .get<{ newId: string }>(oldId)?.newId;
  }

  listNodeAliasOldIds(): string[] {
    return this.statements
      .get('SELECT old_id AS oldId FROM node_id_aliases')
      .all<{ oldId: string }>()
      .map((row) => row.oldId);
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

  recordNodeRevision(nodeId: string, reason: RevisionReason, now = new Date().toISOString()): void {
    const row = this.getNode(nodeId);
    if (row) {
      this.recordRevision(toNodeDetail(row), reason, now);
    }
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

  // --- Пользователи ----------------------------------------------------------

  createUser(input: CreateUserInput): UserRecord {
    const id = input.id ?? randomUUID();
    const now = input.now ?? new Date().toISOString();
    this.statements
      .get(
        `INSERT INTO users (id, login, login_norm, password_hash, role, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.login, input.loginNorm, input.passwordHash, input.role ?? 'user', now);
    logDebug('db', 'user created', { userId: id });
    const created = this.findUserById(id);
    if (!created) {
      throw new Error('Не удалось прочитать созданного пользователя');
    }
    return created;
  }

  findUserByLoginNorm(loginNorm: string): UserRecord | undefined {
    return this.statements
      .get(`SELECT ${USER_COLUMNS} FROM users WHERE login_norm = ?`)
      .get<UserRecord>(loginNorm);
  }

  findUserById(id: string): UserRecord | undefined {
    return this.statements
      .get(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`)
      .get<UserRecord>(id);
  }

  listUsers(options: ListUsersOptions = {}): UserRecord[] {
    const sort: UserSortField = options.sort ?? 'login';
    const column = USER_SORT_COLUMNS[sort];
    const dir = (options.dir ?? (sort === 'login' ? 'asc' : 'desc')).toUpperCase();
    const page = Math.max(1, Math.floor(options.page ?? 1));
    const limit = Math.min(Math.max(Math.floor(options.limit ?? 50), 1), 200);
    const offset = (page - 1) * limit;
    const { where, params } = buildUserFilter(options);
    const query = (options.query ?? '').trim().normalize('NFC').toLowerCase();
    if (query !== '') {
      // SQLite lower() не понижает кириллицу: поиск по alias/loginNorm делаем в JS,
      // сохраняя SQL-сортировку и пагинацию после фильтра.
      const rows = this.statements
        .get(
          `SELECT ${USER_COLUMNS} FROM users ${where}
           ORDER BY (${column} IS NULL), ${column} ${dir}, id`,
        )
        .all<UserRecord>(...params);
      const matched = rows.filter(
        (user) =>
          user.loginNorm.includes(query) ||
          (user.adminAlias ?? '').normalize('NFC').toLowerCase().includes(query),
      );
      return matched.slice(offset, offset + limit);
    }
    params.push(limit, offset);
    return this.statements
      .get(
        `SELECT ${USER_COLUMNS} FROM users ${where}
         ORDER BY (${column} IS NULL), ${column} ${dir}, id
         LIMIT ? OFFSET ?`,
      )
      .all<UserRecord>(...params);
  }

  countUsers(
    options: Pick<ListUsersOptions, 'query' | 'status' | 'includeDeleted'> = {},
  ): number {
    const query = (options.query ?? '').trim().normalize('NFC').toLowerCase();
    if (query !== '') {
      const { where, params } = buildUserFilter(options);
      const rows = this.statements
        .get(`SELECT login_norm AS loginNorm, admin_alias AS adminAlias FROM users ${where}`)
        .all<{ loginNorm: string; adminAlias: string | null }>(...params);
      return rows.filter(
        (user) =>
          user.loginNorm.includes(query) ||
          (user.adminAlias ?? '').normalize('NFC').toLowerCase().includes(query),
      ).length;
    }
    const { where, params } = buildUserFilter(options);
    const row = this.statements
      .get(`SELECT COUNT(*) AS n FROM users ${where}`)
      .get<{ n: number }>(...params);
    return Number(row?.n ?? 0);
  }

  patchAdminFields(id: string, fields: AdminUserFields): number {
    const assignments: string[] = [];
    const params: SqlParam[] = [];
    if (fields.adminAlias !== undefined) {
      assignments.push('admin_alias = ?');
      params.push(fields.adminAlias);
    }
    if (fields.adminNote !== undefined) {
      assignments.push('admin_note = ?');
      params.push(fields.adminNote);
    }
    if (assignments.length === 0) {
      return 0;
    }
    params.push(id);
    const changes = this.statements
      .get(`UPDATE users SET ${assignments.join(', ')} WHERE id = ?`)
      .run(...params).changes;
    if (changes > 0) {
      logDebug('db', 'user admin fields updated', { userId: id });
    }
    return changes;
  }

  setBlocked(id: string, blockedAt: string | null): number {
    const changes = this.statements
      .get('UPDATE users SET blocked_at = ? WHERE id = ?')
      .run(blockedAt, id).changes;
    if (changes > 0) {
      logDebug('db', 'user block status changed', { userId: id });
    }
    return changes;
  }

  softDeleteUser(id: string, deletedAt: string): number {
    const changes = this.statements
      .get('UPDATE users SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL')
      .run(deletedAt, id).changes;
    if (changes > 0) {
      logDebug('db', 'user soft deleted', { userId: id });
    }
    return changes;
  }

  restoreUser(id: string): number {
    const changes = this.statements
      .get('UPDATE users SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL')
      .run(id).changes;
    if (changes > 0) {
      logDebug('db', 'user restored', { userId: id });
    }
    return changes;
  }

  markClaimed(id: string, claimedAt: string): number {
    const changes = this.statements
      .get('UPDATE users SET claimed_at = ? WHERE id = ?')
      .run(claimedAt, id).changes;
    if (changes > 0) {
      logDebug('db', 'user claimed', { userId: id });
    }
    return changes;
  }

  touchLastLogin(id: string, lastLoginAt: string): number {
    return this.statements
      .get('UPDATE users SET last_login_at = ? WHERE id = ?')
      .run(lastLoginAt, id).changes;
  }

  setUserRole(id: string, role: UserRole): number {
    const changes = this.statements
      .get('UPDATE users SET role = ? WHERE id = ?')
      .run(role, id).changes;
    if (changes > 0) {
      logDebug('db', 'user role changed', { userId: id });
    }
    return changes;
  }

  // --- Сессии ----------------------------------------------------------------

  insertSession(input: InsertSessionInput): void {
    const id = input.id ?? randomUUID();
    const createdAt = input.createdAt ?? new Date().toISOString();
    this.statements
      .get(
        `INSERT INTO sessions
           (id, user_id, token_hash, created_at, expires_at, remember, user_agent, ip)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.userId,
        input.tokenHash,
        createdAt,
        input.expiresAt,
        input.remember ? 1 : 0,
        input.userAgent ?? null,
        input.ip ?? null,
      );
    logDebug('db', 'session created', { userId: input.userId });
  }

  getSessionByHash(tokenHash: string): SessionWithUser | undefined {
    const row = this.statements
      .get(
        `SELECT s.id AS sessionId, s.user_id AS sessionUserId, s.token_hash AS tokenHash,
                s.created_at AS createdAt, s.expires_at AS expiresAt,
                s.last_seen_at AS lastSeenAt, s.remember, s.user_agent AS userAgent,
                s.ip, s.revoked_at AS revokedAt,
                u.login AS userLogin, u.role AS userRole,
                u.blocked_at AS userBlockedAt, u.deleted_at AS userDeletedAt
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`,
      )
      .get<{
        sessionId: string;
        sessionUserId: string;
        tokenHash: string;
        createdAt: string;
        expiresAt: string;
        lastSeenAt: string | null;
        remember: number;
        userAgent: string | null;
        ip: string | null;
        revokedAt: string | null;
        userLogin: string;
        userRole: UserRole;
        userBlockedAt: string | null;
        userDeletedAt: string | null;
      }>(tokenHash);
    if (!row) {
      return undefined;
    }
    return {
      session: {
        id: row.sessionId,
        userId: row.sessionUserId,
        tokenHash: row.tokenHash,
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
        lastSeenAt: row.lastSeenAt,
        remember: row.remember === 1,
        userAgent: row.userAgent,
        ip: row.ip,
        revokedAt: row.revokedAt,
      },
      user: {
        id: row.sessionUserId,
        login: row.userLogin,
        role: row.userRole,
        blockedAt: row.userBlockedAt,
        deletedAt: row.userDeletedAt,
      },
    };
  }

  revokeSession(tokenHash: string, now = new Date().toISOString()): number {
    return this.statements
      .get('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL')
      .run(now, tokenHash).changes;
  }

  touchSessionLastSeen(tokenHash: string, lastSeenAt: string): number {
    return this.statements
      .get('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?')
      .run(lastSeenAt, tokenHash).changes;
  }

  revokeAllSessions(userId: string, now = new Date().toISOString()): number {
    const changes = this.statements
      .get('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(now, userId).changes;
    logDebug('db', 'sessions revoked', { userId, count: changes });
    return changes;
  }

  listSessions(userId: string): SessionRecord[] {
    return this.statements
      .get(
        `SELECT ${SESSION_COLUMNS} FROM sessions WHERE user_id = ?
         ORDER BY created_at DESC, id DESC`,
      )
      .all<SessionRow>(userId)
      .map(toSessionRecord);
  }

  purgeExpiredSessions(now = new Date().toISOString()): number {
    const changes = this.statements
      .get('DELETE FROM sessions WHERE expires_at <= ? OR revoked_at IS NOT NULL')
      .run(now).changes;
    if (changes > 0) {
      logDebug('db', 'expired sessions purged', { count: changes });
    }
    return changes;
  }

  // --- Попытки квизов и активность -------------------------------------------

  insertQuizAttempt(input: QuizAttemptInput): QuizAttemptRow {
    const createdAt = input.now ?? new Date().toISOString();
    const result = this.statements
      .get(
        `INSERT INTO quiz_attempts (user_id, node_id, score, passed, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(input.userId, input.nodeId, input.score, input.passed ? 1 : 0, createdAt);
    return {
      id: Number(result.lastInsertRowid),
      userId: input.userId,
      nodeId: input.nodeId,
      score: input.score,
      passed: input.passed,
      createdAt,
    };
  }

  listQuizAttempts(userId: string, options: { limit?: number } = {}): QuizAttemptRow[] {
    const limit = Math.min(Math.max(Math.floor(options.limit ?? 20), 1), 200);
    return this.statements
      .get(
        `SELECT id, user_id AS userId, node_id AS nodeId, score, passed, created_at AS createdAt
         FROM quiz_attempts WHERE user_id = ?
         ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
      .all<{
        id: number;
        userId: string;
        nodeId: string;
        score: number;
        passed: number;
        createdAt: string;
      }>(userId, limit)
      .map((row) => ({ ...row, passed: row.passed === 1 }));
  }

  getBestQuizScore(userId: string, nodeId: string): number | null {
    const row = this.statements
      .get('SELECT MAX(score) AS best FROM quiz_attempts WHERE user_id = ? AND node_id = ?')
      .get<{ best: number | null }>(userId, nodeId);
    return row?.best ?? null;
  }

  quizAttemptSummary(userId: string): {
    count: number;
    averageScore: number | null;
    passedQuizCount: number;
  } {
    const row = this.statements
      .get(
        `SELECT COUNT(*) AS count, AVG(score) AS average,
                COUNT(DISTINCT CASE WHEN passed = 1 THEN node_id END) AS passedQuizCount
         FROM quiz_attempts WHERE user_id = ?`,
      )
      .get<{ count: number; average: number | null; passedQuizCount: number | null }>(userId);
    return {
      count: Number(row?.count ?? 0),
      averageScore: row?.average === null || row?.average === undefined ? null : Number(row.average),
      passedQuizCount: Number(row?.passedQuizCount ?? 0),
    };
  }

  bestQuizScores(userId: string): Record<string, number> {
    const rows = this.statements
      .get(
        `SELECT node_id AS nodeId, MAX(score) AS best FROM quiz_attempts
         WHERE user_id = ? GROUP BY node_id`,
      )
      .all<{ nodeId: string; best: number }>(userId);
    const scores: Record<string, number> = {};
    for (const row of rows) {
      scores[row.nodeId] = Number(row.best);
    }
    return scores;
  }

  countQuizAttempts(userId: string): number {
    const row = this.statements
      .get('SELECT COUNT(*) AS n FROM quiz_attempts WHERE user_id = ?')
      .get<{ n: number }>(userId);
    return Number(row?.n ?? 0);
  }

  deleteQuizAttempts(userId: string): number {
    return this.statements
      .get('DELETE FROM quiz_attempts WHERE user_id = ?')
      .run(userId).changes;
  }

  deleteAllQuizAttempts(): number {
    return this.statements.get('DELETE FROM quiz_attempts').run().changes;
  }

  activeSessionCounts(now: string): Record<string, number> {
    const rows = this.statements
      .get(
        `SELECT user_id AS userId, COUNT(*) AS n FROM sessions
         WHERE revoked_at IS NULL AND expires_at > ? GROUP BY user_id`,
      )
      .all<{ userId: string; n: number }>(now);
    const counts: Record<string, number> = {};
    for (const row of rows) {
      counts[row.userId] = Number(row.n);
    }
    return counts;
  }

  quizAttemptCountsByUser(): Record<string, number> {
    const rows = this.statements
      .get('SELECT user_id AS userId, COUNT(*) AS n FROM quiz_attempts GROUP BY user_id')
      .all<{ userId: string; n: number }>();
    const counts: Record<string, number> = {};
    for (const row of rows) {
      counts[row.userId] = Number(row.n);
    }
    return counts;
  }

  lastActivityDaysByUser(): Record<string, string> {
    const rows = this.statements
      .get('SELECT user_id AS userId, MAX(day) AS day FROM activity_days GROUP BY user_id')
      .all<{ userId: string; day: string | null }>();
    const days: Record<string, string> = {};
    for (const row of rows) {
      if (row.day !== null) {
        days[row.userId] = row.day;
      }
    }
    return days;
  }

  upsertActivityDay(userId: string, day: string, values: ActivityDayInput = {}): void {
    const xpGained = values.xpGained ?? null;
    const nodesCompleted = values.nodesCompleted ?? null;
    this.statements
      .get(
        `INSERT INTO activity_days (user_id, day, xp_gained, nodes_completed)
         VALUES (?, ?, COALESCE(?, 0), COALESCE(?, 0))
         ON CONFLICT(user_id, day) DO UPDATE SET
           xp_gained = COALESCE(?, activity_days.xp_gained),
           nodes_completed = COALESCE(?, activity_days.nodes_completed)`,
      )
      .run(userId, day, xpGained, nodesCompleted, xpGained, nodesCompleted);
  }

  addActivityDay(userId: string, day: string, values: ActivityDayInput): void {
    const xpGained = Math.max(0, values.xpGained ?? 0);
    const nodesCompleted = Math.max(0, values.nodesCompleted ?? 0);
    this.statements
      .get(
        `INSERT INTO activity_days (user_id, day, xp_gained, nodes_completed)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, day) DO UPDATE SET
           xp_gained = activity_days.xp_gained + excluded.xp_gained,
           nodes_completed = activity_days.nodes_completed + excluded.nodes_completed`,
      )
      .run(userId, day, xpGained, nodesCompleted);
  }

  listActivityDays(
    userId: string,
    range: { from?: string; to?: string } = {},
  ): ActivityDayRow[] {
    const conditions = ['user_id = ?'];
    const params: SqlParam[] = [userId];
    if (range.from !== undefined) {
      conditions.push('day >= ?');
      params.push(range.from);
    }
    if (range.to !== undefined) {
      conditions.push('day <= ?');
      params.push(range.to);
    }
    return this.statements
      .get(
        `SELECT user_id AS userId, day, xp_gained AS xpGained,
                nodes_completed AS nodesCompleted
         FROM activity_days WHERE ${conditions.join(' AND ')} ORDER BY day`,
      )
      .all<ActivityDayRow>(...params);
  }

  lastActivityDay(userId: string): string | null {
    const row = this.statements
      .get('SELECT MAX(day) AS day FROM activity_days WHERE user_id = ?')
      .get<{ day: string | null }>(userId);
    return row?.day ?? null;
  }

  deleteActivityDays(userId: string): number {
    return this.statements
      .get('DELETE FROM activity_days WHERE user_id = ?')
      .run(userId).changes;
  }

  deleteAllActivityDays(): number {
    return this.statements.get('DELETE FROM activity_days').run().changes;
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

  // Любая существующая БД старой версии (v1..v4): перед применением схемы
  // сохраняем копию. Свежая пустая БД (version 0) копии не требует,
  // для ':memory:' копия невозможна и не нужна.
  if (currentVersion > 0 && currentVersion < SCHEMA_VERSION && config.dbFile !== ':memory:') {
    backupSchemaBeforeMigration(db, config.dbFile, currentVersion);
  }

  // Миграции до применения schema.sql: старые таблицы nodes не содержат
  // sort_order/version, поэтому индексы и код версии требуют ALTER.
  migrateNodesSortOrder(db);
  migrateNodesVersion(db);

  const schemaPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'schema.sql');
  db.exec(readFileSync(schemaPath, 'utf8'));
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);

  if (currentVersion < SCHEMA_VERSION) {
    logInfo('db', 'schema migrated', {
      fromVersion: currentVersion,
      toVersion: SCHEMA_VERSION,
      file: config.dbFile,
    });
  }

  logWarnIfNoForeignKeys(db);
  return new SqliteStore(db);
}

/** Локальная метка для имени бэкапа: ДД.ММ.ГГГГ-HHMMSS (не UTC). */
function backupStamp(now: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

/**
 * Копия файловой БД перед миграцией схемы: VACUUM INTO в каталог `backups`
 * рядом с файлом БД. Путь экранируется как SQL-литерал; секретов в имени нет.
 * Ошибка копирования не блокирует миграцию (она аддитивна), но пишется в лог.
 */
function backupSchemaBeforeMigration(
  db: SqliteDatabase,
  dbFile: string,
  fromVersion: number,
): void {
  const backupsDir = join(dirname(dbFile), 'backups');
  try {
    mkdirSync(backupsDir, { recursive: true });
    const stamp = backupStamp(new Date());
    let target = join(backupsDir, `app-v${fromVersion}-${stamp}.db`);
    let suffix = 1;
    while (existsSync(target)) {
      target = join(backupsDir, `app-v${fromVersion}-${stamp}-${suffix}.db`);
      suffix += 1;
    }
    // SQLite не понимает backslash-escapes: экранируем только одинарные кавычки.
    db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
    logInfo('db', 'schema backup created', {
      fromVersion,
      toVersion: SCHEMA_VERSION,
      backupFile: target,
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    logWarn('db', 'schema backup failed, migration continues', { fromVersion, reason });
  }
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
