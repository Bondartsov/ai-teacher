/**
 * Auth-роуты волны 2 на настоящем приложении (`buildApp`, БД `:memory:`).
 *
 * Покрываем: регистрацию/вход и одинаковый ответ для «нет пользователя» и
 * «неверный пароль», блокировку, выход (идемпотентный), logout-all, claim
 * с приоритетом серверных заметок, изоляцию прогресса, статистику, лимиты,
 * CSRF через интеграцию и матрицу gate (публичные/сессия/токен).
 *
 * data/app.db и .env не затрагиваются; пароли в тестах — тестовые значения.
 */

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  computeLevel,
  computeXp,
  totalXpForLevel,
  type ProgressPayload,
} from '@skill-tree/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type AppContext } from '../src/app';
import type { Config } from '../src/config';
import { utcToday } from '../src/days';
import { openStore, type NodeInput, type Store } from '../src/db';
import { setLogLevel } from '../src/logger';
import { hashPassword } from '../src/password';
import {
  DEFAULT_TEST_CREDENTIAL,
  authHeaders,
  registerAndLogin,
} from './helpers/auth';

const ADMIN_HEADERS = { 'x-admin-token': 'auth-routes-test-token' };

function makeConfig(overrides: Partial<Config> = {}): Config {
  return {
    repoRoot: process.cwd(),
    nodeEnv: 'test',
    port: 0,
    host: '127.0.0.1',
    adminToken: 'auth-routes-test-token',
    dbFile: ':memory:',
    webDist: join(tmpdir(), `ai-teacher-auth-routes-no-dist-${process.pid}`),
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

function makeNode(id: string, overrides: Partial<NodeInput> = {}): NodeInput {
  return {
    id,
    branchId: 'br',
    title: id,
    summary: null,
    contentMd: 'Теория',
    practiceMd: '',
    resourcesMd: '',
    tier: 1,
    xp: 100,
    requires: [],
    requiredLevel: 1,
    positionX: 0,
    positionY: 0,
    status: 'published',
    sortOrder: 0,
    achievementId: null,
    quiz: [],
    ...overrides,
  };
}

let app: FastifyInstance;
let store: Store;
let config: Config;

beforeEach(async () => {
  setLogLevel('silent');
  config = makeConfig();
  store = openStore(config);
  app = await buildApp({ config, store } as AppContext);
});

afterEach(async () => {
  await app.close();
  store.close();
});

function setCookieOf(response: { headers: Record<string, string | string[] | undefined> }): string {
  const raw = response.headers['set-cookie'];
  return Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
}

function cookieOf(response: { headers: Record<string, string | string[] | undefined> }): string {
  return setCookieOf(response).split(';')[0] ?? '';
}

/** Завтра по UTC: разрешено валидатором (клиент в поясе +N). */
function tomorrowUtc(): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/** Послезавтра по UTC: уже за пределами допуска (+2 дня → 400). */
function dayAfterTomorrowUtc(): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + 2);
  return date.toISOString().slice(0, 10);
}

function login(loginName: string, password: string) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { login: loginName, password },
  });
}

describe('регистрация', () => {
  it('201: cookie HttpOnly/SameSite=Lax, профиль без служебных полей', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { login: 'User1', password: DEFAULT_TEST_CREDENTIAL },
    });
    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.user).toMatchObject({ login: 'User1', role: 'user' });
    expect(typeof body.user.createdAt).toBe('string');
    expect(body.user).not.toHaveProperty('passwordHash');
    expect(body.user).not.toHaveProperty('loginNorm');

    const cookie = setCookieOf(response);
    expect(cookie).toContain('st_session=');
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('Max-Age=43200');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).not.toContain('Secure');
  });

  it('дубль логина в другом регистре и soft-deleted логин → 409 login_taken', async () => {
    const first = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { login: 'Taken', password: DEFAULT_TEST_CREDENTIAL },
    });
    expect(first.statusCode).toBe(201);

    // Регистр не важен: normalized-логин совпадает.
    for (const loginName of ['taken', 'TAKEN']) {
      const duplicate = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: { login: loginName, password: DEFAULT_TEST_CREDENTIAL },
      });
      expect(duplicate.statusCode).toBe(409);
      expect(duplicate.json().error.code).toBe('login_taken');
    }

    const deleted = store.createUser({
      login: 'Deleted',
      loginNorm: 'deleted',
      passwordHash: await hashPassword(DEFAULT_TEST_CREDENTIAL),
    });
    store.softDeleteUser(deleted.id, new Date().toISOString());
    const softDeleted = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { login: 'Deleted', password: DEFAULT_TEST_CREDENTIAL },
    });
    expect(softDeleted.statusCode).toBe(409);
    expect(softDeleted.json().error.code).toBe('login_taken');
  });

  it('короткий пароль и битый логин → 400 validation_failed', async () => {
    for (const payload of [
      { login: 'Valid1', password: 'short' },
      { login: 'ю', password: DEFAULT_TEST_CREDENTIAL },
      {},
    ]) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload,
      });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('validation_failed');
    }
  });
});

describe('вход', () => {
  it('неверный пароль и неизвестный логин дают одинаковый invalid_credentials', async () => {
    const auth = await registerAndLogin(app, 'Login-User');
    expect(auth.user.login).toBe('Login-User');

    const wrongPassword = await login('Login-User', 'wrong-password');
    const unknownLogin = await login('Nobody-Here', DEFAULT_TEST_CREDENTIAL);

    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownLogin.statusCode).toBe(401);
    expect(wrongPassword.json()).toEqual(unknownLogin.json());
    expect(wrongPassword.json().error.code).toBe('invalid_credentials');
  });

  it('блокировка: неверный пароль → 401, верный → 403 user_blocked', async () => {
    const blocked = store.createUser({
      login: 'Blocked',
      loginNorm: 'blocked',
      passwordHash: await hashPassword(DEFAULT_TEST_CREDENTIAL),
    });
    store.setBlocked(blocked.id, new Date().toISOString());

    const wrong = await login('Blocked', 'wrong-password');
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().error.code).toBe('invalid_credentials');

    const correct = await login('Blocked', DEFAULT_TEST_CREDENTIAL);
    expect(correct.statusCode).toBe(403);
    expect(correct.json().error.code).toBe('user_blocked');
  });

  it('успешный вход выдаёт cookie и обновляет lastLoginAt', async () => {
    await registerAndLogin(app, 'Session-User');
    const response = await login('Session-User', DEFAULT_TEST_CREDENTIAL);
    expect(response.statusCode).toBe(200);
    expect(setCookieOf(response)).toContain('st_session=');

    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: cookieOf(response) },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.login).toBe('Session-User');
    const record = store.findUserByLoginNorm('session-user');
    expect(record?.lastLoginAt).toEqual(expect.any(String));
  });
});

describe('выход', () => {
  it('logout идемпотентен (204 дважды), после него /me → 401', async () => {
    const auth = await registerAndLogin(app, 'Logout-User');

    const first = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: authHeaders(auth.cookie),
    });
    expect(first.statusCode).toBe(204);
    expect(setCookieOf(first)).toContain('Max-Age=0');

    const afterLogout = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: auth.cookie },
    });
    expect(afterLogout.statusCode).toBe(401);

    const second = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: authHeaders(auth.cookie),
    });
    expect(second.statusCode).toBe(204);
  });

  it('N2: logout cookie без X-Requested-With → 204 (CSRF-exempt)', async () => {
    const auth = await registerAndLogin(app, 'Logout-NoHeader');

    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: auth.cookie },
    });
    expect(response.statusCode).toBe(204);

    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: auth.cookie },
    });
    expect(me.statusCode).toBe(401);
  });

  it('logout-all отзывает все сессии пользователя', async () => {
    const auth = await registerAndLogin(app, 'Multi-User');
    const secondLogin = await login('Multi-User', DEFAULT_TEST_CREDENTIAL);
    expect(secondLogin.statusCode).toBe(200);
    const secondCookie = cookieOf(secondLogin);

    const all = await app.inject({
      method: 'POST',
      url: '/api/auth/logout-all',
      headers: authHeaders(auth.cookie),
    });
    expect(all.statusCode).toBe(204);

    for (const cookie of [auth.cookie, secondCookie]) {
      const me = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { cookie },
      });
      expect(me.statusCode).toBe(401);
    }
  });
});

describe('claim прогресса', () => {
  it('мержит union/max, серверные заметки приоритетнее, визиты пишут активность', async () => {
    const auth = await registerAndLogin(app, 'Claim-User');
    const userId = auth.user.id;

    // Серверный прогресс: completed node-a, заметка «сервер», revision 1.
    const put = await app.inject({
      method: 'PUT',
      url: '/api/progress',
      headers: authHeaders(auth.cookie),
      payload: {
        completedNodes: ['node-a'],
        notes: { 'node-x': 'сервер' },
        quizPassed: { 'node-a': 80 },
        revision: 1,
      },
    });
    expect(put.statusCode).toBe(200);

    const visits = [utcToday(), '2020-01-02', '2020-01-02'];
    const claim = await app.inject({
      method: 'POST',
      url: '/api/auth/claim',
      headers: authHeaders(auth.cookie),
      payload: {
        progress: {
          completedNodes: ['node-b'],
          notes: { 'node-x': 'локальный', 'node-y': 'локальная' },
          practiceChecklists: { 'node-x': [true, false] },
          quizPassed: { 'node-a': 90, 'node-b': 100 },
          revision: 5,
          formulaVersion: 2,
          lastVisit: '2020-01-02T00:00:00.000Z',
        },
        visits,
      },
    });
    expect(claim.statusCode).toBe(200);
    expect(claim.json().claimed).toBe(true);

    const progress = claim.json().progress as ProgressPayload;
    expect(new Set(progress.completedNodes)).toEqual(new Set(['node-a', 'node-b']));
    expect(progress.notes['node-x']).toBe('сервер');
    expect(progress.notes['node-y']).toBe('локальная');
    expect(progress.quizPassed).toMatchObject({ 'node-a': 90, 'node-b': 100 });
    expect(progress.revision).toBe(5);
    expect(progress.formulaVersion).toBe(2);
    expect(progress.practiceChecklists['node-x']).toEqual([true, false]);

    // Визиты: дедупликация и запись в activity_days.
    const days = store.listActivityDays(userId).map((row) => row.day);
    expect(days).toEqual(['2020-01-02', utcToday()]);

    // Повторный claim невозможен.
    const second = await app.inject({
      method: 'POST',
      url: '/api/auth/claim',
      headers: authHeaders(auth.cookie),
      payload: { progress: {}, visits: [] },
    });
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe('already_claimed');
  });

  it('N4: конкурентные claim — один 200, другой 409, без двойного мерджа', async () => {
    const auth = await registerAndLogin(app, 'Claim-Race');

    const claimPayload = {
      progress: { completedNodes: ['race-node'], revision: 3 },
      visits: [utcToday()],
    };
    const [first, second] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/auth/claim',
        headers: authHeaders(auth.cookie),
        payload: claimPayload,
      }),
      app.inject({
        method: 'POST',
        url: '/api/auth/claim',
        headers: authHeaders(auth.cookie),
        payload: claimPayload,
      }),
    ]);

    const statuses = [first.statusCode, second.statusCode].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const conflict = first.statusCode === 409 ? first : second;
    expect(conflict.json().error.code).toBe('already_claimed');

    const progress = await app.inject({
      method: 'GET',
      url: '/api/progress',
      headers: { cookie: auth.cookie },
    });
    expect(progress.json().completedNodes).toEqual(['race-node']);
  });

  it('невалидный или слишком будущий визит → 400; завтра по UTC разрешено', async () => {
    const auth = await registerAndLogin(app, 'Claim-Day-User');
    for (const visits of [[dayAfterTomorrowUtc()], ['2026-02-31'], ['14.12.2026']]) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/auth/claim',
        headers: authHeaders(auth.cookie),
        payload: { progress: {}, visits },
      });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('validation_failed');
    }
  });
});

describe('изоляция прогресса', () => {
  it('A PUT — B не видит; ?userId=A у B игнорируется', async () => {
    const userA = await registerAndLogin(app, 'Progress-A');
    const userB = await registerAndLogin(app, 'Progress-B');

    const put = await app.inject({
      method: 'PUT',
      url: '/api/progress',
      headers: authHeaders(userA.cookie),
      payload: { completedNodes: ['node-a'], revision: 1 },
    });
    expect(put.statusCode).toBe(200);

    const asB = await app.inject({
      method: 'GET',
      url: `/api/progress?userId=${userA.user.id}`,
      headers: { cookie: userB.cookie },
    });
    expect(asB.statusCode).toBe(200);
    expect(asB.json().completedNodes).toEqual([]);

    const asA = await app.inject({
      method: 'GET',
      url: '/api/progress',
      headers: { cookie: userA.cookie },
    });
    expect(asA.json().completedNodes).toEqual(['node-a']);
  });

  it('без сессии progress → 401 даже с валидным админ-токеном', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/progress',
      headers: ADMIN_HEADERS,
    });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe('unauthorized');
  });
});

describe('статистика и попытки', () => {
  it('xp/level совпадают с computeXp, порог сдачи серверный, среднее по попыткам', async () => {
    store.upsertBranch({
      id: 'br',
      title: 'Ветвь',
      icon: '',
      color: '#e8b15c',
      description: null,
      positionX: 0,
      positionY: 0,
      requiredLevel: 1,
      status: 'published',
      sortOrder: 0,
    });
    store.upsertNode(makeNode('n1'));

    const auth = await registerAndLogin(app, 'Stats-User');
    await login('Stats-User', DEFAULT_TEST_CREDENTIAL);

    const put = await app.inject({
      method: 'PUT',
      url: '/api/progress',
      headers: authHeaders(auth.cookie),
      payload: { completedNodes: ['n1'], quizPassed: { n1: 80 }, revision: 1 },
    });
    expect(put.statusCode).toBe(200);

    const below = await app.inject({
      method: 'POST',
      url: '/api/quiz-attempts',
      headers: authHeaders(auth.cookie),
      payload: { nodeId: 'n1', score: 79 },
    });
    expect(below.statusCode).toBe(201);
    expect(below.json()).toMatchObject({ bestScore: 79, passed: false });

    const above = await app.inject({
      method: 'POST',
      url: '/api/quiz-attempts',
      headers: authHeaders(auth.cookie),
      payload: { nodeId: 'n1', score: 85 },
    });
    expect(above.statusCode).toBe(201);
    expect(above.json()).toMatchObject({ bestScore: 85, passed: true });

    const list = await app.inject({
      method: 'GET',
      url: '/api/quiz-attempts?limit=10',
      headers: { cookie: auth.cookie },
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().attempts).toHaveLength(2);
    expect(list.json().attempts[0]).not.toHaveProperty('userId');

    const stats = await app.inject({
      method: 'GET',
      url: '/api/me/stats',
      headers: { cookie: auth.cookie },
    });
    expect(stats.statusCode).toBe(200);
    const body = stats.json();
    const xp = computeXp([{ id: 'n1', xp: 100 }], { completedNodes: ['n1'] });
    expect(body.xp).toBe(xp);
    expect(body.level).toBe(computeLevel(xp));
    expect(body.xpToNextLevel).toBe(totalXpForLevel(computeLevel(xp) + 1) - xp);
    expect(body.completedCount).toBe(1);
    expect(body.nodesTotal).toBe(1);
    expect(body.attemptsCount).toBe(2);
    // n1 сдан попыткой 85 (passed=true); провал 79 счётчик не увеличивает.
    expect(body.passedQuizCount).toBe(1);
    expect(body.averageScore).toBe(82);
    // N1: bestScores — из quiz_attempts (79, 85), а не из progress.quizPassed (80).
    expect(body.bestScores).toEqual({ n1: 85 });
    expect(body.activeDays).toBe(1);
    expect(body.lastActivityDay).toBe(utcToday());
    expect(typeof body.registeredAt).toBe('string');
    expect(typeof body.lastLoginAt).toBe('string');
  });

  it('N5: ноль попыток → averageScore=null; повторная активность в тот же день идемпотентна', async () => {
    const auth = await registerAndLogin(app, 'Stats-Empty');

    const empty = await app.inject({
      method: 'GET',
      url: '/api/me/stats',
      headers: { cookie: auth.cookie },
    });
    expect(empty.statusCode).toBe(200);
    expect(empty.json().attemptsCount).toBe(0);
    expect(empty.json().passedQuizCount).toBe(0);
    expect(empty.json().averageScore).toBeNull();
    expect(empty.json().bestScores).toEqual({});

    for (let index = 0; index < 2; index += 1) {
      const activity = await app.inject({
        method: 'POST',
        url: '/api/activity',
        headers: authHeaders(auth.cookie),
        payload: { day: utcToday() },
      });
      expect(activity.statusCode).toBe(204);
    }

    const after = await app.inject({
      method: 'GET',
      url: '/api/me/stats',
      headers: { cookie: auth.cookie },
    });
    expect(after.json().activeDays).toBe(1);
    expect(after.json().lastActivityDay).toBe(utcToday());
  });

  it('passedQuizCount: успех + провал по разным узлам дают 1, повторная сдача не растит счётчик', async () => {
    store.upsertBranch({
      id: 'br-stats',
      title: 'Ветвь-2',
      icon: '',
      color: '#e8b15c',
      description: null,
      positionX: 0,
      positionY: 0,
      requiredLevel: 1,
      status: 'published',
      sortOrder: 0,
    });
    store.upsertNode(makeNode('n1', { branchId: 'br-stats' }));
    store.upsertNode(makeNode('n2', { branchId: 'br-stats' }));

    const auth = await registerAndLogin(app, 'Passed-Count-User');

    const passedFirst = await app.inject({
      method: 'POST',
      url: '/api/quiz-attempts',
      headers: authHeaders(auth.cookie),
      payload: { nodeId: 'n1', score: 90 },
    });
    expect(passedFirst.statusCode).toBe(201);
    expect(passedFirst.json().passed).toBe(true);

    const failed = await app.inject({
      method: 'POST',
      url: '/api/quiz-attempts',
      headers: authHeaders(auth.cookie),
      payload: { nodeId: 'n2', score: 50 },
    });
    expect(failed.statusCode).toBe(201);
    expect(failed.json().passed).toBe(false);

    const retake = await app.inject({
      method: 'POST',
      url: '/api/quiz-attempts',
      headers: authHeaders(auth.cookie),
      payload: { nodeId: 'n1', score: 100 },
    });
    expect(retake.statusCode).toBe(201);

    const stats = await app.inject({
      method: 'GET',
      url: '/api/me/stats',
      headers: { cookie: auth.cookie },
    });
    expect(stats.statusCode).toBe(200);
    const body = stats.json();
    expect(body.attemptsCount).toBe(3);
    // Уникальный сданный узел один (n1), несмотря на две успешные сдачи; n2 — провал.
    expect(body.passedQuizCount).toBe(1);
    expect(body.averageScore).toBe(80);
  });

  it('попытка по несуществующему узлу → 404, активность в будущем → 400', async () => {
    const auth = await registerAndLogin(app, 'Attempt-404');

    const missing = await app.inject({
      method: 'POST',
      url: '/api/quiz-attempts',
      headers: authHeaders(auth.cookie),
      payload: { nodeId: 'no-such-node', score: 90 },
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('not_found');

    const future = await app.inject({
      method: 'POST',
      url: '/api/activity',
      headers: authHeaders(auth.cookie),
      payload: { day: dayAfterTomorrowUtc() },
    });
    expect(future.statusCode).toBe(400);

    // Завтра по UTC разрешено: клиент в поясе +N шлёт локальную дату.
    const tomorrow = await app.inject({
      method: 'POST',
      url: '/api/activity',
      headers: authHeaders(auth.cookie),
      payload: { day: tomorrowUtc() },
    });
    expect(tomorrow.statusCode).toBe(204);

    const today = await app.inject({
      method: 'POST',
      url: '/api/activity',
      headers: authHeaders(auth.cookie),
      payload: { day: utcToday() },
    });
    expect(today.statusCode).toBe(204);
  });
});

describe('лимиты и CSRF на уровне приложения', () => {
  it('11-й login в минуту → 429 с code rate_limited и Retry-After', async () => {
    const statuses: number[] = [];
    let last;
    for (let index = 0; index < 11; index += 1) {
      last = await login('rate-limit-user', 'wrong-password');
      statuses.push(last.statusCode);
    }
    expect(statuses.slice(0, 10).every((status) => status === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
    expect(last?.json().error.code).toBe('rate_limited');
    expect(last?.headers['retry-after']).toBeDefined();
  });

  it('PUT progress: без X-Requested-With → 403 csrf_required, с ним → 200', async () => {
    const auth = await registerAndLogin(app, 'CSRF-User');

    const without = await app.inject({
      method: 'PUT',
      url: '/api/progress',
      headers: { cookie: auth.cookie },
      payload: { completedNodes: ['node-csrf'] },
    });
    expect(without.statusCode).toBe(403);
    expect(without.json().error.code).toBe('csrf_required');

    const withHeader = await app.inject({
      method: 'PUT',
      url: '/api/progress',
      headers: authHeaders(auth.cookie),
      payload: { completedNodes: ['node-csrf'] },
    });
    expect(withHeader.statusCode).toBe(200);
    expect(withHeader.json().completedNodes).toContain('node-csrf');
  });
});

describe('gate /api/*', () => {
  it('публичный health, закрытые tree/me без сессии, токен и cookie пускают', async () => {
    const health = await app.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json().ok).toBe(true);

    // N3: HEAD health тоже публичен (тот же gate, без тела ответа).
    const headHealth = await app.inject({ method: 'HEAD', url: '/api/health' });
    expect(headHealth.statusCode).not.toBe(401);
    expect(headHealth.statusCode).toBe(200);

    const treeNoAuth = await app.inject({ method: 'GET', url: '/api/tree' });
    expect(treeNoAuth.statusCode).toBe(401);
    expect(treeNoAuth.json().error.code).toBe('unauthorized');

    const meNoAuth = await app.inject({ method: 'GET', url: '/api/auth/me' });
    expect(meNoAuth.statusCode).toBe(401);

    const treeByToken = await app.inject({
      method: 'GET',
      url: '/api/tree',
      headers: ADMIN_HEADERS,
    });
    expect(treeByToken.statusCode).toBe(200);

    const auth = await registerAndLogin(app, 'Gate-User');
    const treeByCookie = await app.inject({
      method: 'GET',
      url: '/api/tree',
      headers: { cookie: auth.cookie },
    });
    expect(treeByCookie.statusCode).toBe(200);
  });

  it('групповой роут с сессией: статистика недоступна по токену без сессии', async () => {
    const byToken = await app.inject({
      method: 'GET',
      url: '/api/me/stats',
      headers: ADMIN_HEADERS,
    });
    expect(byToken.statusCode).toBe(401);

    const auth = await registerAndLogin(app, 'Stats-Gate');
    const bySession = await app.inject({
      method: 'GET',
      url: '/api/me/stats',
      headers: { cookie: auth.cookie },
    });
    expect(bySession.statusCode).toBe(200);
  });
});
