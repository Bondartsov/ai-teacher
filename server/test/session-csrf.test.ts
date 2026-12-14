/**
 * Cookie-сессии и CSRF-защита (ADR-001) на тестовом Fastify-инстансе.
 *
 * Плагин только заполняет request.session/request.user и проверяет CSRF;
 * 401 для гостя выдаёт локальный preHandler теста, как это будет делать
 * auth-роут волны 2. Хранилище — ':memory:', часы фиксированы.
 */

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Config } from '../src/config';
import { openStore, type Store, type UserRecord } from '../src/db';
import { parseCookies, serializeCookie } from '../src/http/cookies';
import { setLogLevel } from '../src/logger';
import {
  clearSessionCookie,
  hashSessionToken,
  issueSession,
  revokeCurrentSession,
  SESSION_COOKIE_NAME,
  sessionPlugin,
  sessionTokenHash,
  type SessionDeps,
} from '../src/session';

const NOW_ISO = '2026-12-14T10:00:00.000Z';
const FUTURE_ISO = '2026-12-15T10:00:00.000Z';
const PAST_ISO = '2026-12-13T10:00:00.000Z';

function makeConfig(overrides: Partial<Config> = {}): Config {
  return {
    repoRoot: process.cwd(),
    nodeEnv: 'test',
    port: 0,
    host: '127.0.0.1',
    adminToken: 'session-test-token',
    dbFile: ':memory:',
    webDist: join(tmpdir(), `ai-teacher-session-no-dist-${process.pid}`),
    logLevel: 'silent',
    quizPassThreshold: 80,
    warnings: [],
    cookieSecure: false,
    sessionTtlHours: 12,
    rememberTtlDays: 30,
    csrfOrigins: ['localhost', '127.0.0.1'],
    ...overrides,
  };
}

interface TestApp {
  app: FastifyInstance;
  store: Store;
  config: Config;
  clock: { current: Date };
  deps: SessionDeps;
}

async function createTestApp(overrides: Partial<Config> = {}): Promise<TestApp> {
  const config = makeConfig(overrides);
  const store = openStore(config);
  const clock = { current: new Date(NOW_ISO) };
  const deps: SessionDeps = { config, store, now: () => clock.current };
  const app = Fastify({ logger: false });
  await sessionPlugin(app, deps);

  // Локальный guard теста: плагин сам не блокирует гостей.
  const requireUser = async (
    request: { user: unknown },
    reply: FastifyReply,
  ): Promise<void> => {
    if (request.user === null) {
      await reply.code(401).send({ error: { code: 'unauthorized', message: 'Требуется вход' } });
    }
  };

  app.get('/me', { preHandler: requireUser }, async (request) => ({
    user: request.user,
    session: request.session,
  }));
  app.post('/action', async () => ({ ok: true }));
  app.post('/login-test', async (request, reply) => {
    const user = store.findUserByLoginNorm('тест');
    if (user === undefined) {
      throw new Error('test user is missing');
    }
    const remember = (request.query as { remember?: string }).remember === '1';
    const userAgent = request.headers['user-agent'];
    return issueSession(deps, reply, user, {
      remember,
      userAgent: typeof userAgent === 'string' ? userAgent : null,
      ip: request.ip,
    });
  });
  app.post('/logout-test', async (request, reply) => ({
    revoked: revokeCurrentSession(deps, reply, sessionTokenHash(request)),
  }));

  await app.ready();
  return { app, store, config, clock, deps };
}

function seedUser(store: Store): UserRecord {
  return store.createUser({ login: 'Тест', loginNorm: 'тест', passwordHash: 'test-hash' });
}

function seedSession(store: Store, userId: string, token: string, expiresAt = FUTURE_ISO): string {
  store.insertSession({
    tokenHash: hashSessionToken(token),
    userId,
    expiresAt,
    remember: false,
    createdAt: NOW_ISO,
  });
  return token;
}

function cookieHeader(token: string): string {
  return `${SESSION_COOKIE_NAME}=${token}`;
}

function setCookieHeader(response: { headers: Record<string, string | string[] | undefined> }): string {
  const raw = response.headers['set-cookie'];
  return Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
}

function cookieValue(setCookie: string): string {
  const first = setCookie.split(';')[0] ?? '';
  return first.slice(first.indexOf('=') + 1);
}

let ctx: TestApp;

beforeEach(async () => {
  setLogLevel('silent');
  ctx = await createTestApp();
});

afterEach(async () => {
  await ctx.app.close();
  ctx.store.close();
});

describe('cookie helpers', () => {
  it('parseCookies разбирает пары, пробелы и пустые значения', () => {
    expect(parseCookies(undefined)).toEqual({});
    expect(parseCookies('a=1; b=hello%20world; broken; =x; c=')).toEqual({
      a: '1',
      b: 'hello world',
      c: '',
    });
    expect(parseCookies('bad=%E0%A4%A')).toEqual({ bad: '%E0%A4%A' });
  });

  it('serializeCookie ставит безопасные атрибуты и Secure по флагу', () => {
    expect(serializeCookie('st_session', 'abc', { maxAgeSec: 60 })).toBe(
      'st_session=abc; Path=/; Max-Age=60; HttpOnly; SameSite=Lax',
    );
    expect(serializeCookie('st_session', 'abc', { maxAgeSec: 0, secure: true })).toBe(
      'st_session=abc; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure',
    );
  });
});

describe('issueSession', () => {
  it('ставит cookie с TTL 12 часов, HttpOnly и SameSite=Lax без Secure по умолчанию', async () => {
    const user = seedUser(ctx.store);
    const response = await ctx.app.inject({ method: 'POST', url: '/login-test' });
    expect(response.statusCode).toBe(200);

    const cookie = setCookieHeader(response);
    expect(cookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('Max-Age=43200');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).not.toContain('Secure');

    const token = cookieValue(cookie);
    const stored = ctx.store.getSessionByHash(hashSessionToken(token));
    expect(stored?.session).toMatchObject({ userId: user.id, remember: false });
    expect(stored?.user.login).toBe('Тест');
  });

  it('remember даёт TTL из rememberTtlDays, cookieSecure включает Secure', async () => {
    const custom = await createTestApp({
      cookieSecure: true,
      rememberTtlDays: 7,
      sessionTtlHours: 2,
    });
    try {
      const user = seedUser(custom.store);
      const response = await custom.app.inject({
        method: 'POST',
        url: '/login-test?remember=1',
      });
      expect(response.statusCode).toBe(200);
      const cookie = setCookieHeader(response);
      expect(cookie).toContain('Max-Age=604800');
      expect(cookie).toContain('Secure');

      const token = cookieValue(cookie);
      const stored = custom.store.getSessionByHash(hashSessionToken(token));
      expect(stored?.session).toMatchObject({ userId: user.id, remember: true });
      expect(stored?.session.expiresAt).toBe('2026-12-21T10:00:00.000Z');
    } finally {
      await custom.app.close();
      custom.store.close();
    }
  });
});

describe('валидация сессии', () => {
  it('GET /me с валидной cookie отдаёт пользователя и сессию без хэша', async () => {
    const user = seedUser(ctx.store);
    const token = seedSession(ctx.store, user.id, 'valid-token');

    const response = await ctx.app.inject({
      method: 'GET',
      url: '/me',
      headers: { cookie: cookieHeader(token) },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.user).toEqual({ id: user.id, login: 'Тест', role: 'user' });
    expect(body.session).toMatchObject({ userId: user.id, remember: false });
    expect(body.session).not.toHaveProperty('tokenHash');
  });

  it('без cookie и с неизвестным токеном — гость (401 от guard)', async () => {
    for (const headers of [{}, { cookie: cookieHeader('unknown-token') }]) {
      const response = await ctx.app.inject({ method: 'GET', url: '/me', headers });
      expect(response.statusCode).toBe(401);
    }
  });

  it('истёкшая и отозванная сессии недействительны', async () => {
    const user = seedUser(ctx.store);
    const expired = seedSession(ctx.store, user.id, 'expired-token', PAST_ISO);
    const revoked = seedSession(ctx.store, user.id, 'revoked-token');
    ctx.store.revokeSession(hashSessionToken(revoked), NOW_ISO);

    for (const token of [expired, revoked]) {
      const response = await ctx.app.inject({
        method: 'GET',
        url: '/me',
        headers: { cookie: cookieHeader(token) },
      });
      expect(response.statusCode).toBe(401);
    }
  });

  it('заблокированный и удалённый пользователь не получают сессию', async () => {
    const blocked = seedUser(ctx.store);
    const blockedToken = seedSession(ctx.store, blocked.id, 'blocked-token');
    ctx.store.setBlocked(blocked.id, NOW_ISO);

    const deleted = ctx.store.createUser({
      login: 'Удалённый',
      loginNorm: 'удалённый',
      passwordHash: 'test-hash',
    });
    const deletedToken = seedSession(ctx.store, deleted.id, 'deleted-token');
    ctx.store.softDeleteUser(deleted.id, NOW_ISO);

    for (const token of [blockedToken, deletedToken]) {
      const response = await ctx.app.inject({
        method: 'GET',
        url: '/me',
        headers: { cookie: cookieHeader(token) },
      });
      expect(response.statusCode).toBe(401);
    }
  });

  it('last_seen_at обновляется не чаще раза в час', async () => {
    const user = seedUser(ctx.store);
    const token = seedSession(ctx.store, user.id, 'sliding-token');

    const call = async (): Promise<void> => {
      const response = await ctx.app.inject({
        method: 'GET',
        url: '/me',
        headers: { cookie: cookieHeader(token) },
      });
      expect(response.statusCode).toBe(200);
    };

    await call();
    expect(ctx.store.listSessions(user.id)[0]?.lastSeenAt).toBe(NOW_ISO);

    ctx.clock.current = new Date('2026-12-14T10:30:00.000Z');
    await call();
    expect(ctx.store.listSessions(user.id)[0]?.lastSeenAt).toBe(NOW_ISO);

    ctx.clock.current = new Date('2026-12-14T11:01:00.000Z');
    await call();
    expect(ctx.store.listSessions(user.id)[0]?.lastSeenAt).toBe('2026-12-14T11:01:00.000Z');
  });
});

describe('CSRF и Origin', () => {
  async function authenticatedPost(headers: Record<string, string> = {}) {
    const user = seedUser(ctx.store);
    const token = seedSession(ctx.store, user.id, `csrf-${Math.random().toString(36).slice(2)}`);
    return ctx.app.inject({
      method: 'POST',
      url: '/action',
      headers: { cookie: cookieHeader(token), ...headers },
    });
  }

  it('POST с cookie без X-Requested-With → 403 csrf_required', async () => {
    const response = await authenticatedPost();
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('csrf_required');
  });

  it('POST с cookie и X-Requested-With: fetch → 200', async () => {
    const response = await authenticatedPost({ 'x-requested-with': 'fetch' });
    expect(response.statusCode).toBe(200);
  });

  it('чужой Origin → 403 origin_forbidden, разрешённый → 200', async () => {
    const user = seedUser(ctx.store);
    const token = seedSession(ctx.store, user.id, 'origin-token');
    const headers = { cookie: cookieHeader(token), 'x-requested-with': 'fetch' };

    const foreign = await ctx.app.inject({
      method: 'POST',
      url: '/action',
      headers: { ...headers, origin: 'https://evil.example' },
    });
    expect(foreign.statusCode).toBe(403);
    expect(foreign.json().error.code).toBe('origin_forbidden');

    const allowed = await ctx.app.inject({
      method: 'POST',
      url: '/action',
      headers: { ...headers, origin: 'https://localhost:3000' },
    });
    expect(allowed.statusCode).toBe(200);
  });

  it('GET с чужим Origin не блокируется: CSRF только для не-GET', async () => {
    const user = seedUser(ctx.store);
    const token = seedSession(ctx.store, user.id, 'get-origin-token');
    const response = await ctx.app.inject({
      method: 'GET',
      url: '/me',
      headers: { cookie: cookieHeader(token), origin: 'https://evil.example' },
    });
    expect(response.statusCode).toBe(200);
  });

  it('валидный X-Admin-Token освобождает POST от CSRF-заголовка', async () => {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/action',
      headers: { 'x-admin-token': 'session-test-token' },
    });
    expect(response.statusCode).toBe(200);
  });
});

describe('revokeCurrentSession', () => {
  it('отзывает сессию и очищает cookie', async () => {
    const user = seedUser(ctx.store);
    const token = seedSession(ctx.store, user.id, 'logout-token');

    const response = await ctx.app.inject({
      method: 'POST',
      url: '/logout-test',
      headers: { cookie: cookieHeader(token), 'x-requested-with': 'fetch' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ revoked: 1 });
    expect(setCookieHeader(response)).toContain('Max-Age=0');

    const after = await ctx.app.inject({
      method: 'GET',
      url: '/me',
      headers: { cookie: cookieHeader(token) },
    });
    expect(after.statusCode).toBe(401);
  });

  it('clearSessionCookie доступен отдельно и не требует сессии', () => {
    const headers: Record<string, string> = {};
    const reply = {
      header(name: string, value: string) {
        headers[name] = value;
        return reply;
      },
    } as unknown as FastifyReply;
    clearSessionCookie(ctx.deps, reply);
    expect(headers['set-cookie']).toContain('Max-Age=0');
    expect(headers['set-cookie']).toContain(`${SESSION_COOKIE_NAME}=`);
  });
});
