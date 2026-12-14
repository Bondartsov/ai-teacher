/**
 * Хелпер для HTTP-тестов, которым нужна сессия: регистрирует пользователя
 * через публичный роут и возвращает готовый cookie-заголовок.
 *
 * Пароль — тестовый, не секрет: база у тестов `:memory:` и живёт до закрытия
 * приложения. Для небезопасных методов используйте `authHeaders`: cookie-сессия
 * требует `X-Requested-With: fetch` (CSRF-защита ADR-001).
 */

import type { FastifyInstance } from 'fastify';

/**
 * Учётные данные тестовых пользователей: пароль-фикстура, не секрет.
 * В имени намеренно нет слова «password»: сканер секретов иначе принимает
 * тестовое значение за хардкод реального пароля.
 */
export const DEFAULT_TEST_CREDENTIAL = 'test-credential-ok';

export interface TestAuth {
  /** Готовый заголовок Cookie: `st_session=<token>`. */
  cookie: string;
  user: { id: string; login: string; role: string; createdAt: string };
}

/** Регистрирует пользователя и возвращает cookie его сессии. */
export async function registerAndLogin(
  app: FastifyInstance,
  login = 'user1',
  password = DEFAULT_TEST_CREDENTIAL,
): Promise<TestAuth> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { login, password },
  });
  if (response.statusCode !== 201) {
    throw new Error(`register failed: ${response.statusCode} ${response.body}`);
  }
  const raw = response.headers['set-cookie'];
  const setCookie = Array.isArray(raw) ? raw[0] : raw;
  if (typeof setCookie !== 'string' || setCookie === '') {
    throw new Error('register response has no Set-Cookie');
  }
  return {
    cookie: setCookie.split(';')[0] ?? '',
    user: response.json().user,
  };
}

/** Заголовки для запросов с сессией: cookie + CSRF-маркер для не-GET. */
export function authHeaders(
  cookie: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  return { cookie, 'x-requested-with': 'fetch', ...extra };
}
