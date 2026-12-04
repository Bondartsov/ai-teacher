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

/** Проверяет админ-доступ по заголовкам запроса. */
export function isAdminRequest(config: Config, request: FastifyRequest): boolean {
  return isAdminToken(config, headerValue(request.headers['x-admin-token']));
}

/** preHandler: 401, если админ-токен неверный или не задан в окружении. */
export function adminGuard(config: Config): preHandlerHookHandler {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (isAdminRequest(config, request)) {
      return;
    }
    logWarn('auth', 'admin access denied', {
      requestId: request.id,
      method: request.method,
      url: request.url,
      ip: request.ip,
      reason: config.adminToken === '' ? 'token_not_configured' : 'invalid_token',
    });
    return reply.code(401).send({
      error: {
        code: 'unauthorized',
        message: 'Требуется корректный заголовок X-Admin-Token',
      },
    });
  };
}
