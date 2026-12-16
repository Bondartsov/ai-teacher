/**
 * Админское управление пользователями (ADR-001, волна 3).
 *
 * Роуты регистрируются внутри существующего admin scope (`/api/admin`):
 * guard и брутфорс-лимит достаются бесплатно. Роль из API не выдаётся нигде —
 * повышение только CLI `admin:promote`. В логи идут только action,
 * targetUserId и requestId: логин, alias, note и прочая PII — никогда.
 */

import {
  computeLevel,
  computeXp,
  emptyProgress,
  totalXpForLevel,
  type ActivityDayRecord,
  type AdminUser,
  type QuizAttemptRecord,
  type UserStats,
} from '@skill-tree/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app';
import type { UserListStatus, UserRecord } from '../db';
import { logInfo } from '../logger';

const ListQuerySchema = z.object({
  query: z.string().max(128).optional(),
  q: z.string().max(128).optional(),
  sort: z.enum(['login', 'createdAt', 'lastLoginAt', 'xp', 'completedCount']).optional(),
  order: z.enum(['asc', 'desc']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  status: z.enum(['active', 'blocked', 'deleted', 'all']).optional(),
});

const IdParams = z.object({ id: z.string().min(1).max(128) });

const PatchBody = z
  .object({
    adminAlias: z.string().max(64).optional(),
    adminNote: z.string().max(2000).optional(),
  })
  .strict();

const DeleteBody = z.object({ confirmLogin: z.string().min(1).max(128) }).strict();

type AdminUserItem = AdminUser & {
  xp: number;
  level: number;
  completedCount: number;
  attemptsCount: number;
  lastActivityDay: string | null;
};

function notFound(reply: FastifyReply, message = 'Пользователь не найден'): FastifyReply {
  return reply.code(404).send({ error: { code: 'not_found', message } });
}

function validationError(reply: FastifyReply, message: string): FastifyReply {
  return reply.code(400).send({ error: { code: 'validation_error', message } });
}

function logAdminAction(action: string, request: FastifyRequest, targetUserId: string): void {
  logInfo('admin-users', action, { requestId: request.id, targetUserId, action });
}

/** Публичный admin-профиль: без passwordHash/loginNorm и без сырых служебных полей. */
function toAdminUser(
  ctx: AppContext,
  user: UserRecord,
  knownSessionsCount?: number,
): AdminUser {
  const nowMs = Date.now();
  const activeSessionsCount =
    knownSessionsCount ??
    ctx.store
      .listSessions(user.id)
      .filter((session) => {
        if (session.revokedAt !== null) {
          return false;
        }
        const expiresMs = Date.parse(session.expiresAt);
        return Number.isFinite(expiresMs) && expiresMs > nowMs;
      }).length;
  return {
    id: user.id,
    login: user.login,
    role: user.role,
    createdAt: user.createdAt,
    adminAlias: user.adminAlias,
    adminNote: user.adminNote,
    blockedAt: user.blockedAt,
    deletedAt: user.deletedAt,
    lastLoginAt: user.lastLoginAt,
    activeSessionsCount,
    claimedAt: user.claimedAt,
  };
}

function buildStats(ctx: AppContext, user: UserRecord): UserStats {
  const progress = ctx.store.getProgress(user.id) ?? emptyProgress();
  const nodes = ctx.store.listPublicNodes();
  const xp = computeXp(nodes, progress);
  const level = computeLevel(xp);
  const summary = ctx.store.quizAttemptSummary(user.id);
  const days = ctx.store.listActivityDays(user.id);
  return {
    xp,
    level,
    xpToNextLevel: Math.max(0, totalXpForLevel(level + 1) - xp),
    completedCount: progress.completedNodes.length,
    nodesTotal: nodes.length,
    attemptsCount: summary.count,
    passedQuizCount: summary.passedQuizCount,
    averageScore:
      summary.averageScore === null ? null : Math.round(summary.averageScore * 100) / 100,
    bestScores: ctx.store.bestQuizScores(user.id),
    activeDays: days.length,
    lastActivityDay: days.length === 0 ? null : (days[days.length - 1]?.day ?? null),
    activity: days.map((row) => ({
      day: row.day,
      xpGained: row.xpGained,
      nodesCompleted: row.nodesCompleted,
    })),
    registeredAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}

interface ListAggregates {
  sessionCounts: Record<string, number>;
  attemptCounts: Record<string, number>;
  lastActivityDays: Record<string, string>;
  progressByUser: Map<string, ReturnType<AppContext['store']['getProgress']>>;
}

function buildListAggregates(ctx: AppContext): ListAggregates {
  const progressByUser = new Map<string, ReturnType<AppContext['store']['getProgress']>>();
  for (const record of ctx.store.listProgress()) {
    progressByUser.set(record.userId, record.payload);
  }
  return {
    sessionCounts: ctx.store.activeSessionCounts(new Date().toISOString()),
    attemptCounts: ctx.store.quizAttemptCountsByUser(),
    lastActivityDays: ctx.store.lastActivityDaysByUser(),
    progressByUser,
  };
}

function enrichItem(
  ctx: AppContext,
  user: UserRecord,
  nodes: readonly { id: string; xp: number }[],
  aggregates: ListAggregates,
): AdminUserItem {
  const progress = aggregates.progressByUser.get(user.id) ?? emptyProgress();
  const xp = computeXp(nodes, progress);
  return {
    ...toAdminUser(ctx, user, aggregates.sessionCounts[user.id] ?? 0),
    xp,
    level: computeLevel(xp),
    completedCount: progress.completedNodes.length,
    attemptsCount: aggregates.attemptCounts[user.id] ?? 0,
    lastActivityDay: aggregates.lastActivityDays[user.id] ?? null,
  };
}

/** Все пользователи фильтра без пагинации Store (для JS-сортировок xp/completedCount). */
function fetchAllFiltered(
  ctx: AppContext,
  query: string | undefined,
  status: UserListStatus | undefined,
): UserRecord[] {
  const collected: UserRecord[] = [];
  let page = 1;
  for (;;) {
    const batch = ctx.store.listUsers({ query, status, page, limit: 200 });
    collected.push(...batch);
    if (batch.length < 200) {
      return collected;
    }
    page += 1;
  }
}

export function registerAdminUserRoutes(scope: FastifyInstance, ctx: AppContext): void {
  scope.get('/users', async (request) => {
    const parsed = ListQuerySchema.parse(request.query ?? {});
    const query = parsed.query ?? parsed.q;
    const status = parsed.status;
    const sort = parsed.sort ?? 'login';
    const order = parsed.order ?? (sort === 'login' ? 'asc' : 'desc');
    const dir = order === 'asc' ? 'asc' : 'desc';
    const total = ctx.store.countUsers({ query, status });
    const nodes = ctx.store.listPublicNodes();
    const aggregates = buildListAggregates(ctx);

    let items: AdminUserItem[];
    if (sort === 'xp' || sort === 'completedCount') {
      // N3 волны 3: сортировка xp/completedCount в JS по полному фильтру —
      // при локальном масштабе допустимо; при росте пользователей нужен SQL JOIN.
      const all = fetchAllFiltered(ctx, query, status).map((user) =>
        enrichItem(ctx, user, nodes, aggregates),
      );
      all.sort((left, right) => {
        const diff = (left[sort] ?? 0) - (right[sort] ?? 0);
        return diff !== 0 ? diff : left.id.localeCompare(right.id);
      });
      if (order === 'desc') {
        all.reverse();
      }
      const start = (parsed.page - 1) * parsed.limit;
      items = all.slice(start, start + parsed.limit);
    } else {
      const users = ctx.store.listUsers({
        query,
        status,
        sort,
        dir,
        page: parsed.page,
        limit: parsed.limit,
      });
      items = users.map((user) => enrichItem(ctx, user, nodes, aggregates));
    }
    return { items, total, page: parsed.page, limit: parsed.limit };
  });

  scope.get('/users/:id', async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const user = ctx.store.findUserById(id);
    if (user === undefined) {
      return notFound(reply);
    }
    const attempts: QuizAttemptRecord[] = ctx.store
      .listQuizAttempts(user.id, { limit: 50 })
      .map((row) => ({
        id: row.id,
        nodeId: row.nodeId,
        score: row.score,
        passed: row.passed,
        createdAt: row.createdAt,
      }));
    const activity: ActivityDayRecord[] = ctx.store.listActivityDays(user.id).map((row) => ({
      day: row.day,
      xpGained: row.xpGained,
      nodesCompleted: row.nodesCompleted,
    }));
    return {
      user: toAdminUser(ctx, user),
      stats: buildStats(ctx, user),
      progress: ctx.store.getProgress(user.id) ?? emptyProgress(),
      attempts,
      activity,
    };
  });

  scope.patch('/users/:id', async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const body = PatchBody.parse(request.body ?? {});
    const user = ctx.store.findUserById(id);
    if (user === undefined) {
      return notFound(reply);
    }
    const fields: { adminAlias?: string | null; adminNote?: string | null } = {};
    if (body.adminAlias !== undefined) {
      const alias = body.adminAlias.trim();
      fields.adminAlias = alias === '' ? null : alias;
    }
    if (body.adminNote !== undefined) {
      const note = body.adminNote.trim();
      fields.adminNote = note === '' ? null : note;
    }
    ctx.store.patchAdminFields(id, fields);
    const updated = ctx.store.findUserById(id);
    if (updated === undefined) {
      return notFound(reply);
    }
    logAdminAction('user_admin_fields_updated', request, id);
    return { user: toAdminUser(ctx, updated) };
  });

  scope.post('/users/:id/block', async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const user = ctx.store.findUserById(id);
    if (user === undefined) {
      return notFound(reply);
    }
    if (request.user?.id === id) {
      return validationError(reply, 'Нельзя заблокировать себя');
    }
    const now = new Date().toISOString();
    ctx.store.setBlocked(id, now);
    ctx.store.revokeAllSessions(id, now);
    const updated = ctx.store.findUserById(id);
    logAdminAction('user_blocked', request, id);
    return { user: toAdminUser(ctx, updated ?? user) };
  });

  scope.post('/users/:id/unblock', async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const user = ctx.store.findUserById(id);
    if (user === undefined) {
      return notFound(reply);
    }
    ctx.store.setBlocked(id, null);
    const updated = ctx.store.findUserById(id);
    logAdminAction('user_unblocked', request, id);
    return { user: toAdminUser(ctx, updated ?? user) };
  });

  scope.delete('/users/:id', async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const user = ctx.store.findUserById(id);
    if (user === undefined || user.deletedAt !== null) {
      return notFound(reply, 'Пользователь не найден или уже удалён');
    }
    if (request.user?.id === id) {
      return validationError(reply, 'Нельзя удалить себя');
    }
    const body = DeleteBody.parse(request.body ?? {});
    const confirmNorm = body.confirmLogin.normalize('NFC').trim().toLowerCase();
    if (confirmNorm !== user.loginNorm) {
      return validationError(reply, 'Логин подтверждения не совпадает');
    }
    const now = new Date().toISOString();
    ctx.store.softDeleteUser(id, now);
    ctx.store.revokeAllSessions(id, now);
    const updated = ctx.store.findUserById(id);
    logAdminAction('user_deleted', request, id);
    return { user: toAdminUser(ctx, updated ?? user) };
  });

  scope.post('/users/:id/restore', async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const user = ctx.store.findUserById(id);
    if (user === undefined) {
      return notFound(reply);
    }
    ctx.store.restoreUser(id);
    const updated = ctx.store.findUserById(id);
    logAdminAction('user_restored', request, id);
    return { user: toAdminUser(ctx, updated ?? user) };
  });

  scope.post('/users/:id/reset-progress', async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const user = ctx.store.findUserById(id);
    if (user === undefined) {
      return notFound(reply);
    }
    // claimed_at намеренно не сбрасываем: перенос прогресса одноразовый,
    // повторный claim после reset обязан оставаться 409 already_claimed.
    // Вместо удаления строки пишем пустой снимок с resetAt: старый открытый
    // клиент с pending-снимком получит его обратно и не воскресит прогресс.
    const now = new Date().toISOString();
    ctx.store.runInTransaction(() => {
      ctx.store.deleteQuizAttempts(id);
      ctx.store.deleteActivityDays(id);
      ctx.store.saveProgress(
        id,
        { ...emptyProgress(), resetAt: now, lastVisit: now },
        now,
      );
    });
    logAdminAction('user_progress_reset', request, id);
    return { ok: true };
  });

  scope.post('/users/:id/revoke-sessions', async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const user = ctx.store.findUserById(id);
    if (user === undefined) {
      return notFound(reply);
    }
    ctx.store.revokeAllSessions(id, new Date().toISOString());
    logAdminAction('user_sessions_revoked', request, id);
    return reply.code(204).send();
  });
}
