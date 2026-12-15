/**
 * Безопасное перетаскивание порядка узлов с автопереименованием ID.
 *
 * Контракт ответа и коды ошибок фиксированы админ-API. Ядро не зависит от
 * Fastify: маршрут только валидирует тело и превращает ReorderError в HTTP.
 *
 * Ключевые инварианты:
 * - переименование двухфазовое (все старые ID → уникальные temp → новые ID),
 *   поэтому swap не ломает PRIMARY KEY;
 * - связи переписываются по идентичности (idMap old→new), а не по позиции;
 * - dryRun не пишет ни одной строки;
 * - validates до коммита, при ошибках валидации транзакция откатывается.
 */

import { randomUUID } from 'node:crypto';
import type { Achievement, ProgressPayload } from '@skill-tree/shared';
import type { NodeRow, Store } from './db';
import { logInfo } from './logger';
import { validateGraph, type ValidationReport } from './validate';

/** Тело запроса после zod-валидации в маршруте. */
export interface ReorderInput {
  branchId: string;
  /** Ровно все узлы ветви без дублей, в целевом порядке. */
  orderedIds: string[];
  renameIds?: boolean;
  dryRun?: boolean;
}

/** Одна строка целевого порядка в ответе. */
export interface ReorderOrderItem {
  oldId: string;
  newId: string;
  sortOrder: number;
}

/** Сжатая валидация в ответе (полный report уходит только при 400). */
export interface ReorderValidation {
  ok: boolean;
  errors: number;
  warnings: number;
}

/** Успешный ответ POST /api/admin/nodes/reorder. */
export interface ReorderResult {
  ok: true;
  changed: boolean;
  idMap: Record<string, string>;
  order: ReorderOrderItem[];
  validation: ReorderValidation;
  progressUsers: number;
}

/** Ошибка ядра с кодом контракта и statuses для обработчика маршрута. */
export class ReorderError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly report?: ValidationReport,
  ) {
    super(message);
    this.name = 'ReorderError';
  }
}

interface NodeWrite {
  oldId: string;
  newId: string;
  sortOrder: number;
  requiresJson: string;
  quizJson: string;
  contentMd: string;
  practiceMd: string;
  resourcesMd: string;
}

interface ProgressWrite {
  userId: string;
  payload: ProgressPayload;
}

interface ReorderPlan {
  branchId: string;
  dryRun: boolean;
  idMap: Record<string, string>;
  renameMap: Map<string, string>;
  order: ReorderOrderItem[];
  nodeWrites: NodeWrite[];
  achievementWrites: Array<{ id: string; conditionJson: string }>;
  progressWrites: ProgressWrite[];
  validation: ValidationReport;
  changed: boolean;
}

const INVALID_JSON = Symbol('invalid-json');

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return INVALID_JSON;
  }
}

function escapeRegExp(value: string): string {
  const special = new Set(
    [46, 42, 43, 63, 94, 36, 123, 125, 40, 41, 91, 93, 92].map(
      (code) => String.fromCharCode(code),
    ),
  );
  const chars: string[] = [];
  for (const char of value) {
    if (special.has(char)) {
      chars.push(String.fromCharCode(92));
    }
    chars.push(char);
  }
  return chars.join('');
}

/** Старые ID первыми по длине: `a-01` не должен перехватывать `a-011`. */
function sortedIds(map: Map<string, string>): string[] {
  return [...map.keys()].sort((left, right) => right.length - left.length || left.localeCompare(right));
}

/** Переписывает requires по идентичности и убирает дубли, сохраняя порядок. */
function rewriteRequires(raw: string, map: Map<string, string>): string {
  const parsed = parseJson(raw);
  if (!Array.isArray(parsed)) {
    return raw;
  }
  const seen = new Set<string>();
  const result: unknown[] = [];
  for (const item of parsed) {
    const next = typeof item === 'string' ? (map.get(item) ?? item) : item;
    const key = JSON.stringify(next);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(next);
  }
  return JSON.stringify(result);
}

/** `<oldId>-qN` → `<newId>-qN`; остальные ID вопросов не трогаем. */
function rewriteQuizId(id: string, map: Map<string, string>): string {
  for (const oldId of sortedIds(map)) {
    const prefix = `${oldId}-q`;
    if (!id.startsWith(prefix)) {
      continue;
    }
    const suffix = id.slice(prefix.length);
    if (/^\d+$/.test(suffix)) {
      const newId = map.get(oldId) ?? oldId;
      return `${newId}-q${suffix}`;
    }
  }
  return id;
}

function rewriteQuiz(raw: string, map: Map<string, string>): string {
  const parsed = parseJson(raw);
  if (!Array.isArray(parsed)) {
    return raw;
  }
  let changed = false;
  const result = parsed.map((item) => {
    if (typeof item !== 'object' || item === null) {
      return item;
    }
    const question = item as Record<string, unknown>;
    if (typeof question.id !== 'string') {
      return item;
    }
    const nextId = rewriteQuizId(question.id, map);
    if (nextId === question.id) {
      return item;
    }
    changed = true;
    return { ...question, id: nextId };
  });
  return changed ? JSON.stringify(result) : raw;
}

/** В markdown трогаем только `?node=<id>` и `/node/<id>`. */
function rewriteMarkdown(markdown: string, map: Map<string, string>): string {
  if (map.size === 0 || markdown === '') {
    return markdown;
  }
  const alternatives = sortedIds(map).map(escapeRegExp).join('|');
  if (alternatives === '') {
    return markdown;
  }
  const pattern = new RegExp(`(\\?node=|/node/)(${alternatives})(?![a-zA-Z0-9_-])`, 'g');
  return markdown.replace(pattern, (whole, prefix: string, id: string) => {
    const next = map.get(id);
    return next === undefined ? whole : `${prefix}${next}`;
  });
}

/** В conditionJson заменяем строковые значения, ровно равные oldId. */
function rewriteConditionJson(raw: string, map: Map<string, string>): string {
  const parsed = parseJson(raw);
  if (parsed === INVALID_JSON) {
    return raw;
  }
  let changed = false;
  const walk = (value: unknown): unknown => {
    if (typeof value === 'string') {
      const next = map.get(value);
      if (next === undefined) {
        return value;
      }
      changed = true;
      return next;
    }
    if (Array.isArray(value)) {
      return value.map(walk);
    }
    if (typeof value === 'object' && value !== null) {
      const result: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) {
        result[key] = walk(item);
      }
      return result;
    }
    return value;
  };
  const next = walk(parsed);
  return changed ? JSON.stringify(next) : raw;
}

interface RemapResult<T> {
  value: T;
  changed: boolean;
}

function remapIds(values: string[], map: Map<string, string>): RemapResult<string[]> {
  const seen = new Set<string>();
  const result: string[] = [];
  let changed = false;
  for (const value of values) {
    const next = map.get(value) ?? value;
    if (next !== value) {
      changed = true;
    }
    if (!seen.has(next)) {
      seen.add(next);
      result.push(next);
    }
  }
  return { value: changed ? result : values, changed };
}

function sameFlags(left: boolean[], right: boolean[]): boolean {
  return left.length === right.length && left.every((flag, index) => flag === right[index]);
}

function remapChecklists(
  record: Record<string, boolean[]>,
  map: Map<string, string>,
): RemapResult<Record<string, boolean[]>> {
  const result: Record<string, boolean[]> = {};
  let changed = false;
  for (const [key, flags] of Object.entries(record)) {
    const next = map.get(key) ?? key;
    if (next !== key) {
      changed = true;
    }
    const previous = result[next];
    if (previous === undefined) {
      result[next] = [...flags];
      continue;
    }
    const length = Math.max(previous.length, flags.length);
    const merged: boolean[] = [];
    for (let index = 0; index < length; index += 1) {
      merged.push(previous[index] === true || flags[index] === true);
    }
    if (!sameFlags(previous, merged)) {
      changed = true;
    }
    result[next] = merged;
  }
  return { value: changed ? result : record, changed };
}

/** Коллизия заметок: побеждает первая непустая в порядке обхода. */
function remapNotes(
  record: Record<string, string>,
  map: Map<string, string>,
): RemapResult<Record<string, string>> {
  const result: Record<string, string> = {};
  let changed = false;
  for (const [key, text] of Object.entries(record)) {
    const next = map.get(key) ?? key;
    if (next !== key) {
      changed = true;
    }
    const previous = result[next];
    if (previous === undefined) {
      result[next] = text;
    } else if (previous.trim() === '' && text.trim() !== '') {
      result[next] = text;
      changed = true;
    }
  }
  return { value: changed ? result : record, changed };
}

function remapQuizPassed(
  record: Record<string, number>,
  map: Map<string, string>,
): RemapResult<Record<string, number>> {
  const result: Record<string, number> = {};
  let changed = false;
  for (const [key, score] of Object.entries(record)) {
    const next = map.get(key) ?? key;
    if (next !== key) {
      changed = true;
    }
    const previous = result[next];
    if (previous === undefined) {
      result[next] = score;
    } else {
      const best = Math.max(previous, score);
      if (best !== previous) {
        changed = true;
      }
      result[next] = best;
    }
  }
  return { value: changed ? result : record, changed };
}

function rewriteProgress(current: ProgressPayload, map: Map<string, string>): RemapResult<ProgressPayload> {
  if (map.size === 0) {
    return { value: current, changed: false };
  }
  const completed = remapIds(current.completedNodes, map);
  const spent = remapIds(current.spentSkillPoints, map);
  const seen = remapIds(current.seenAchievements, map);
  const checklists = remapChecklists(current.practiceChecklists, map);
  const notes = remapNotes(current.notes, map);
  const quiz = remapQuizPassed(current.quizPassed, map);
  const value: ProgressPayload = {
    ...current,
    completedNodes: completed.value,
    spentSkillPoints: spent.value,
    seenAchievements: seen.value,
    practiceChecklists: checklists.value,
    notes: notes.value,
    quizPassed: quiz.value,
  };
  const changed =
    completed.changed ||
    spent.changed ||
    seen.changed ||
    checklists.changed ||
    notes.changed ||
    quiz.changed ||
    JSON.stringify(value) !== JSON.stringify(current);
  return { value, changed };
}

/** Строит план без записи и проверяет его валидатором. */
export function buildReorderPlan(store: Store, input: ReorderInput): ReorderPlan {
  const branch = store.getBranch(input.branchId);
  if (!branch) {
    throw new ReorderError(404, 'branch_not_found', `Ветка «${input.branchId}» не найдена`);
  }

  const allNodes = store.listNodes();
  const branchNodes = store.listNodes({ branchId: input.branchId });
  const byId = new Map(allNodes.map((node) => [node.id, node]));

  if (new Set(input.orderedIds).size !== input.orderedIds.length) {
    throw new ReorderError(400, 'invalid_order', 'orderedIds содержит дубликаты');
  }
  const expected = new Set(branchNodes.map((node) => node.id));
  const received = new Set(input.orderedIds);
  if (
    input.orderedIds.length !== expected.size ||
    [...expected].some((id) => !received.has(id)) ||
    [...received].some((id) => byId.get(id)?.branchId !== input.branchId)
  ) {
    throw new ReorderError(
      400,
      'set_mismatch',
      'orderedIds должен содержать ровно все узлы ветви без дублей',
    );
  }

  const rename = input.renameIds ?? true;
  const dryRun = input.dryRun ?? false;
  const padWidth = Math.max(2, String(input.orderedIds.length).length);
  const idMap: Record<string, string> = {};
  const order: ReorderOrderItem[] = [];
  const renameMap = new Map<string, string>();
  const targetOrder = new Map<string, number>();

  // Новые ID не должны пересекаться ни с текущими узлами, ни со старыми
  // ID из алиасов, иначе после перестановки нельзя однозначно отличить
  // устаревший ID клиента от актуального. Исключение — узел сохраняет
  // собственный прежний ID (oldId === newId) и этот ID не является алиасом.
  const aliasOldIds = new Set(store.listNodeAliasOldIds());
  const forbiddenIds = new Set<string>([...allNodes.map((node) => node.id), ...aliasOldIds]);
  const usedNewIds = new Set<string>();
  const allocateId = (oldId: string, index: number): string => {
    if (!rename) return oldId;
    const zeroPad = String.fromCharCode(48);
    const position = String(index + 1).padStart(padWidth, zeroPad);
    const base = `${input.branchId}-${position}`;
    for (let suffix = 1; ; suffix += 1) {
      const tail = suffix === 1 ? '' : `-${suffix}`;
      const maxBase = Math.max(1, 64 - tail.length);
      const candidate = `${base.slice(0, maxBase)}${tail}`;
      const blocked =
        usedNewIds.has(candidate) ||
        aliasOldIds.has(candidate) ||
        (candidate !== oldId && forbiddenIds.has(candidate));
      if (!blocked) {
        return candidate;
      }
    }
  };

  for (const [index, oldId] of input.orderedIds.entries()) {
    const newId = allocateId(oldId, index);
    usedNewIds.add(newId);
    if (newId !== oldId) {
      idMap[oldId] = newId;
    }
    order.push({ oldId, newId, sortOrder: index });
    targetOrder.set(oldId, index);
    if (newId !== oldId) {
      renameMap.set(oldId, newId);
    }
  }

  const nodeWrites: NodeWrite[] = [];
  const projectedNodes: NodeRow[] = [];
  for (const row of allNodes) {
    const requiresJson = rewriteRequires(row.requiresJson, renameMap);
    const quizJson = rewriteQuiz(row.quizJson, renameMap);
    const contentMd = rewriteMarkdown(row.contentMd, renameMap);
    const practiceMd = rewriteMarkdown(row.practiceMd, renameMap);
    const resourcesMd = rewriteMarkdown(row.resourcesMd, renameMap);
    const newId = idMap[row.id] ?? row.id;
    const sortOrder = targetOrder.get(row.id) ?? row.sortOrder;
    const projected: NodeRow = {
      ...row,
      id: newId,
      sortOrder,
      requiresJson,
      quizJson,
      contentMd,
      practiceMd,
      resourcesMd,
    };
    projectedNodes.push(projected);
    if (
      newId !== row.id ||
      sortOrder !== row.sortOrder ||
      requiresJson !== row.requiresJson ||
      quizJson !== row.quizJson ||
      contentMd !== row.contentMd ||
      practiceMd !== row.practiceMd ||
      resourcesMd !== row.resourcesMd
    ) {
      nodeWrites.push({
        oldId: row.id,
        newId,
        sortOrder,
        requiresJson,
        quizJson,
        contentMd,
        practiceMd,
        resourcesMd,
      });
    }
  }

  const achievementWrites: Array<{ id: string; conditionJson: string }> = [];
  const projectedAchievements: Achievement[] = [];
  for (const achievement of store.listAchievements()) {
    const conditionJson = rewriteConditionJson(achievement.conditionJson, renameMap);
    projectedAchievements.push({ ...achievement, conditionJson });
    if (conditionJson !== achievement.conditionJson) {
      achievementWrites.push({ id: achievement.id, conditionJson });
    }
  }

  const progressWrites: ProgressWrite[] = [];
  for (const record of store.listProgress()) {
    const rewritten = rewriteProgress(record.payload, renameMap);
    if (rewritten.changed) {
      progressWrites.push({ userId: record.userId, payload: rewritten.value });
    }
  }

  const validation = validateGraph(store.listBranches(), projectedNodes, projectedAchievements);
  if (!validation.ok) {
    throw new ReorderError(
      400,
      'validation_failed',
      'Перестановка отклонена валидатором графа',
      validation,
    );
  }

  return {
    branchId: input.branchId,
    dryRun,
    idMap,
    renameMap,
    order,
    nodeWrites,
    achievementWrites,
    progressWrites,
    validation,
    changed:
      nodeWrites.length > 0 || achievementWrites.length > 0 || progressWrites.length > 0,
  };
}

function toResult(plan: ReorderPlan): ReorderResult {
  return {
    ok: true,
    // В dryRun это «изменилось бы»: записей нет, но preview показывает diff.
    changed: plan.changed,
    idMap: plan.idMap,
    order: plan.order,
    validation: {
      ok: plan.validation.ok,
      errors: plan.validation.counts.errors,
      warnings: plan.validation.counts.warnings,
    },
    progressUsers: plan.progressWrites.length,
  };
}

/**
 * Применяет план. При ошибке валидации внутри транзакции выбрасывает —
 * SQLite откатывает все изменения, включая алиасы и прогресс.
 */
export function applyReorder(store: Store, plan: ReorderPlan): ReorderResult {
  if (plan.dryRun || !plan.changed) {
    return toResult(plan);
  }

  store.runInTransaction(() => {
    const now = new Date().toISOString();
    const token = randomUUID().replace(/-/g, '').slice(0, 12);
    const tempById = new Map<string, string>();
    let tempIndex = 0;

    // Фаза 1: освобождаем все старые ID, включая exchanged пары.
    for (const write of plan.nodeWrites) {
      if (write.newId === write.oldId) {
        continue;
      }
      let tempId = `__reorder_tmp_${token}_${tempIndex}`;
      while (store.getNode(tempId)) {
        tempIndex += 1;
        tempId = `__reorder_tmp_${token}_${tempIndex}`;
      }
      tempIndex += 1;
      store.db.prepare('UPDATE nodes SET id = ? WHERE id = ?').run(tempId, write.oldId);
      tempById.set(write.oldId, tempId);
    }

    // Фаза 2: целевые ID и все переписанные поля. Версия растёт, чтобы ETag
    // и оптимистичная блокировка увидели изменение после перестановки.
    const updateNode = store.db.prepare(
      `UPDATE nodes SET id = ?, sort_order = ?, requires_json = ?, quiz_json = ?,
        content_md = ?, practice_md = ?, resources_md = ?, version = version + 1,
        updated_at = ? WHERE id = ?`,
    );
    for (const write of plan.nodeWrites) {
      const sourceId = tempById.get(write.oldId) ?? write.oldId;
      updateNode.run(
        write.newId,
        write.sortOrder,
        write.requiresJson,
        write.quizJson,
        write.contentMd,
        write.practiceMd,
        write.resourcesMd,
        now,
        sourceId,
      );
    }

    // История правок переезжает на новый ID и получает ревизию самой
    // перестановки, иначе старые ревизии остаются сиротами под чужим ID.
    const moveRevision = store.db.prepare(
      'UPDATE node_revisions SET node_id = ? WHERE node_id = ?',
    );
    for (const [oldId, newId] of plan.renameMap) {
      moveRevision.run(newId, oldId);
    }
    for (const write of plan.nodeWrites) {
      store.recordNodeRevision(write.newId, 'reorder', now);
    }

    const updateAchievement = store.db.prepare(
      'UPDATE achievements SET condition_json = ?, updated_at = ? WHERE id = ?',
    );
    for (const write of plan.achievementWrites) {
      updateAchievement.run(write.conditionJson, now, write.id);
    }

    for (const [oldId, newId] of plan.renameMap) {
      store.insertNodeAlias(oldId, newId, now);
    }
    for (const write of plan.progressWrites) {
      store.saveProgress(write.userId, write.payload, now);
    }

    // Повторная проверка уже записанного состояния до коммита.
    const report = validateGraph(
      store.listBranches(),
      store.listNodes(),
      store.listAchievements(),
    );
    if (!report.ok) {
      throw new ReorderError(
        400,
        'validation_failed',
        'Перестановка отклонена валидатором графа',
        report,
      );
    }
  });

  logInfo('reorder', 'applied', {
    branchId: plan.branchId,
    renamed: plan.renameMap.size,
    requiresRewritten: plan.nodeWrites.length,
    progressUsers: plan.progressWrites.length,
    changed: plan.changed,
  });
  return toResult(plan);
}

/** Удобная обёртка для маршрута: plan → apply. */
export function reorderNodes(store: Store, input: ReorderInput): ReorderResult {
  return applyReorder(store, buildReorderPlan(store, input));
}

/** Разрешает цепочку алиасов (старый ID → … → актуальный). */
export function resolveNodeId(store: Store, id: string): string {
  // Актуальный узел всегда приоритетнее алиаса: так старые циклические
  // алиасы не могут увести текущий ID на соседний узел.
  if (store.getNode(id)) {
    return id;
  }
  let current = id;
  const visited = new Set<string>([current]);
  for (let depth = 0; depth < 32; depth += 1) {
    const next = store.getNodeAlias(current);
    if (next === undefined || next === current) {
      return current;
    }
    if (visited.has(next)) {
      return current;
    }
    visited.add(next);
    current = next;
  }
  return current;
}
