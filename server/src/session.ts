/**
 * Серверные cookie-сессии и CSRF-защита (ADR-001), без `@fastify/cookie`.
 *
 * Плагин заполняет `request.session`/`request.user` по cookie `st_session`
 * и проверяет CSRF для небезопасных методов. Плагин НЕ блокирует запросы
 * без сессии: решение «401 или публичный доступ» принимает роут (волна 2).
 *
 * Применяется напрямую к корневому инстансу (`sessionPlugin(app, ctx)`),
 * а не через `app.register`: так `onRequest`-хук покрывает все маршруты
 * приложения, а не только вложенный scope.
 *
 * Безопасность:
 * - в cookie — случайный токен (32 байта base64url), в БД — только SHA-256;
 * - блокировка/удаление пользователя делают сессию недействительной;
 * - CSRF: для не-GET запросов с cookie требуется `X-Requested-With: fetch`,
 *   чужой `Origin` отвергается, валидный `X-Admin-Token` освобождён;
 * - токены и cookie в логи не попадают.
 */

import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isAdminToken } from './auth';
import { DEFAULT_CORS_HOSTS, parseHostList, type Config } from './config';
import type { SessionWithUser, Store, UserRole } from './db';
import { parseCookies, serializeCookie } from './http/cookies';
import { logWarn } from './logger';

/** Имя сессионной cookie. */
export const SESSION_COOKIE_NAME = 'st_session';

/** Дефолты TTL, если опциональные поля Config не заданы (старые литералы тестов). */
export const SESSION_TTL_HOURS_DEFAULT = 12;
export const REMEMBER_TTL_DAYS_DEFAULT = 30;

/** Как часто обновлять last_seen_at при активности (не чаще раза в час). */
const LAST_SEEN_REFRESH_MS = 60 * 60 * 1000;

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Зависимости сессионного слоя: конфиг, хранилище и часы (для тестов). */
export interface SessionDeps {
  config: Config;
  store: Store;
  now?: () => Date;
}

/** Сессия в запросе: минимум для роутов, без хэша токена. */
export interface AuthSession {
  id: string;
  userId: string;
  expiresAt: string;
  remember: boolean;
}

/** Пользователь в запросе: без passwordHash/loginNorm. */
export interface AuthUser {
  id: string;
  login: string;
  role: UserRole;
}

declare module 'fastify' {
  interface FastifyRequest {
    session: AuthSession | null;
    user: AuthUser | null;
  }
}

/** SHA-256 токена в hex: в БД и в поиске участвует только хэш. */
export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Новый случайный токен сессии (256 бит). */
export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Токен из cookie запроса (undefined, если cookie нет). */
export function readSessionToken(request: FastifyRequest): string | undefined {
  const token = parseCookies(request.headers.cookie)[SESSION_COOKIE_NAME];
  return token === undefined || token === '' ? undefined : token;
}

/** Хэш токена текущего запроса — для revokeCurrentSession в роутах. */
export function sessionTokenHash(request: FastifyRequest): string | undefined {
  const token = readSessionToken(request);
  return token === undefined ? undefined : hashSessionToken(token);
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

/** Сессия действительна: не отозвана, не истекла, пользователь не заблокирован/удалён. */
function isSessionUsable(found: SessionWithUser, nowMs: number): boolean {
  if (found.session.revokedAt !== null) {
    return false;
  }
  const expiresAtMs = Date.parse(found.session.expiresAt);
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs) {
    return false;
  }
  return found.user.blockedAt === null && found.user.deletedAt === null;
}

/** Хосты, которым разрешён Origin: config.csrfOrigins, иначе CORS-дефолт. */
function allowedOriginHosts(config: Config): Set<string> {
  return new Set(config.csrfOrigins ?? parseHostList(DEFAULT_CORS_HOSTS));
}

function isOriginAllowed(origin: string, hosts: ReadonlySet<string>): boolean {
  try {
    return hosts.has(new URL(origin).hostname.toLowerCase());
  } catch {
    // `null`, мусор и относительные origin — не разрешаем.
    return false;
  }
}

/**
 * Инстансы, к которым плагин уже применён. Повторный вызов — no-op:
 * `buildApp` и тесты могут звать его несколько раз, а декораторы и хуки
 * нельзя регистрировать дважды.
 */
const installedInstances = new WeakSet<FastifyInstance>();

/**
 * Плагин сессий. Вызывать до регистрации маршрутов:
 * `await sessionPlugin(app, { config, store })`. Идемпотентен по инстансу.
 */
export async function sessionPlugin(app: FastifyInstance, deps: SessionDeps): Promise<void> {
  if (installedInstances.has(app)) {
    return;
  }
  installedInstances.add(app);

  const clock = deps.now ?? ((): Date => new Date());
  const originHosts = allowedOriginHosts(deps.config);

  if (!app.hasRequestDecorator('session')) {
    app.decorateRequest('session', null);
  }
  if (!app.hasRequestDecorator('user')) {
    app.decorateRequest('user', null);
  }

  app.addHook('onRequest', async (request, reply) => {
    const now = clock();
    const nowMs = now.getTime();

    const token = readSessionToken(request);
    if (token !== undefined) {
      const tokenHash = hashSessionToken(token);
      const found = deps.store.getSessionByHash(tokenHash);
      if (found !== undefined && isSessionUsable(found, nowMs)) {
        request.session = {
          id: found.session.id,
          userId: found.session.userId,
          expiresAt: found.session.expiresAt,
          remember: found.session.remember,
        };
        request.user = {
          id: found.user.id,
          login: found.user.login,
          role: found.user.role,
        };

        // Скользящая отметка активности: не чаще раза в час.
        const lastSeenMs =
          found.session.lastSeenAt === null ? Number.NaN : Date.parse(found.session.lastSeenAt);
        if (!Number.isFinite(lastSeenMs) || nowMs - lastSeenMs >= LAST_SEEN_REFRESH_MS) {
          deps.store.touchSessionLastSeen(tokenHash, now.toISOString());
        }
      }
    }

    if (SAFE_METHODS.has(request.method.toUpperCase())) {
      return;
    }
    // Валидный админ-токен освобождён от CSRF: админка ходит с ним, не с cookie.
    // Только токен, не admin-сессия: cookie-сессию защищаем от CSRF всегда.
    if (isAdminToken(deps.config, headerValue(request.headers['x-admin-token']))) {
      return;
    }

    const origin = headerValue(request.headers.origin);
    if (origin !== undefined && !isOriginAllowed(origin, originHosts)) {
      logWarn('auth', 'origin rejected', {
        requestId: request.id,
        method: request.method,
        url: request.url,
      });
      return reply.code(403).send({
        error: { code: 'origin_forbidden', message: 'Источник запроса не разрешён' },
      });
    }

    // Выход освобождён от CSRF-маркера: форсированный разлогин — низкий риск,
    // а повторный logout после отзыва сессии обязан оставаться идемпотентным.
    const isLogout =
      request.method.toUpperCase() === 'POST' &&
      (request.url.split('?')[0] ?? '') === '/api/auth/logout';
    if (
      !isLogout &&
      request.user !== null &&
      headerValue(request.headers['x-requested-with'])?.toLowerCase() !== 'fetch'
    ) {
      logWarn('auth', 'csrf header required', {
        requestId: request.id,
        method: request.method,
        url: request.url,
      });
      return reply.code(403).send({
        error: { code: 'csrf_required', message: 'Требуется заголовок X-Requested-With: fetch' },
      });
    }
  });
}

/** Параметры выдачи сессии. */
export interface IssueSessionOptions {
  remember?: boolean;
  userAgent?: string | null;
  ip?: string | null;
}

/** Результат выдачи: токен нужен только для Set-Cookie, хэш — для revoke. */
export interface IssuedSession {
  token: string;
  tokenHash: string;
  expiresAt: string;
  maxAgeSec: number;
}

/**
 * Создаёт сессию и устанавливает cookie `st_session`.
 * TTL: remember → rememberTtlDays (30), иначе sessionTtlHours (12).
 */
export function issueSession(
  deps: SessionDeps,
  reply: FastifyReply,
  user: { id: string },
  options: IssueSessionOptions = {},
): IssuedSession {
  const now = (deps.now ?? ((): Date => new Date()))();
  const remember = options.remember === true;
  const maxAgeSec = Math.round(
    remember
      ? (deps.config.rememberTtlDays ?? REMEMBER_TTL_DAYS_DEFAULT) * 86_400
      : (deps.config.sessionTtlHours ?? SESSION_TTL_HOURS_DEFAULT) * 3_600,
  );
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(now.getTime() + maxAgeSec * 1_000).toISOString();

  deps.store.insertSession({
    tokenHash,
    userId: user.id,
    expiresAt,
    remember,
    userAgent: options.userAgent ?? null,
    ip: options.ip ?? null,
    createdAt: now.toISOString(),
  });

  reply.header(
    'set-cookie',
    serializeCookie(SESSION_COOKIE_NAME, token, {
      maxAgeSec,
      secure: deps.config.cookieSecure ?? false,
    }),
  );

  return { token, tokenHash, expiresAt, maxAgeSec };
}

/** Очищает cookie сессии (Max-Age=0, те же Path/SameSite/HttpOnly). */
export function clearSessionCookie(deps: SessionDeps, reply: FastifyReply): void {
  reply.header(
    'set-cookie',
    serializeCookie(SESSION_COOKIE_NAME, '', {
      maxAgeSec: 0,
      secure: deps.config.cookieSecure ?? false,
    }),
  );
}

/**
 * Отзывает текущую сессию (если хэш передан) и очищает cookie.
 * Возвращает число отозванных строк: 0 — сессии уже не было.
 */
export function revokeCurrentSession(
  deps: SessionDeps,
  reply: FastifyReply,
  tokenHash: string | undefined,
  now: Date = (deps.now ?? ((): Date => new Date()))(),
): number {
  const revoked =
    tokenHash === undefined ? 0 : deps.store.revokeSession(tokenHash, now.toISOString());
  clearSessionCookie(deps, reply);
  return revoked;
}
