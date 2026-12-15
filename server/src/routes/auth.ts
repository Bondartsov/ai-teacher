/**
 * Auth-роуты (ADR-001): регистрация, вход, выход, «выйти везде», профиль
 * и одноразовый перенос локального прогресса (`claim`).
 *
 * Конверты ошибок — как у остального API: `{ error: { code, message } }`.
 * Логи содержат только идентификаторы и счётчики: пароли, cookie, заметки
 * и содержимое прогресса в логи не попадают.
 */

import { emptyProgress, type ProgressPayload, type PublicUser } from '@skill-tree/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../app';
import { isValidDay, utcToday } from '../days';
import type { UserRecord } from '../db';
import { logInfo, logWarn } from '../logger';
import {
  PASSWORD_MAX_LENGTH,
  hashPassword,
  validateLogin,
  validatePassword,
  verifyPassword,
  verifyPasswordDummy,
} from '../password';
import { RATE_LIMITS } from '../rate-limits';
import {
  clearSessionCookie,
  issueSession,
  sessionTokenHash,
  type SessionDeps,
} from '../session';
import {
  ProgressPatchSchema,
  remapPatchAliases,
  type ProgressPatch,
} from './progress';

/** Ошибка с HTTP-статусом и кодом из словаря API: конверт собирает error handler. */
class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

const CredentialsSchema = z
  .object({
    login: z.string({ required_error: 'Логин обязателен', invalid_type_error: 'Логин обязателен' }),
    password: z.string({
      required_error: 'Пароль обязателен',
      invalid_type_error: 'Пароль обязателен',
    }),
    remember: z.boolean().optional(),
  })
  .strict();

/** Пароль входа: без проверки длины хранения, но с защитой от гигантского ввода. */
const LoginPasswordSchema = z.string().min(1).max(PASSWORD_MAX_LENGTH);

const DaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const ClaimSchema = z
  .object({
    progress: ProgressPatchSchema,
    visits: z.array(DaySchema).max(10_000),
  })
  .strict();

/** Минимальные поля публичного профиля: хэш и login_norm наружу не идут. */
function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    login: user.login,
    role: user.role,
    createdAt: user.createdAt,
  };
}

function headerValue(value: string | string[] | undefined): string | undefined {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value) && value.length > 0) {
    return value[0];
  }
  return undefined;
}

function clientInfo(request: FastifyRequest): { userAgent: string | null; ip: string | null } {
  return {
    userAgent: headerValue(request.headers['user-agent']) ?? null,
    ip: request.ip ?? null,
  };
}

/** Дубликат UNIQUE: у better-sqlite3 и node:sqlite разные коды, проверяем оба. */
function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const failure = error as { code?: unknown; message?: unknown };
  if (typeof failure.code === 'string' && failure.code.startsWith('SQLITE_CONSTRAINT')) {
    return true;
  }
  return typeof failure.message === 'string' && failure.message.includes('UNIQUE constraint failed');
}

function unionIds(current: readonly string[], incoming: readonly string[]): string[] {
  return [...new Set([...current, ...incoming])];
}

function maxScores(
  current: Record<string, number>,
  incoming: Record<string, number>,
): Record<string, number> {
  const merged: Record<string, number> = { ...current };
  for (const [nodeId, score] of Object.entries(incoming)) {
    merged[nodeId] = Math.max(merged[nodeId] ?? 0, score);
  }
  return merged;
}

/** Последний визит: монотонный максимум ISO-времени, невалидные значения пропускаются. */
function maxIso(current: string, incoming: string | undefined): string {
  if (incoming === undefined) {
    return current;
  }
  const incomingTime = Date.parse(incoming);
  if (!Number.isFinite(incomingTime)) {
    return current;
  }
  const currentTime = Date.parse(current);
  return !Number.isFinite(currentTime) || incomingTime >= currentTime ? incoming : current;
}

/**
 * Мерж claim: серверные заметки и чек-листы приоритетнее локальных,
 * остальные поля объединяются (completed/spent/seen — union, quiz — max).
 */
export function mergeClaimProgress(
  server: ProgressPayload,
  claim: ProgressPatch,
): ProgressPayload {
  return {
    completedNodes: unionIds(server.completedNodes, claim.completedNodes ?? []),
    practiceChecklists: { ...(claim.practiceChecklists ?? {}), ...server.practiceChecklists },
    notes: { ...(claim.notes ?? {}), ...server.notes },
    spentSkillPoints: unionIds(server.spentSkillPoints, claim.spentSkillPoints ?? []),
    quizPassed: maxScores(server.quizPassed, claim.quizPassed ?? {}),
    seenAchievements: unionIds(server.seenAchievements, claim.seenAchievements ?? []),
    lastVisit: maxIso(server.lastVisit, claim.lastVisit),
    formulaVersion: Math.max(server.formulaVersion, claim.formulaVersion ?? 0),
    revision: Math.max(server.revision, claim.revision ?? 0, 0),
    resetAt: server.resetAt,
  };
}

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): void {
  const deps: SessionDeps = { config: ctx.config, store: ctx.store };

  app.post(
    '/api/auth/register',
    { config: { rateLimit: RATE_LIMITS.register } },
    async (request, reply) => {
      const body = CredentialsSchema.parse(request.body ?? {});
      const { login, loginNorm } = validateLogin(body.login);
      const password = validatePassword(body.password);

      // Дубль проверяем до хеширования (мягко удалённые тоже занимают логин).
      if (ctx.store.findUserByLoginNorm(loginNorm) !== undefined) {
        return reply.code(409).send({
          error: { code: 'login_taken', message: 'Этот логин уже занят' },
        });
      }

      const passwordHash = await hashPassword(password);
      let user: UserRecord;
      try {
        user = ctx.store.createUser({ login, loginNorm, passwordHash });
      } catch (error) {
        // Гонка двух регистраций: UNIQUE-конфликт — тот же 409, что и выше.
        if (isUniqueViolation(error)) {
          return reply.code(409).send({
            error: { code: 'login_taken', message: 'Этот логин уже занят' },
          });
        }
        throw error;
      }

      issueSession(deps, reply, user, {
        remember: body.remember === true,
        ...clientInfo(request),
      });
      logInfo('auth', 'user registered', { requestId: request.id, userId: user.id });
      return reply.code(201).send({ user: toPublicUser(user) });
    },
  );

  app.post(
    '/api/auth/login',
    { config: { rateLimit: RATE_LIMITS.login } },
    async (request, reply) => {
      const body = CredentialsSchema.parse(request.body ?? {});
      const { loginNorm } = validateLogin(body.login);
      const password = LoginPasswordSchema.parse(body.password);

      const user = ctx.store.findUserByLoginNorm(loginNorm);
      // Нет пользователя или он удалён: тот же расчёт scrypt, что и для
      // реального пароля, иначе время ответа выдаёт существование логина.
      if (user === undefined || user.deletedAt !== null) {
        await verifyPasswordDummy(password);
        logWarn('auth', 'login failed', { requestId: request.id, reason: 'unknown_login' });
        return reply.code(401).send({
          error: { code: 'invalid_credentials', message: 'Неверный логин или пароль' },
        });
      }

      const passwordOk = await verifyPassword(password, user.passwordHash);
      if (!passwordOk) {
        logWarn('auth', 'login failed', {
          requestId: request.id,
          userId: user.id,
          reason: 'wrong_password',
        });
        return reply.code(401).send({
          error: { code: 'invalid_credentials', message: 'Неверный логин или пароль' },
        });
      }

      // Пароль верный, но доступ закрыт: не раскрываем это до проверки пароля.
      if (user.blockedAt !== null) {
        logWarn('auth', 'login blocked', { requestId: request.id, userId: user.id });
        return reply.code(403).send({
          error: { code: 'user_blocked', message: 'Учётная запись заблокирована' },
        });
      }

      const now = new Date().toISOString();
      ctx.store.touchLastLogin(user.id, now);
      try {
        ctx.store.purgeExpiredSessions(now);
      } catch (error) {
        // Уборка не должна ломать вход: ошибка только в лог, без деталей.
        logWarn('auth', 'session purge failed', {
          reason: error instanceof Error ? error.message : String(error),
        });
      }

      issueSession(deps, reply, user, {
        remember: body.remember === true,
        ...clientInfo(request),
      });
      logInfo('auth', 'login succeeded', { requestId: request.id, userId: user.id });
      return { user: toPublicUser(user) };
    },
  );

  app.post('/api/auth/logout', async (request, reply) => {
    const tokenHash = sessionTokenHash(request);
    if (tokenHash !== undefined) {
      ctx.store.revokeSession(tokenHash, new Date().toISOString());
    }
    clearSessionCookie(deps, reply);
    logInfo('auth', 'logout', { requestId: request.id, hadSession: tokenHash !== undefined });
    // Идемпотентно: повторный выход без сессии — тоже 204.
    return reply.code(204).send();
  });

  app.post('/api/auth/logout-all', async (request, reply) => {
    if (request.user === null) {
      return reply.code(401).send({
        error: { code: 'unauthorized', message: 'Требуется вход' },
      });
    }
    const revoked = ctx.store.revokeAllSessions(request.user.id, new Date().toISOString());
    clearSessionCookie(deps, reply);
    logInfo('auth', 'logout all', { requestId: request.id, userId: request.user.id, revoked });
    return reply.code(204).send();
  });

  app.get('/api/auth/me', async (request, reply) => {
    if (request.user === null) {
      return reply.code(401).send({
        error: { code: 'unauthorized', message: 'Требуется вход' },
      });
    }
    const user = ctx.store.findUserById(request.user.id);
    if (user === undefined || user.deletedAt !== null) {
      return reply.code(401).send({
        error: { code: 'unauthorized', message: 'Требуется вход' },
      });
    }
    return { user: toPublicUser(user) };
  });

  app.post(
    '/api/auth/claim',
    { config: { rateLimit: RATE_LIMITS.claim } },
    async (request, reply) => {
      if (request.user === null) {
        return reply.code(401).send({
          error: { code: 'unauthorized', message: 'Требуется вход' },
        });
      }
      const body = ClaimSchema.parse(request.body ?? {});
      const today = utcToday();
      const invalidDay = body.visits.find((day) => !isValidDay(day, today));
      if (invalidDay !== undefined) {
        return reply.code(400).send({
          error: {
            code: 'validation_failed',
            message: `Некорректный день визита: ${invalidDay}`,
          },
        });
      }

      const userId = request.user.id;
      const claim = remapPatchAliases(ctx.store, body.progress);
      const visits = [...new Set(body.visits)];
      const now = new Date().toISOString();

      // Проверка claimed_at и запись — в одной транзакции: два параллельных
      // claim не создадут двойной мерж и не перезапишут прогресс повторно.
      const merged = ctx.store.runInTransaction(() => {
        const fresh = ctx.store.findUserById(userId);
        if (fresh === undefined) {
          throw new HttpError(401, 'unauthorized', 'Требуется вход');
        }
        if (fresh.claimedAt !== null) {
          throw new HttpError(409, 'already_claimed', 'Прогресс уже перенесён');
        }
        const current = ctx.store.getProgress(userId) ?? emptyProgress();
        const next = mergeClaimProgress(current, claim);
        ctx.store.saveProgress(userId, next, now);
        for (const day of visits) {
          ctx.store.upsertActivityDay(userId, day);
        }
        ctx.store.markClaimed(userId, now);
        return next;
      });

      logInfo('auth', 'progress claimed', {
        requestId: request.id,
        userId,
        completed: merged.completedNodes.length,
        notes: Object.keys(merged.notes).length,
        visits: visits.length,
      });
      return { claimed: true, progress: merged };
    },
  );
}
