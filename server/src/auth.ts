/**
 * Админ-аутентификация по заголовку `X-Admin-Token`.
 *
 * Сравнение — timing-safe: оба значения хешируются SHA-256, затем
 * сравниваются `timingSafeEqual`. Это убирает утечку длины и времени.
 * Токен в логи не попадает.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import type { Config } from './config';
import { logWarn } from './logger';

function headerValue(value: string | string[] | undefined): string | undefined {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value) && value.length > 0) {
    return value[0];
  }
  return undefined;
}

/** Проверяет токен: пустой ADMIN_TOKEN отключает админ-доступ полностью. */
export function isAdminToken(config: Config, provided: string | undefined): boolean {
  if (config.adminToken === '' || provided === undefined) {
    return false;
  }
  const expected = createHash('sha256').update(config.adminToken, 'utf8').digest();
  const actual = createHash('sha256').update(provided, 'utf8').digest();
  return timingSafeEqual(expected, actual);
}

/**
 * Проверяет админ-доступ: сначала валидный `X-Admin-Token` (CLI batch-patch
 * и админка по токену), иначе сессия с ролью admin (заполняет sessionPlugin).
 * Токен-путь первым: существующие потребители не меняют поведение.
 */
export function isAdminRequest(config: Config, request: FastifyRequest): boolean {
  if (isAdminToken(config, headerValue(request.headers['x-admin-token']))) {
    return true;
  }
  return request.user?.role === 'admin';
}

/** preHandler: 401, если нет ни валидного токена, ни админ-сессии. */
export function adminGuard(config: Config): preHandlerHookHandler {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (isAdminRequest(config, request)) {
      return;
    }
    const reason =
      request.user !== null && request.user !== undefined
        ? 'not_admin'
        : config.adminToken === ''
          ? 'token_not_configured'
          : 'invalid_token';
    logWarn('auth', 'admin access denied', {
      requestId: request.id,
      method: request.method,
      url: request.url,
      ip: request.ip,
      reason,
    });
    return reply.code(401).send({
      error: {
        code: 'unauthorized',
        message: 'Требуется административный доступ',
      },
    });
  };
}
