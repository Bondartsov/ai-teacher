import { emptyProgress } from '@skill-tree/shared';
import type {
  ActivityDayRecord,
  AdminUser,
  QuizAttemptRecord,
  UserStats,
} from '@skill-tree/shared';
import { readAdminToken } from './adminToken';
import { ru } from '@/locales/ru';
import {
  isRecord,
  QUIZ_PASS_THRESHOLD,
  type Achievement,
  type AchievementInput,
  type AdminProgressRecord,
  type BatchTextInput,
  type BatchTextResult,
  type Branch,
  type BranchInput,
  type ImportResult,
  type NodeDetail,
  type NodeInput,
  type NodePatchInput,
  type NodeRevision,
  type NodeRevisionReason,
  type ProgressPayload,
  type Quiz,
  type ReorderNodesInput,
  type ReorderResult,
  type SearchHit,
  type TreeResponse,
  type TreeNode,
  type ValidateIssue,
  type ValidateReport,
} from './types';

/* ─────────────────────────────────────────────────────────────
   Ошибки и логирование
   ───────────────────────────────────────────────────────────── */

type LogLevel = 'debug' | 'info' | 'warn' | 'error';
type LogContext = Record<string, unknown>;

const LOG_PREFIX = '[skill-tree]';

/** Структурный лог. Никогда не принимает токен, заметки и содержимое узлов. */
function log(level: LogLevel, event: string, context: LogContext = {}): void {
  const record = {
    ts: new Date().toISOString(),
    level,
    event,
    ...context,
  };
  if (level === 'error') console.error(LOG_PREFIX, record);
  else if (level === 'warn') console.warn(LOG_PREFIX, record);
  else if (level === 'debug') console.debug(LOG_PREFIX, record);
  else console.info(LOG_PREFIX, record);
}

export interface ApiErrorOptions {
  status?: number;
  code?: string;
  details?: unknown;
  path?: string;
  requestId?: string | null;
  cause?: unknown;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly path?: string;
  readonly requestId?: string | null;

  constructor(message: string, options: ApiErrorOptions = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = options.status ?? 0;
    this.code = options.code ?? 'UNKNOWN';
    this.details = options.details;
    this.path = options.path;
    this.requestId = options.requestId ?? null;
    if (options.cause !== undefined) this.cause = options.cause;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/**
 * Обработчик 401 (N4 волны 5): регистрирует useAuthStore при создании,
 * чтобы сбой сессии сбрасывал store без циклических импортов api ↔ store.
 * Вызовы bootstrap/login/register исключены: их 401 — ожидаемый сценарий
 * входа, а не протухшая сессия.
 */
let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

const UNAUTHORIZED_EXEMPT_PATHS = new Set(['/api/auth/login', '/api/auth/register', '/api/auth/me']);

function notifyUnauthorized(path: string): void {
  if (UNAUTHORIZED_EXEMPT_PATHS.has(path)) return;
  try {
    unauthorizedHandler?.();
  } catch {
    // Сброс сессии не должен маскировать исходную ошибку запроса.
  }
}

/** Человеческое сообщение для тоста: серверное или из локали. */
export function errorMessage(error: unknown): string {
  if (isApiError(error)) {
    if (error.code === 'NETWORK') return ru.errors.network;
    if (error.status === 401) return ru.errors.unauthorized;
    if (error.status === 404) return ru.errors.notFound;
    return error.message || ru.errors.unknown;
  }
  if (error instanceof Error && error.message) return error.message;
  return ru.errors.unknown;
}

/* ─────────────────────────────────────────────────────────────
   Транспорт
   ───────────────────────────────────────────────────────────── */

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  admin?: boolean;
  /** Дополнительные заголовки (например, If-None-Match). */
  headers?: Record<string, string>;
  /** Получить заголовки ответа до разбора тела (ETag). */
  onHeaders?: (headers: Headers) => void;
  /** 304 вернуть как значение, а не как ошибку. */
  notModifiedAsValue?: boolean;
  /** Только для первичной проверки токена: не пишем в sessionStorage до успеха. */
  tokenOverride?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 25_000;

function requireAdminToken(): string {
  const token = readAdminToken();
  if (!token) {
    throw new ApiError(ru.errors.adminTokenRequired, {
      status: 401,
      code: 'UNAUTHORIZED',
    });
  }
  return token;
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const started = performance.now();
  const controller = new AbortController();
  const timeout = window.setTimeout(
    () => controller.abort(new DOMException('timeout', 'TimeoutError')),
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );

  const onExternalAbort = () => controller.abort(options.signal?.reason);
  if (options.signal) {
    if (options.signal.aborted) onExternalAbort();
    else options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const headers: Record<string, string> = { Accept: 'application/json', ...options.headers };
  let usedAdminToken = false;
  // CSRF-маркер ADR-001: сервер требует его на не-GET с cookie-сессией;
  // для запросов по админ-токену заголовок безвреден.
  if (method !== 'GET') headers['X-Requested-With'] = 'fetch';
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.admin) {
    if (options.tokenOverride !== undefined) {
      // Первичная проверка токена (TokenGate): токен обязателен в заголовке.
      headers['X-Admin-Token'] = options.tokenOverride.trim() || requireAdminToken();
      usedAdminToken = true;
    } else {
      // Обычный админ-запрос: токен добавляем, если он есть (sessionStorage);
      // без токена запрос идёт по cookie admin-сессии (волна 5), сервер
      // сам решает по adminGuard. Пустой токен не требуем и не шлём.
      const token = readAdminToken();
      if (token) {
        headers['X-Admin-Token'] = token;
        usedAdminToken = true;
      }
    }
  }

  try {
    const response = await fetch(path, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
      credentials: 'same-origin',
      cache: 'no-store',
    });

    options.onHeaders?.(response.headers);
    // 304 — не ошибка: вызывающий сам решит, использовать ли кэш (Q7).
    if (response.status === 304 && options.notModifiedAsValue) {
      log('debug', 'api.not_modified', {
        path,
        method,
        durationMs: Math.round(performance.now() - started),
      });
      return { notModified: true } as T;
    }

    const requestId = response.headers.get('x-request-id');
    const contentType = response.headers.get('content-type') ?? '';
    const isJson = contentType.includes('application/json');
    const payload: unknown = response.status === 204 ? undefined : isJson ? await response.json() : await response.text();

    if (!response.ok) {
      const envelope = isRecord(payload) && isRecord(payload.error) ? payload.error : null;
      const message =
        (envelope && typeof envelope.message === 'string' && envelope.message) ||
        (typeof payload === 'string' && payload.trim() ? payload.trim() : ru.errors.server);
      const code = envelope && typeof envelope.code === 'string' ? envelope.code : `HTTP_${response.status}`;
      const details = envelope?.details;
      log('warn', 'api.error', {
        path,
        method,
        status: response.status,
        code,
        requestId,
        durationMs: Math.round(performance.now() - started),
      });
      // 401 по админ-токену — это не истёкшая пользовательская сессия:
      // не разлогиниваем основной аккаунт из-за неверного/старого токена.
      if (response.status === 401 && !usedAdminToken) notifyUnauthorized(path);
      throw new ApiError(message, {
        status: response.status,
        code,
        details,
        path,
        requestId,
      });
    }

    if (method !== 'GET') {
      log('info', 'api.mutation', {
        path,
        method,
        status: response.status,
        durationMs: Math.round(performance.now() - started),
      });
    }

    return payload as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (controller.signal.aborted) {
      const timeoutHit = controller.signal.reason instanceof DOMException;
      const message = timeoutHit ? ru.errors.network : 'Запрос отменён';
      log(timeoutHit ? 'warn' : 'debug', 'api.aborted', {
        path,
        method,
        timeoutHit,
      });
      throw new ApiError(message, {
        status: 0,
        code: timeoutHit ? 'TIMEOUT' : 'ABORTED',
        path,
        cause: error,
      });
    }
    log('error', 'api.network_failure', {
      path,
      method,
      durationMs: Math.round(performance.now() - started),
      reason: error instanceof Error ? error.name : 'unknown',
    });
    throw new ApiError(ru.errors.network, {
      status: 0,
      code: 'NETWORK',
      path,
      cause: error,
    });
  } finally {
    window.clearTimeout(timeout);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
}

/* ─────────────────────────────────────────────────────────────
   Нормализация ответов (сервер может отдать data-обёртку)
   ───────────────────────────────────────────────────────────── */

function unwrap(value: unknown): unknown {
  if (isRecord(value) && 'data' in value && value.data !== undefined && !('branches' in value) && !('nodes' in value)) {
    return value.data;
  }
  return value;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  return asArray(value).filter((item): item is string => typeof item === 'string');
}

function asBooleanArray(value: unknown): boolean[] {
  return asArray(value).filter((item): item is boolean => typeof item === 'boolean');
}

function normalizeTree(raw: unknown): TreeResponse {
  const value = unwrap(raw);
  let branches: Branch[] = [];
  let nodes: TreeNode[] = [];
  let achievements: Achievement[] = [];
  // Q3: старый сервер без поля — работаем по дефолту из shared, не по литералу.
  const thresholdSource = isRecord(value) ? value.quizPassThreshold : undefined;
  const quizPassThreshold = Math.min(
    100,
    Math.max(1, Math.round(asNumber(thresholdSource, QUIZ_PASS_THRESHOLD))),
  );

  if (Array.isArray(value)) {
    const first = value[0];
    if (isRecord(first) && 'branchId' in first) nodes = value as TreeNode[];
    else branches = value as Branch[];
  } else if (isRecord(value)) {
    branches = asArray(value.branches) as Branch[];
    nodes = asArray(value.nodes) as TreeNode[];
    achievements = asArray(value.achievements) as Achievement[];
    if (nodes.length === 0 && branches.length > 0) {
      const nested: TreeNode[] = [];
      for (const branch of branches) {
        const maybeNodes = (branch as unknown as { nodes?: unknown }).nodes;
        if (Array.isArray(maybeNodes)) nested.push(...(maybeNodes as TreeNode[]));
      }
      if (nested.length > 0) nodes = nested;
    }
  }

  return {
    branches: branches.filter((branch) => branch && typeof branch.id === 'string'),
    nodes: nodes.filter((node) => node && typeof node.id === 'string'),
    achievements: achievements.filter((item) => item && typeof item.id === 'string'),
    quizPassThreshold,
  };
}

export function normalizeProgress(raw: unknown): ProgressPayload {
  const base = emptyProgress() as unknown as ProgressPayload;
  const value = isRecord(unwrap(raw)) ? (unwrap(raw) as Record<string, unknown>) : {};
  const practiceRaw = isRecord(value.practiceChecklists) ? value.practiceChecklists : {};
  const notesRaw = isRecord(value.notes) ? value.notes : {};
  const quizRaw = isRecord(value.quizPassed) ? value.quizPassed : {};

  const practiceChecklists: Record<string, boolean[]> = {};
  for (const [key, list] of Object.entries(practiceRaw)) practiceChecklists[key] = asBooleanArray(list);

  const notes: Record<string, string> = {};
  for (const [key, text] of Object.entries(notesRaw)) if (typeof text === 'string') notes[key] = text;

  const quizPassed: Record<string, number> = {};
  for (const [key, score] of Object.entries(quizRaw)) {
    if (typeof score === 'number' && Number.isFinite(score)) quizPassed[key] = score;
  }

  return {
    ...base,
    completedNodes: asStringArray(value.completedNodes),
    practiceChecklists,
    notes,
    spentSkillPoints: asStringArray(value.spentSkillPoints),
    quizPassed,
    seenAchievements: asStringArray(value.seenAchievements),
    lastVisit: asString(value.lastVisit, asString(base.lastVisit, new Date().toISOString())),
    formulaVersion: asNumber(value.formulaVersion, asNumber(base.formulaVersion, 1)),
    revision: asNumber(value.revision, asNumber(base.revision, 0)),
    resetAt: typeof value.resetAt === 'string' && value.resetAt.length > 0 ? value.resetAt : null,
  };
}

function normalizeNodeDetail(raw: unknown): NodeDetail {
  const value = isRecord(unwrap(raw)) ? (unwrap(raw) as Record<string, unknown>) : {};
  const node = value as unknown as NodeDetail;
  return {
    ...node,
    id: asString(node.id),
    branchId: asString(node.branchId),
    title: asString(node.title),
    summary: asString(node.summary),
    tier: asNumber(node.tier, 1),
    xp: asNumber(node.xp, 0),
    requires: asStringArray(node.requires),
    requiredLevel: asNumber(node.requiredLevel, 1),
    positionX: asNumber(node.positionX, 0),
    positionY: asNumber(node.positionY, 0),
    status: (node.status ?? 'draft') as NodeDetail['status'],
    achievementId: asString(node.achievementId) || null,
    contentMd: asString(value.contentMd),
    practiceMd: asString(value.practiceMd),
    resourcesMd: asString(value.resourcesMd),
    quiz: asArray(value.quiz) as Quiz[],
    version: asNumber(value.version, 1),
  };
}

function normalizeRevision(raw: unknown): NodeRevision | null {
  if (!isRecord(raw) || typeof raw.version !== 'number') return null;
  return {
    version: raw.version,
    snapshot: normalizeNodeDetail(raw.snapshot),
    changedBy: asString(raw.changedBy, 'admin'),
    changedAt: asString(raw.changedAt),
    reason: (typeof raw.reason === 'string' ? raw.reason : null) as NodeRevisionReason | null,
  };
}

function normalizeIssues(raw: unknown): ValidateIssue[] {
  const value = unwrap(raw);
  const list = Array.isArray(value) ? value : isRecord(value) ? asArray(value.issues ?? value.errors) : [];
  return list
    .filter(isRecord)
    .map((item) => {
      const rawSeverity = asString(item.severity, asString(item.level, 'warning'));
      const severity: ValidateIssue['severity'] =
        rawSeverity === 'error' || rawSeverity === 'critical'
          ? 'error'
          : rawSeverity === 'info'
            ? 'info'
            : 'warning';
      return {
        severity,
        code: asString(item.code, 'ISSUE'),
        message: asString(item.message, ru.errors.unknown),
        // Сервер валидации отдаёт `entity`, а не `path` — без fallback колонка «Где» пуста.
        path: asString(item.path ?? item.entity ?? item.where ?? item.nodeId) || null,
      };
    });
}

function normalizeValidate(raw: unknown): ValidateReport {
  const value = isRecord(unwrap(raw)) ? (unwrap(raw) as Record<string, unknown>) : {};
  const issues = normalizeIssues(value);
  return {
    ok: asBoolean(value.ok, issues.every((issue) => issue.severity !== 'error')),
    issues,
    checkedAt: asString(value.checkedAt) || null,
  };
}

function normalizeCollection<T>(raw: unknown, key: string): T[] {
  const value = unwrap(raw);
  if (Array.isArray(value)) return value as T[];
  if (isRecord(value)) {
    if (Array.isArray(value[key])) return value[key] as T[];
    if (Array.isArray(value.items)) return value.items as T[];
    if (Array.isArray(value.records)) return value.records as T[];
  }
  return [];
}

function normalizeSearch(raw: unknown): SearchHit[] {
  const list = normalizeCollection<unknown>(raw, 'results');
  return list
    .map((item): SearchHit | null => {
      if (!isRecord(item)) return null;
      const nodeRaw = isRecord(item.node) ? item.node : item;
      if (typeof nodeRaw.id !== 'string') return null;
      const branch = isRecord(item.branch) ? item.branch : null;
      return {
        node: nodeRaw as unknown as TreeNode,
        branchTitle: asString(item.branchTitle ?? branch?.title) || null,
        snippet: asString(item.snippet ?? item.excerpt) || null,
      };
    })
    .filter((item): item is SearchHit => item !== null);
}

function normalizeAdminProgress(raw: unknown): AdminProgressRecord[] {
  const list = normalizeCollection<unknown>(raw, 'progress');
  return list
    .map((item, index): AdminProgressRecord | null => {
      if (!isRecord(item)) return null;
      const hasNested = isRecord(item.progress);
      const progress = normalizeProgress(hasNested ? item.progress : item);
      const user =
        asString(item.userId ?? item.user ?? item.username ?? item.id) ||
        `${ru.admin.progress.unknownUser} ${index + 1}`;
      return {
        id: asString(item.id, user),
        user,
        progress,
        updatedAt: asString(item.updatedAt ?? item.lastVisit) || null,
      };
    })
    .filter((item): item is AdminProgressRecord => item !== null);
}

function normalizeImportResult(raw: unknown): ImportResult {
  const value = isRecord(unwrap(raw)) ? (unwrap(raw) as Record<string, unknown>) : {};
  const imported = isRecord(value.imported) ? value.imported : {};
  return {
    ok: asBoolean(value.ok, true),
    mode: asString(value.mode, 'merge'),
    imported: {
      branches: asNumber(imported.branches),
      nodes: asNumber(imported.nodes),
      achievements: asNumber(imported.achievements),
    },
  };
}

/* ─────────────────────────────────────────────────────────────
   Публичные эндпоинты
   ───────────────────────────────────────────────────────────── */

export async function getTree(signal?: AbortSignal): Promise<TreeResponse> {
  return normalizeTree(await request<unknown>('/api/tree', { signal }));
}

export async function getTreeFull(signal?: AbortSignal): Promise<TreeResponse> {
  return normalizeTree(await request<unknown>('/api/tree/full', { admin: true, signal }));
}

/** Проверка токена до записи в sessionStorage. Токен не логируется и не попадает в URL. */
export async function adminVerify(token: string, signal?: AbortSignal): Promise<TreeResponse> {
  return normalizeTree(
    await request<unknown>('/api/tree/full', {
      admin: true,
      tokenOverride: token,
      signal,
      timeoutMs: 15_000,
    }),
  );
}

/** ETag-кэш полного содержимого узла: ключ учитывает админ-токен. */
interface CachedNode {
  etag: string;
  data: NodeDetail;
}

const nodeCache = new Map<string, CachedNode>();

function nodeCacheKey(id: string): string {
  return `${readAdminToken() ? 'admin' : 'public'}:${id}`;
}

/** Инвалидация ETag-кэша после сохранения/перезагрузки узла. */
export function clearNodeCache(id?: string): void {
  if (id === undefined) {
    nodeCache.clear();
    return;
  }
  for (const key of [...nodeCache.keys()]) {
    if (key === `public:${id}` || key === `admin:${id}`) nodeCache.delete(key);
  }
}

export async function getNode(id: string, signal?: AbortSignal): Promise<NodeDetail> {
  const cacheKey = nodeCacheKey(id);
  const cached = nodeCache.get(cacheKey);
  let responseEtag: string | null = null;
  try {
    const raw = await request<unknown>(`/api/node/${encodeURIComponent(id)}`, {
      signal,
      admin: Boolean(readAdminToken()),
      headers: cached ? { 'If-None-Match': cached.etag } : undefined,
      onHeaders: (responseHeaders) => {
        responseEtag = responseHeaders.get('etag');
      },
      notModifiedAsValue: true,
    });

    if (isRecord(raw) && raw.notModified === true && cached) {
      return cached.data;
    }

    const detail = normalizeNodeDetail(raw);
    if (responseEtag) nodeCache.set(cacheKey, { etag: responseEtag, data: detail });
    else nodeCache.delete(cacheKey);
    return detail;
  } catch (error) {
    // Черновик: публичный эндпоинт может ответить 404. Админ видит его из full-дерева.
    if (isApiError(error) && error.status === 404 && readAdminToken()) {
      const full = await getTreeFull(signal);
      const found = full.nodes.find((node) => node.id === id);
      if (found) {
        // tree/full уже содержит полный материал — не затираем его.
        return normalizeNodeDetail(found);
      }
    }
    throw error;
  }
}

export async function getProgress(signal?: AbortSignal): Promise<ProgressPayload> {
  return normalizeProgress(await request<unknown>('/api/progress', { signal }));
}

export async function putProgress(progress: ProgressPayload, signal?: AbortSignal): Promise<ProgressPayload> {
  return normalizeProgress(
    await request<unknown>('/api/progress', {
      method: 'PUT',
      body: progress,
      signal,
    }),
  );
}

export async function searchNodes(query: string, signal?: AbortSignal): Promise<SearchHit[]> {
  const q = query.trim();
  if (!q) return [];
  return normalizeSearch(
    await request<unknown>(`/api/search?q=${encodeURIComponent(q)}`, { signal }),
  );
}

/* ─────────────────────────────────────────────────────────────
   Админка (X-Admin-Token из sessionStorage)
   ───────────────────────────────────────────────────────────── */

export async function adminBranches(signal?: AbortSignal): Promise<Branch[]> {
  return normalizeCollection<Branch>(await request<unknown>('/api/admin/branches', { admin: true, signal }), 'branches');
}

export async function adminCreateBranch(input: BranchInput): Promise<Branch> {
  return (await request<unknown>('/api/admin/branches', {
    method: 'POST',
    body: input,
    admin: true,
  })) as Branch;
}

export async function adminUpdateBranch(id: string, input: BranchInput): Promise<Branch> {
  return (await request<unknown>(`/api/admin/branches/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: input,
    admin: true,
  })) as Branch;
}

export async function adminDeleteBranch(id: string): Promise<void> {
  await request<unknown>(`/api/admin/branches/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    admin: true,
  });
}

export async function adminNodes(signal?: AbortSignal, q = ''): Promise<NodeDetail[]> {
  const query = q.trim();
  const path = query ? `/api/admin/nodes?q=${encodeURIComponent(query)}` : '/api/admin/nodes';
  return normalizeCollection<NodeDetail>(await request<unknown>(path, { admin: true, signal }), 'nodes');
}

export async function adminCreateNode(input: NodeInput): Promise<NodeDetail> {
  return normalizeNodeDetail(
    await request<unknown>('/api/admin/nodes', {
      method: 'POST',
      body: input,
      admin: true,
    }),
  );
}

export async function adminUpdateNode(id: string, input: NodeInput): Promise<NodeDetail> {
  return normalizeNodeDetail(
    await request<unknown>(`/api/admin/nodes/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: input,
      admin: true,
    }),
  );
}

/**
 * Частичное сохранение узла с оптимистичной блокировкой.
 *
 * `expectedVersion` — версия, которую редактор загрузил/получил после
 * сохранения. При несовпадении сервер отвечает 409 VERSION_CONFLICT с
 * актуальными version/updatedAt; клиент не перезаписывает чужую правку.
 */
export async function adminPatchNode(
  id: string,
  patch: NodePatchInput,
  expectedVersion: number,
): Promise<NodeDetail> {
  return normalizeNodeDetail(
    await request<unknown>(`/api/admin/nodes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { ...patch, version: expectedVersion },
      admin: true,
    }),
  );
}

/** Алиас с именем из контракта плана: patchNode(id, patch, expectedVersion). */
export const patchNode = adminPatchNode;

/**
 * Массовая правка текстов: сервер применяет всю пачку в одной транзакции.
 * Лимит — 50 узлов за запрос (решение Q9).
 */
export async function adminBatchText(items: BatchTextInput[]): Promise<BatchTextResult> {
  const raw = await request<unknown>('/api/admin/nodes/batch-text', {
    method: 'POST',
    body: { items },
    admin: true,
  });
  const value = isRecord(raw) ? raw : {};
  return {
    ok: asBoolean(value.ok, true),
    count: asNumber(value.count),
    updated: asArray(value.updated).map((item) => normalizeNodeDetail(item)),
  };
}

export async function adminRevisions(id: string, signal?: AbortSignal): Promise<NodeRevision[]> {
  const raw = await request<unknown>(
    `/api/admin/nodes/${encodeURIComponent(id)}/revisions`,
    { admin: true, signal },
  );
  const list = isRecord(raw) ? asArray(raw.items) : asArray(raw);
  return list
    .map((item) => normalizeRevision(item))
    .filter((item): item is NodeRevision => item !== null);
}

/** Откат к ревизии: version в теле — ожидаемая версия узла (409 при несовпадении). */
export async function adminRestoreRevision(
  id: string,
  version: number,
  expectedVersion: number,
): Promise<NodeDetail> {
  return normalizeNodeDetail(
    await request<unknown>(
      `/api/admin/nodes/${encodeURIComponent(id)}/revisions/${version}/restore`,
      { method: 'POST', body: { version: expectedVersion }, admin: true },
    ),
  );
}

export async function adminDeleteNode(id: string): Promise<void> {
  await request<unknown>(`/api/admin/nodes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    admin: true,
  });
}

/**
 * Переупорядочивает узлы ветви и перенумеровывает ID.
 * В лог попадает только число узлов: сами ID/названия не логируются.
 */
export async function adminReorderNodes(input: ReorderNodesInput): Promise<ReorderResult> {
  const path = '/api/admin/nodes/reorder';
  log('info', 'api.mutation', {
    path,
    method: 'POST',
    branchId: input.branchId,
    count: input.orderedIds.length,
    renameIds: input.renameIds ?? true,
    dryRun: input.dryRun ?? false,
  });
  return (await request<unknown>(path, {
    method: 'POST',
    body: input,
    admin: true,
  })) as ReorderResult;
}

export async function adminAchievements(signal?: AbortSignal): Promise<Achievement[]> {
  return normalizeCollection<Achievement>(
    await request<unknown>('/api/admin/achievements', { admin: true, signal }),
    'achievements',
  );
}

export async function adminCreateAchievement(input: AchievementInput): Promise<Achievement> {
  return (await request<unknown>('/api/admin/achievements', {
    method: 'POST',
    body: input,
    admin: true,
  })) as Achievement;
}

export async function adminUpdateAchievement(id: string, input: AchievementInput): Promise<Achievement> {
  return (await request<unknown>(`/api/admin/achievements/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: input,
    admin: true,
  })) as Achievement;
}

export async function adminDeleteAchievement(id: string): Promise<void> {
  await request<unknown>(`/api/admin/achievements/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    admin: true,
  });
}

export async function adminValidate(signal?: AbortSignal): Promise<ValidateReport> {
  return normalizeValidate(
    await request<unknown>('/api/admin/validate', { method: 'POST', body: {}, admin: true, signal }),
  );
}

export async function adminExport(): Promise<unknown> {
  return unwrap(await request<unknown>('/api/admin/export', { admin: true, timeoutMs: 60_000 }));
}

export async function adminImport(mode: 'merge' | 'replace', data: unknown): Promise<ImportResult> {
  return normalizeImportResult(
    await request<unknown>('/api/admin/import', {
      method: 'POST',
      body: { mode, data },
      admin: true,
      timeoutMs: 60_000,
    }),
  );
}

export async function adminResetProgress(): Promise<void> {
  await request<unknown>('/api/admin/progress/reset', { method: 'POST', admin: true });
}

export async function adminProgress(signal?: AbortSignal): Promise<AdminProgressRecord[]> {
  return normalizeAdminProgress(await request<unknown>('/api/admin/progress', { admin: true, signal }));
}

/* ─────────────────────────────────────────────────────────────
   Админка пользователей (волна 5): формы ответов — серверные
   из routes/admin-users.ts, без домыслов.
   ───────────────────────────────────────────────────────────── */

/** Плоская строка списка: AdminUser + вычисленные сервером счётчики. */
export interface AdminUserListItem extends AdminUser {
  xp: number;
  level: number;
  completedCount: number;
  attemptsCount: number;
  lastActivityDay: string | null;
}

export interface AdminUsersListParams {
  query?: string;
  sort?: 'login' | 'createdAt' | 'lastLoginAt' | 'xp' | 'completedCount';
  order?: 'asc' | 'desc';
  page?: number;
  limit?: number;
  status?: 'active' | 'blocked' | 'deleted' | 'all';
}

export interface AdminUsersListResponse {
  items: AdminUserListItem[];
  total: number;
  page: number;
  limit: number;
}

export interface AdminUserDetail {
  user: AdminUser;
  stats: UserStats;
  progress: ProgressPayload;
  attempts: QuizAttemptRecord[];
  activity: ActivityDayRecord[];
}

export async function adminUsersList(
  params: AdminUsersListParams = {},
  signal?: AbortSignal,
): Promise<AdminUsersListResponse> {
  const query = new URLSearchParams();
  if (params.query?.trim()) query.set('query', params.query.trim());
  if (params.status) query.set('status', params.status);
  if (params.sort) query.set('sort', params.sort);
  if (params.order) query.set('order', params.order);
  if (params.page !== undefined) query.set('page', String(params.page));
  if (params.limit !== undefined) query.set('limit', String(params.limit));
  const suffix = query.toString() ? `?${query.toString()}` : '';
  return request<AdminUsersListResponse>(`/api/admin/users${suffix}`, { admin: true, signal });
}

export async function adminUserDetail(id: string, signal?: AbortSignal): Promise<AdminUserDetail> {
  return request<AdminUserDetail>(`/api/admin/users/${encodeURIComponent(id)}`, {
    admin: true,
    signal,
  });
}

export async function adminPatchUser(
  id: string,
  patch: { adminAlias?: string; adminNote?: string },
): Promise<{ user: AdminUser }> {
  return request<{ user: AdminUser }>(`/api/admin/users/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: patch,
    admin: true,
  });
}

export async function adminBlockUser(id: string): Promise<{ user: AdminUser }> {
  return request<{ user: AdminUser }>(`/api/admin/users/${encodeURIComponent(id)}/block`, {
    method: 'POST',
    body: {},
    admin: true,
  });
}

export async function adminUnblockUser(id: string): Promise<{ user: AdminUser }> {
  return request<{ user: AdminUser }>(`/api/admin/users/${encodeURIComponent(id)}/unblock`, {
    method: 'POST',
    body: {},
    admin: true,
  });
}

export async function adminDeleteUser(
  id: string,
  confirmLogin: string,
): Promise<{ user: AdminUser }> {
  return request<{ user: AdminUser }>(`/api/admin/users/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    body: { confirmLogin },
    admin: true,
  });
}

export async function adminRestoreUser(id: string): Promise<{ user: AdminUser }> {
  return request<{ user: AdminUser }>(`/api/admin/users/${encodeURIComponent(id)}/restore`, {
    method: 'POST',
    body: {},
    admin: true,
  });
}

export async function adminResetUserProgress(id: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(id)}/reset-progress`, {
    method: 'POST',
    body: {},
    admin: true,
  });
}

export async function adminRevokeUserSessions(id: string): Promise<void> {
  await request<void>(`/api/admin/users/${encodeURIComponent(id)}/revoke-sessions`, {
    method: 'POST',
    body: {},
    admin: true,
  });
}
