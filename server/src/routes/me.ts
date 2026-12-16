/**
 * Персональные данные пользователя (ADR-001): попытки квизов, активность
 * по дням и сводная статистика.
 *
 * Все роуты работают только с id из сессии: чужие данные недоступны,
 * `?userId=` здесь не существует. Статистика считается на сервере теми же
 * чистыми функциями shared, что и на клиенте (единый источник XP/уровня).
 */

import {
  QUIZ_PASS_THRESHOLD,
  computeLevel,
  computeXp,
  emptyProgress,
  totalXpForLevel,
  type QuizAttemptRecord,
  type UserStats,
} from '@skill-tree/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app';
import { isRecentActivityDay, utcToday } from '../days';
import { logInfo } from '../logger';
import { RATE_LIMITS } from '../rate-limits';

const AttemptBodySchema = z
  .object({
    nodeId: z.string().min(1).max(128),
    score: z.number().int().min(0).max(100),
  })
  .strict();

const AttemptsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

const ActivityBodySchema = z
  .object({
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .strict();

/** 401-конверт для роутов, которым нужна сессия (даже при валидном токене). */
function unauthorized(reply: FastifyReply): FastifyReply {
  return reply.code(401).send({
    error: { code: 'unauthorized', message: 'Требуется вход' },
  });
}

export function registerMeRoutes(app: FastifyInstance, ctx: AppContext): void {
  const requireUser = (request: FastifyRequest, reply: FastifyReply): string | null => {
    if (request.user === null) {
      unauthorized(reply);
      return null;
    }
    return request.user.id;
  };

  app.post(
    '/api/quiz-attempts',
    { config: { rateLimit: RATE_LIMITS.quizAttempts } },
    async (request, reply) => {
      const userId = requireUser(request, reply);
      if (userId === null) {
        return reply;
      }
      const body = AttemptBodySchema.parse(request.body ?? {});
      const node = ctx.store.getNode(body.nodeId);
      const branch = node ? ctx.store.getBranch(node.branchId) : undefined;
      if (!node || node.status !== 'published' || branch?.status !== 'published') {
        return reply.code(404).send({
          error: { code: 'not_found', message: 'Узел не найден' },
        });
      }

      const passed = body.score >= (ctx.config.quizPassThreshold ?? QUIZ_PASS_THRESHOLD);
      const attempt = ctx.store.insertQuizAttempt({
        userId,
        nodeId: body.nodeId,
        score: body.score,
        passed,
      });
      ctx.store.upsertActivityDay(userId, utcToday());

      // Источник правды — попытки, а не клиентский quizPassed в прогрессе.
      const bestScore = ctx.store.getBestQuizScore(userId, body.nodeId) ?? body.score;
      logInfo('quiz', 'attempt recorded', {
        requestId: request.id,
        userId,
        nodeId: body.nodeId,
        score: body.score,
        passed,
      });
      return reply.code(201).send({ id: attempt.id, bestScore, passed });
    },
  );

  app.get(
    '/api/quiz-attempts',
    { config: { rateLimit: RATE_LIMITS.quizAttempts } },
    async (request, reply) => {
      const userId = requireUser(request, reply);
      if (userId === null) {
        return reply;
      }
      const { limit } = AttemptsQuerySchema.parse(request.query ?? {});
      const attempts: QuizAttemptRecord[] = ctx.store
        .listQuizAttempts(userId, { limit: limit ?? 50 })
        .map((row) => ({
          id: row.id,
          nodeId: row.nodeId,
          score: row.score,
          passed: row.passed,
          createdAt: row.createdAt,
        }));
      return { attempts };
    },
  );

  app.post(
    '/api/activity',
    { config: { rateLimit: RATE_LIMITS.me } },
    async (request, reply) => {
      const userId = requireUser(request, reply);
      if (userId === null) {
        return reply;
      }
      const body = ActivityBodySchema.parse(request.body ?? {});
      if (!isRecentActivityDay(body.day, utcToday())) {
        return reply.code(400).send({
          error: {
            code: 'validation_failed',
            message: 'День должен быть в формате ГГГГ-ММ-ДД, не в будущем и не старше 180 дней',
          },
        });
      }
      // Идемпотентно: повторная отметка дня не дублирует строку.
      ctx.store.upsertActivityDay(userId, body.day);
      return reply.code(204).send();
    },
  );

  app.get(
    '/api/me/stats',
    { config: { rateLimit: RATE_LIMITS.me } },
    async (request, reply) => {
      const userId = requireUser(request, reply);
      if (userId === null) {
        return reply;
      }
      const user = ctx.store.findUserById(userId);
      if (user === undefined || user.deletedAt !== null) {
        unauthorized(reply);
        return reply;
      }

      const progress = ctx.store.getProgress(userId) ?? emptyProgress();
      const nodes = ctx.store.listPublicNodes();
      const xp = computeXp(nodes, progress);
      const level = computeLevel(xp);
      const summary = ctx.store.quizAttemptSummary(userId);
      const days = ctx.store.listActivityDays(userId);

      const stats: UserStats = {
        xp,
        level,
        xpToNextLevel: Math.max(0, totalXpForLevel(level + 1) - xp),
        completedCount: progress.completedNodes.length,
        nodesTotal: nodes.length,
        attemptsCount: summary.count,
        passedQuizCount: summary.passedQuizCount,
        averageScore:
          summary.averageScore === null ? null : Math.round(summary.averageScore * 100) / 100,
        // Источник правды — попытки квизов, а не клиентский quizPassed (N1).
        bestScores: ctx.store.bestQuizScores(userId),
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
      return stats;
    },
  );
}
