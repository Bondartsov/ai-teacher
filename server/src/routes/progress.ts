/**
 * Прогресс пользователя.
 *
 * Сервер только хранит и мержит снимок прогресса — XP и уровни считает
 * клиент по формуле из shared. Мерж идемпотентен: повторный PUT не теряет
 * уже завершённые узлы, чек-листы и достижения.
 */

import { emptyProgress, type ProgressPayload } from '@skill-tree/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app';
import { utcToday } from '../days';
import { logInfo } from '../logger';
import { resolveNodeId } from '../reorder';

const QuerySchema = z.object({
  /** Принимается для обратной совместимости и игнорируется: ключ — только сессия. */
  userId: z.string().min(1).max(64).optional(),
});

export const ProgressPatchSchema = z
  .object({
    completedNodes: z.array(z.string().min(1).max(128)).max(5000).optional(),
    practiceChecklists: z.record(z.string(), z.array(z.boolean())).optional(),
    notes: z.record(z.string(), z.string().max(20_000)).optional(),
    spentSkillPoints: z.array(z.string().min(1).max(128)).max(5000).optional(),
    quizPassed: z.record(z.string(), z.number().min(0).max(100)).optional(),
    seenAchievements: z.array(z.string().min(1).max(128)).max(1000).optional(),
    lastVisit: z.string().min(1).max(64).optional(),
    formulaVersion: z.number().int().min(1).max(1000).optional(),
    revision: z.number().int().min(0).max(1_000_000_000).optional(),
    resetAt: z.string().min(1).max(64).nullable().optional(),
  })
  .strict();

export type ProgressPatch = z.infer<typeof ProgressPatchSchema>;

// --- Алиасы узлов: клиент с устаревшим ID не должен потерять прогресс. ---

interface Remap<T> {
  value: T;
  changed: boolean;
}

function remapAliases(store: AppContext['store'], values: string[]): Remap<string[]> {
  let changed = false;
  const result = values.map((id) => {
    const next = resolveNodeId(store, id);
    if (next !== id) {
      changed = true;
    }
    return next;
  });
  return { value: changed ? [...new Set(result)] : values, changed };
}

function remapAliasRecord<T>(
  store: AppContext['store'],
  record: Record<string, T>,
  combine: (left: T, right: T) => T,
): Remap<Record<string, T>> {
  let changed = false;
  const result: Record<string, T> = {};
  for (const [key, value] of Object.entries(record)) {
    const next = resolveNodeId(store, key);
    if (next !== key) {
      changed = true;
    }
    const previous = result[next];
    result[next] = previous === undefined ? value : combine(previous, value);
  }
  return { value: changed ? result : record, changed };
}

function orFlags(left: boolean[], right: boolean[]): boolean[] {
  const length = Math.max(left.length, right.length);
  const result: boolean[] = [];
  for (let index = 0; index < length; index += 1) {
    result.push(left[index] === true || right[index] === true);
  }
  return result;
}

function firstNonEmpty(left: string, right: string): string {
  return left.trim() === '' && right.trim() !== '' ? right : left;
}

/** Переименовывает входящие ID по таблице алиасов перед мержем. */
export function remapPatchAliases(store: AppContext['store'], patch: ProgressPatch): ProgressPatch {
  const completed = patch.completedNodes ? remapAliases(store, patch.completedNodes) : null;
  const spent = patch.spentSkillPoints ? remapAliases(store, patch.spentSkillPoints) : null;
  const seen = patch.seenAchievements ? remapAliases(store, patch.seenAchievements) : null;
  const checklists = patch.practiceChecklists
    ? remapAliasRecord(store, patch.practiceChecklists, orFlags)
    : null;
  const notes = patch.notes ? remapAliasRecord(store, patch.notes, firstNonEmpty) : null;
  const quiz = patch.quizPassed
    ? remapAliasRecord(store, patch.quizPassed, (left, right) => Math.max(left, right))
    : null;

  return {
    ...patch,
    completedNodes: completed?.value,
    spentSkillPoints: spent?.value,
    seenAchievements: seen?.value,
    practiceChecklists: checklists?.value,
    notes: notes?.value,
    quizPassed: quiz?.value,
  };
}

function unionIds(current: string[], incoming: string[]): string[] {
  return [...new Set([...current, ...incoming])];
}

function mergeChecklists(
  current: Record<string, boolean[]>,
  incoming: Record<string, boolean[]>,
): Record<string, boolean[]> {
  const merged: Record<string, boolean[]> = { ...current };
  for (const [nodeId, flags] of Object.entries(incoming)) {
    // Снятие галочки — явное действие пользователя: массив запроса заменяет
    // сохранённый. OR-логика осталась только в remap-комбайнерах алиасов.
    merged[nodeId] = flags;
  }
  return merged;
}

function mergeNotes(
  current: Record<string, string>,
  incoming: Record<string, string>,
): Record<string, string> {
  const merged: Record<string, string> = { ...current };
  for (const [nodeId, text] of Object.entries(incoming)) {
    if (text.trim() === '') {
      delete merged[nodeId];
    } else {
      merged[nodeId] = text;
    }
  }
  return merged;
}

function mergeQuizPassed(
  current: Record<string, number>,
  incoming: Record<string, number>,
): Record<string, number> {
  const merged: Record<string, number> = { ...current };
  for (const [nodeId, score] of Object.entries(incoming)) {
    merged[nodeId] = Math.max(merged[nodeId] ?? 0, score);
  }
  return merged;
}

function mergeLastVisit(current: string, incoming: string | undefined): string {
  if (!incoming) {
    return current;
  }
  const currentTime = Date.parse(current);
  const incomingTime = Date.parse(incoming);
  if (!Number.isFinite(incomingTime)) {
    return current;
  }
  if (!Number.isFinite(currentTime) || incomingTime >= currentTime) {
    return incoming;
  }
  return current;
}

/** Мержит патч в текущий прогресс. Экспортируется для тестов. */
export function mergeProgress(current: ProgressPayload, patch: ProgressPatch): ProgressPayload {
  // Pending-replay может прислать УСТАРЕВШИЙ snapshot. lastVisit — метка
  // активности, а не версия: правки заметок/чек-листов её не обновляют.
  // Порядок определяет монотонный revision. Клиент без revision не получает
  // искусственную версию и НЕ может заменить заметки/чек-листы; при этом
  // независимые поля продолжают сливаться по обычным правилам.
  const incomingRevision = patch.revision ?? current.revision;
  const replacementAllowed = patch.revision !== undefined && incomingRevision > current.revision;

  return {
    completedNodes: unionIds(current.completedNodes, patch.completedNodes ?? []),
    practiceChecklists: replacementAllowed
      ? mergeChecklists(current.practiceChecklists, patch.practiceChecklists ?? {})
      : current.practiceChecklists,
    notes: replacementAllowed ? mergeNotes(current.notes, patch.notes ?? {}) : current.notes,
    spentSkillPoints: unionIds(current.spentSkillPoints, patch.spentSkillPoints ?? []),
    quizPassed: mergeQuizPassed(current.quizPassed, patch.quizPassed ?? {}),
    seenAchievements: unionIds(current.seenAchievements, patch.seenAchievements ?? []),
    lastVisit: mergeLastVisit(current.lastVisit, patch.lastVisit),
    // Версия формулы монотонна: откат к старой формуле пересчитал бы XP неверно.
    formulaVersion: Math.max(current.formulaVersion, patch.formulaVersion ?? current.formulaVersion),
    revision: Math.max(current.revision, incomingRevision),
    resetAt: current.resetAt,
  };
}

export function registerProgressRoutes(app: FastifyInstance, ctx: AppContext): void {
  /**
   * Ключ прогресса — только id из сессии. `?userId=` остаётся в схеме ради
   * обратной совместимости, но чужой прогресс через него не доступен.
   * Валидный админ-токен здесь не заменяет сессию: явный 401.
   */
  const requireUserId = (request: FastifyRequest, reply: FastifyReply): string | null => {
    if (request.user === null) {
      reply.code(401).send({ error: { code: 'unauthorized', message: 'Требуется вход' } });
      return null;
    }
    return request.user.id;
  };

  app.get(
    '/api/progress',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      QuerySchema.parse(request.query ?? {});
      const userId = requireUserId(request, reply);
      if (userId === null) {
        return reply;
      }
      return ctx.store.getProgress(userId) ?? emptyProgress();
    },
  );

  app.put(
    '/api/progress',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      QuerySchema.parse(request.query ?? {});
      const userId = requireUserId(request, reply);
      if (userId === null) {
        return reply;
      }
      const patch = remapPatchAliases(
        ctx.store,
        ProgressPatchSchema.parse(request.body ?? {}),
      );
      // Чтение, проверка resetAt, мерж и запись активности — в одной
      // транзакции: параллельные PUT не видят устаревший current и не задваивают
      // activity_days, а падение addActivityDay откатывает saveProgress.
      const result = ctx.store.runInTransaction(() => {
        const current = ctx.store.getProgress(userId) ?? emptyProgress();
        // Сброс прогресса админом помечает снимок resetAt: старый клиентский
        // pending с прежней меткой не воскрешает удалённые данные.
        if (current.resetAt !== null && (patch.resetAt ?? null) !== current.resetAt) {
          return { stale: true as const, progress: current };
        }
        const merged = mergeProgress(current, patch);
        ctx.store.saveProgress(userId, merged);

        // Активность дня: приращения только за реально новые узлы, чтобы
        // повторный PUT с тем же снимком не задваивал счётчики. XP — по тем же
        // публичным узлам, что /api/me/stats; неизвестный узел даёт 0 XP, но
        // учитывается в nodesCompleted.
        const completedBefore = new Set(current.completedNodes);
        const added = merged.completedNodes.filter((id) => !completedBefore.has(id));
        const xpById = new Map(
          added.length === 0
            ? []
            : ctx.store.listPublicNodes().map((node) => [node.id, Math.max(0, node.xp)]),
        );
        const xpDelta = added.reduce((sum, id) => sum + (xpById.get(id) ?? 0), 0);
        ctx.store.addActivityDay(userId, utcToday(), {
          xpGained: xpDelta,
          nodesCompleted: added.length,
        });
        return { stale: false as const, progress: merged };
      });

      if (result.stale) {
        logInfo('progress', 'stale progress after reset ignored', {
          requestId: request.id,
          userId,
        });
        return result.progress;
      }

      logInfo('progress', 'progress saved', {
        requestId: request.id,
        userId,
        completedNodes: result.progress.completedNodes.length,
        quizPassed: Object.keys(result.progress.quizPassed).length,
        notes: Object.keys(result.progress.notes).length,
      });
      return result.progress;
    },
  );
}
