/**
 * Админское управление пользователями (волна 3) на настоящем приложении.
 *
 * Покрываем оба канала adminGuard (токен и admin-сессия), отказ user-сессии,
 * поиск/сортировки/пагинацию списка, приватность admin-полей (alias/note
 * видны только админу), block/unblock/delete/restore/reset-progress,
 * revoke-sessions и self-guards. БД — только `:memory:`.
 */

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyProgress } from '@skill-tree/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type AppContext } from '../src/app';
import type { Config } from '../src/config';
import { utcToday } from '../src/days';
import { openStore, type NodeInput, type Store, type UserRecord } from '../src/db';
import { setLogLevel } from '../src/logger';
import { hashPassword } from '../src/password';
import {
  DEFAULT_TEST_CREDENTIAL,
  authHeaders,
  registerAndLogin,
  type TestAuth,
} from './helpers/auth';

const ADMIN_HEADERS = { 'x-admin-token': 'admin-users-test-token' };

function makeConfig(): Config {
  return {
    repoRoot: process.cwd(),
    nodeEnv: 'test',
    port: 0,
    host: '127.0.0.1',
    adminToken: 'admin-users-test-token',
    dbFile: ':memory:',
    webDist: join(tmpdir(), `ai-teacher-admin-users-no-dist-${process.pid}`),
    logLevel: 'silent',
    quizPassThreshold: 80,
    warnings: [],
    cookieSecure: false,
    sessionTtlHours: 12,
    rememberTtlDays: 30,
    csrfOrigins: ['localhost', '127.0.0.1'],
  };
}

function makeNode(id: string, xp: number): NodeInput {
  return {
    id,
    branchId: 'br',
    title: id,
    summary: null,
    contentMd: 'Теория',
    practiceMd: '',
    resourcesMd: '',
    tier: 1,
    xp,
    requires: [],
    requiredLevel: 1,
    positionX: 0,
    positionY: 0,
    status: 'published',
    sortOrder: 0,
    achievementId: null,
    quiz: [],
  };
}

let app: FastifyInstance;
let store: Store;
let credentialHash: string;

beforeEach(async () => {
  setLogLevel('silent');
  store = openStore(makeConfig());
  app = await buildApp({ config: makeConfig(), store } as AppContext);
  credentialHash = await hashPassword(DEFAULT_TEST_CREDENTIAL);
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
  store.upsertNode(makeNode('n1', 100));
  store.upsertNode(makeNode('n2', 50));
});

afterEach(async () => {
  await app.close();
  store.close();
});

/** Создаёт пользователя напрямую в Store и входит по HTTP — cookie сессии. */
async function makeSessionUser(login: string): Promise<TestAuth> {
  const record = store.createUser({
    login,
    loginNorm: login.normalize('NFC').trim().toLowerCase(),
    passwordHash: credentialHash,
  });
  const loginResponse = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { login, password: DEFAULT_TEST_CREDENTIAL },
  });
  if (loginResponse.statusCode !== 200) {
    throw new Error(`login failed for ${login}: ${loginResponse.statusCode} ${loginResponse.body}`);
  }
  const raw = loginResponse.headers['set-cookie'];
  const setCookie = Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
  return {
    cookie: setCookie.split(';')[0] ?? '',
    user: { id: record.id, login: record.login, role: record.role, createdAt: record.createdAt },
  };
}

async function makeAdminSession(login = 'Root-Admin'): Promise<TestAuth> {
  const auth = await makeSessionUser(login);
  store.setUserRole(auth.user.id, 'admin');
  return auth;
}

function loginHttp(login: string, password = DEFAULT_TEST_CREDENTIAL) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { login, password },
  });
}

function getUsers(headers: Record<string, string>, query = '') {
  return app.inject({ method: 'GET', url: `/api/admin/users${query}`, headers });
}

describe('доступ: токен, admin-сессия, отказ user-сессии', () => {
  it('токен → 200, admin-сессия → 200, user-сессия → 401 unauthorized', async () => {
    await makeSessionUser('Plain-User');
    const admin = await makeAdminSession();

    const byToken = await getUsers(ADMIN_HEADERS);
    expect(byToken.statusCode).toBe(200);
    expect(byToken.json()).toMatchObject({ total: 2, page: 1, limit: 50 });

    const bySession = await getUsers(authHeaders(admin.cookie));
    expect(bySession.statusCode).toBe(200);

    const plain = await makeSessionUser('Plain-Two');
    const byUser = await getUsers(authHeaders(plain.cookie));
    expect(byUser.statusCode).toBe(401);
    expect(byUser.json().error.code).toBe('unauthorized');
  });

  it('user-сессия на прочих admin-роутах тоже 401 (adminGuard единый)', async () => {
    const plain = await makeSessionUser('Plain-Branches');
    const response = await app.inject({
      method: 'GET',
      url: '/api/admin/branches',
      headers: authHeaders(plain.cookie),
    });
    expect(response.statusCode).toBe(401);
  });
});

describe('список: поиск, сортировки, пагинация', () => {
  it('поиск по login в другом регистре и по admin_alias; q как алиас query', async () => {
    const alpha = store.createUser({
      login: 'Alpha-User',
      loginNorm: 'alpha-user',
      passwordHash: credentialHash,
    });
    store.createUser({ login: 'beta-user', loginNorm: 'beta-user', passwordHash: credentialHash });

    const patch = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${alpha.id}`,
      headers: ADMIN_HEADERS,
      payload: { adminAlias: 'SuperHero' },
    });
    expect(patch.statusCode).toBe(200);

    const byLogin = await getUsers(ADMIN_HEADERS, '?query=ALPHA');
    expect(byLogin.json().items.map((item: { login: string }) => item.login)).toEqual([
      'Alpha-User',
    ]);

    const byAlias = await getUsers(ADMIN_HEADERS, '?q=superhero');
    expect(byAlias.json().items.map((item: { id: string }) => item.id)).toEqual([alpha.id]);
  });

  it('сортировки login и xp (xp считается серверно); пагинация total', async () => {
    const rich = store.createUser({
      login: 'rich-user',
      loginNorm: 'rich-user',
      passwordHash: credentialHash,
    });
    store.createUser({ login: 'poor-user', loginNorm: 'poor-user', passwordHash: credentialHash });
    store.saveProgress(rich.id, {
      ...emptyProgress(),
      completedNodes: ['n1', 'n2'],
      revision: 1,
    });

    const byXp = await getUsers(ADMIN_HEADERS, '?sort=xp&order=desc');
    expect(byXp.json().items[0].login).toBe('rich-user');
    expect(byXp.json().items[0]).toMatchObject({ xp: 150, completedCount: 2 });
    expect(byXp.json().items[0]).not.toHaveProperty('passwordHash');
    expect(byXp.json().items[0]).not.toHaveProperty('loginNorm');

    const byLogin = await getUsers(ADMIN_HEADERS, '?sort=login&order=asc&limit=2&page=1');
    expect(byLogin.json()).toMatchObject({ total: 2, page: 1, limit: 2 });
    expect(byLogin.json().items).toHaveLength(2);
    expect(byLogin.json().items.map((item: { login: string }) => item.login)).toEqual([
      'poor-user',
      'rich-user',
    ]);

    const secondPage = await getUsers(
      ADMIN_HEADERS,
      '?sort=login&order=asc&limit=2&page=2',
    );
    expect(secondPage.json().items).toHaveLength(0);
    expect(secondPage.json().total).toBe(2);
  });

  it('status-фильтры: blocked только заблокированные, deleted только удалённые', async () => {
    const blocked = store.createUser({
      login: 'blocked-one',
      loginNorm: 'blocked-one',
      passwordHash: credentialHash,
    });
    const gone = store.createUser({
      login: 'gone-one',
      loginNorm: 'gone-one',
      passwordHash: credentialHash,
    });
    store.setBlocked(blocked.id, new Date().toISOString());
    store.softDeleteUser(gone.id, new Date().toISOString());

    const active = await getUsers(ADMIN_HEADERS, '?status=active');
    expect(
      active.json().items.map((item: { login: string }) => item.login),
    ).not.toContain('blocked-one');

    const blockedList = await getUsers(ADMIN_HEADERS, '?status=blocked');
    expect(blockedList.json().items.map((item: { login: string }) => item.login)).toEqual([
      'blocked-one',
    ]);

    const deletedList = await getUsers(ADMIN_HEADERS, '?status=deleted');
    expect(deletedList.json().items.map((item: { login: string }) => item.login)).toEqual([
      'gone-one',
    ]);

    const all = await getUsers(ADMIN_HEADERS, '?status=all');
    expect(all.json().total).toBe(2);

    const byDefault = await getUsers(ADMIN_HEADERS);
    expect(byDefault.json().total).toBe(1);
  });
});

describe('карточка и приватность admin-полей', () => {
  it('PATCH alias/note видны в GET :id и отсутствуют у пользователя', async () => {
    const target = await makeSessionUser('Privacy-User');

    const patch = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${target.user.id}`,
      headers: ADMIN_HEADERS,
      payload: { adminAlias: 'alias-secret-value', adminNote: 'note-secret-value' },
    });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().user).toMatchObject({
      adminAlias: 'alias-secret-value',
      adminNote: 'note-secret-value',
    });

    const card = await app.inject({
      method: 'GET',
      url: `/api/admin/users/${target.user.id}`,
      headers: ADMIN_HEADERS,
    });
    expect(card.statusCode).toBe(200);
    expect(card.json().user.adminAlias).toBe('alias-secret-value');
    expect(card.json().user.adminNote).toBe('note-secret-value');
    expect(card.json().stats).toMatchObject({ attemptsCount: 0, passedQuizCount: 0 });
    expect(card.json().attempts).toEqual([]);
    expect(card.json().activity).toEqual([]);
    expect(card.json().progress).toMatchObject({ completedNodes: [] });

    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: target.cookie },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().user).not.toHaveProperty('adminAlias');
    expect(me.json().user).not.toHaveProperty('adminNote');

    const stats = await app.inject({
      method: 'GET',
      url: '/api/me/stats',
      headers: { cookie: target.cookie },
    });
    expect(stats.statusCode).toBe(200);
    expect(JSON.stringify(stats.json())).not.toContain('alias-secret-value');
    expect(JSON.stringify(stats.json())).not.toContain('note-secret-value');

    const progress = await app.inject({
      method: 'GET',
      url: '/api/progress',
      headers: { cookie: target.cookie },
    });
    expect(JSON.stringify(progress.json())).not.toContain('alias-secret-value');
    expect(JSON.stringify(progress.json())).not.toContain('note-secret-value');

    const tree = await app.inject({
      method: 'GET',
      url: '/api/tree',
      headers: { cookie: target.cookie },
    });
    expect(tree.statusCode).toBe(200);
    expect(tree.body).not.toContain('alias-secret-value');
    expect(tree.body).not.toContain('note-secret-value');
  });

  it('stats.passedQuizCount=1 после сданной попытки (провал и повтор не увеличивают)', async () => {
    const target = await makeSessionUser('Stats-Passed');
    store.insertQuizAttempt({
      userId: target.user.id,
      nodeId: 'n1',
      score: 90,
      passed: true,
    });
    store.insertQuizAttempt({
      userId: target.user.id,
      nodeId: 'n2',
      score: 40,
      passed: false,
    });
    // Повторная сдача того же узла n1 — уникальный сданный узел всё ещё один.
    store.insertQuizAttempt({
      userId: target.user.id,
      nodeId: 'n1',
      score: 100,
      passed: true,
    });

    const card = await app.inject({
      method: 'GET',
      url: `/api/admin/users/${target.user.id}`,
      headers: ADMIN_HEADERS,
    });
    expect(card.statusCode).toBe(200);
    expect(card.json().stats).toMatchObject({ attemptsCount: 3, passedQuizCount: 1 });
  });

  it('PATCH с неизвестным полем (role) → 400 и роль не меняется', async () => {
    const target = store.createUser({
      login: 'role-target',
      loginNorm: 'role-target',
      passwordHash: credentialHash,
    });
    const response = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${target.id}`,
      headers: ADMIN_HEADERS,
      payload: { role: 'admin' },
    });
    expect(response.statusCode).toBe(400);
    expect(store.findUserById(target.id)?.role).toBe('user');
  });

  it('GET несуществующего пользователя → 404', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/admin/users/no-such-id',
      headers: ADMIN_HEADERS,
    });
    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe('not_found');
  });

  it('пустой alias после trim очищается в null', async () => {
    const target = store.createUser({
      login: 'alias-clear',
      loginNorm: 'alias-clear',
      passwordHash: credentialHash,
    });
    await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${target.id}`,
      headers: ADMIN_HEADERS,
      payload: { adminAlias: '  SomeAlias  ' },
    });
    const cleared = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${target.id}`,
      headers: ADMIN_HEADERS,
      payload: { adminAlias: '   ', adminNote: '' },
    });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().user.adminAlias).toBeNull();
    expect(cleared.json().user.adminNote).toBeNull();
  });
});

describe('block / unblock', () => {
  it('block: логин → 403 user_blocked, старая сессия мертва; unblock возвращает вход', async () => {
    const target = await makeSessionUser('Block-Target');

    const blocked = await app.inject({
      method: 'POST',
      url: `/api/admin/users/${target.user.id}/block`,
      headers: ADMIN_HEADERS,
    });
    expect(blocked.statusCode).toBe(200);
    expect(blocked.json().user.blockedAt).toEqual(expect.any(String));

    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: target.cookie },
    });
    expect(me.statusCode).toBe(401);

    const loginBlocked = await loginHttp('Block-Target');
    expect(loginBlocked.statusCode).toBe(403);
    expect(loginBlocked.json().error.code).toBe('user_blocked');

    const unblocked = await app.inject({
      method: 'POST',
      url: `/api/admin/users/${target.user.id}/unblock`,
      headers: ADMIN_HEADERS,
    });
    expect(unblocked.statusCode).toBe(200);
    expect(unblocked.json().user.blockedAt).toBeNull();

    // Старая сессия остаётся отозванной, но новый вход работает.
    const loginAgain = await loginHttp('Block-Target');
    expect(loginAgain.statusCode).toBe(200);
  });
});

describe('delete / restore', () => {
  it('неверный confirmLogin → 400 и пользователь жив; верный → удалён, restore возвращает вход', async () => {
    const target = await makeSessionUser('Delete-Target');

    const wrong = await app.inject({
      method: 'DELETE',
      url: `/api/admin/users/${target.user.id}`,
      headers: ADMIN_HEADERS,
      payload: { confirmLogin: 'not-the-login' },
    });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.code).toBe('validation_error');
    expect(store.findUserById(target.user.id)?.deletedAt).toBeNull();
    expect((await loginHttp('Delete-Target')).statusCode).toBe(200);

    const missing = await app.inject({
      method: 'DELETE',
      url: `/api/admin/users/${target.user.id}`,
      headers: ADMIN_HEADERS,
      payload: {},
    });
    expect(missing.statusCode).toBe(400);
    expect(store.findUserById(target.user.id)?.deletedAt).toBeNull();

    const deleted = await app.inject({
      method: 'DELETE',
      url: `/api/admin/users/${target.user.id}`,
      headers: ADMIN_HEADERS,
      payload: { confirmLogin: 'DELETE-TARGET' },
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json().user.deletedAt).toEqual(expect.any(String));

    const loginDeleted = await loginHttp('Delete-Target');
    expect(loginDeleted.statusCode).toBe(401);
    expect(loginDeleted.json().error.code).toBe('invalid_credentials');

    // Карточка soft-deleted отдаётся админу (deletedAt виден) — иначе restore из UI невозможен.
    const card = await app.inject({
      method: 'GET',
      url: `/api/admin/users/${target.user.id}`,
      headers: ADMIN_HEADERS,
    });
    expect(card.statusCode).toBe(200);
    expect(card.json().user.deletedAt).toEqual(expect.any(String));

    const again = await app.inject({
      method: 'DELETE',
      url: `/api/admin/users/${target.user.id}`,
      headers: ADMIN_HEADERS,
      payload: { confirmLogin: 'Delete-Target' },
    });
    expect(again.statusCode).toBe(404);

    const restored = await app.inject({
      method: 'POST',
      url: `/api/admin/users/${target.user.id}/restore`,
      headers: ADMIN_HEADERS,
    });
    expect(restored.statusCode).toBe(200);
    expect(restored.json().user.deletedAt).toBeNull();
    expect((await loginHttp('Delete-Target')).statusCode).toBe(200);
  });
});

describe('reset-progress и revoke-sessions', () => {
  it('reset чистит только целевого и не сбрасывает claimed_at (повторный claim → 409)', async () => {
    const target = await makeSessionUser('Reset-Target');
    const bystander = await makeSessionUser('Reset-Bystander');

    // Целевой: claim (claimed_at ставится), прогресс, попытка и активность.
    const claim = await app.inject({
      method: 'POST',
      url: '/api/auth/claim',
      headers: authHeaders(target.cookie),
      payload: { progress: { completedNodes: ['n1'], revision: 1 }, visits: [utcToday()] },
    });
    expect(claim.statusCode).toBe(200);
    store.insertQuizAttempt({
      userId: target.user.id,
      nodeId: 'n1',
      score: 90,
      passed: true,
    });
    store.insertQuizAttempt({
      userId: bystander.user.id,
      nodeId: 'n1',
      score: 70,
      passed: false,
    });
    store.upsertActivityDay(bystander.user.id, utcToday());

    const reset = await app.inject({
      method: 'POST',
      url: `/api/admin/users/${target.user.id}/reset-progress`,
      headers: ADMIN_HEADERS,
    });
    expect(reset.statusCode).toBe(200);
    expect(reset.json()).toEqual({ ok: true });

    const resetProgress = store.getProgress(target.user.id);
    expect(resetProgress).toMatchObject({
      completedNodes: [],
      notes: {},
      practiceChecklists: {},
      quizPassed: {},
      revision: 0,
    });
    expect(typeof resetProgress?.resetAt).toBe('string');
    expect(store.countQuizAttempts(target.user.id)).toBe(0);
    expect(store.listActivityDays(target.user.id)).toEqual([]);
    expect(store.findUserById(target.user.id)?.claimedAt).toEqual(expect.any(String));

    // Старый открытый клиент со снимком до сброса не воскрешает данные.
    const stalePut = await app.inject({
      method: 'PUT',
      url: '/api/progress',
      headers: authHeaders(target.cookie),
      payload: {
        completedNodes: ['n1'],
        notes: { n1: 'старая заметка' },
        revision: 9,
        resetAt: null,
      },
    });
    expect(stalePut.statusCode).toBe(200);
    expect(stalePut.json()).toMatchObject({
      completedNodes: [],
      notes: {},
      resetAt: resetProgress?.resetAt,
    });
    expect(store.getProgress(target.user.id)?.completedNodes).toEqual([]);

    // Новый клиент с меткой resetAt сохраняет изменения как обычно.
    const freshPut = await app.inject({
      method: 'PUT',
      url: '/api/progress',
      headers: authHeaders(target.cookie),
      payload: {
        completedNodes: ['n2'],
        revision: 1,
        resetAt: resetProgress?.resetAt,
      },
    });
    expect(freshPut.statusCode).toBe(200);
    expect(freshPut.json().completedNodes).toEqual(['n2']);

    // Чужой не тронут.
    expect(store.countQuizAttempts(bystander.user.id)).toBe(1);
    expect(store.listActivityDays(bystander.user.id)).toHaveLength(1);

    // claimed_at сохранён: повторный claim после reset всё ещё 409.
    const reClaim = await app.inject({
      method: 'POST',
      url: '/api/auth/claim',
      headers: authHeaders(target.cookie),
      payload: { progress: {}, visits: [] },
    });
    expect(reClaim.statusCode).toBe(409);
    expect(reClaim.json().error.code).toBe('already_claimed');
  });

  it('revoke-sessions убивает сессии целевого и не трогает чужих', async () => {
    const target = await makeSessionUser('Revoke-Target');
    const bystander = await makeSessionUser('Revoke-Bystander');

    const revoked = await app.inject({
      method: 'POST',
      url: `/api/admin/users/${target.user.id}/revoke-sessions`,
      headers: ADMIN_HEADERS,
    });
    expect(revoked.statusCode).toBe(204);

    const targetMe = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: target.cookie },
    });
    expect(targetMe.statusCode).toBe(401);

    const bystanderMe = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: bystander.cookie },
    });
    expect(bystanderMe.statusCode).toBe(200);
  });
});

describe('self-guards по сессии', () => {
  it('admin не может заблокировать и удалить себя по сессии → 400', async () => {
    const admin = await makeAdminSession('Self-Admin');

    const block = await app.inject({
      method: 'POST',
      url: `/api/admin/users/${admin.user.id}/block`,
      headers: authHeaders(admin.cookie),
    });
    expect(block.statusCode).toBe(400);
    expect(block.json().error.code).toBe('validation_error');
    expect(store.findUserById(admin.user.id)?.blockedAt).toBeNull();

    const remove = await app.inject({
      method: 'DELETE',
      url: `/api/admin/users/${admin.user.id}`,
      headers: authHeaders(admin.cookie),
      payload: { confirmLogin: 'Self-Admin' },
    });
    expect(remove.statusCode).toBe(400);
    expect(remove.json().error.code).toBe('validation_error');
    expect(store.findUserById(admin.user.id)?.deletedAt).toBeNull();
  });

  it('регистрация через helper тоже доступна тестам на чистом приложении (дымок)', async () => {
    const auth = await registerAndLogin(app, 'Smoke-User');
    expect(auth.user.login).toBe('Smoke-User');
    const record: UserRecord | undefined = store.findUserById(auth.user.id);
    expect(record?.login).toBe('Smoke-User');
  });
});

describe('nit-фиксы волны 3 (N5) и trim заметки (N1)', () => {
  it('невалидная сортировка ?sort=bogus → 400', async () => {
    const response = await getUsers(ADMIN_HEADERS, '?sort=bogus');
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('validation_failed');
  });

  it('alias 65 символов и note 2001 символ → 400, значения не изменились', async () => {
    const target = store.createUser({
      login: 'limits-user',
      loginNorm: 'limits-user',
      passwordHash: credentialHash,
    });
    const longAlias = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${target.id}`,
      headers: ADMIN_HEADERS,
      payload: { adminAlias: 'a'.repeat(65) },
    });
    expect(longAlias.statusCode).toBe(400);

    const longNote = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${target.id}`,
      headers: ADMIN_HEADERS,
      payload: { adminNote: 'н'.repeat(2001) },
    });
    expect(longNote.statusCode).toBe(400);
    const record = store.findUserById(target.id);
    expect(record?.adminAlias).toBeNull();
    expect(record?.adminNote).toBeNull();
  });

  it('N1: adminNote тримится так же, как alias', async () => {
    const target = store.createUser({
      login: 'note-trim',
      loginNorm: 'note-trim',
      passwordHash: credentialHash,
    });
    const response = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${target.id}`,
      headers: ADMIN_HEADERS,
      payload: { adminAlias: '  Alias  ', adminNote: '  заметка с краями  ' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().user.adminAlias).toBe('Alias');
    expect(response.json().user.adminNote).toBe('заметка с краями');
  });

  it('N2: activeSessionsCount после одного логина = 1 (только активные)', async () => {
    const target = await makeSessionUser('Sessions-Count');

    const list = await getUsers(ADMIN_HEADERS, '?query=sessions-count');
    expect(list.json().items[0].activeSessionsCount).toBe(1);

    // Вторая сессия того же пользователя — счётчик растёт, после revoke падает.
    await loginHttp('Sessions-Count');
    const afterSecond = await getUsers(ADMIN_HEADERS, '?query=sessions-count');
    expect(afterSecond.json().items[0].activeSessionsCount).toBe(2);

    const card = await app.inject({
      method: 'GET',
      url: `/api/admin/users/${target.user.id}`,
      headers: ADMIN_HEADERS,
    });
    expect(card.json().user.activeSessionsCount).toBe(2);
    expect(card.json().user).not.toHaveProperty('sessionsCount');
  });

  it('GET /api/tree/full с admin-сессией → 200 (дерево/видимость черновиков по сессии)', async () => {
    const admin = await makeAdminSession('Tree-Admin');
    const response = await app.inject({
      method: 'GET',
      url: '/api/tree/full',
      headers: { cookie: admin.cookie },
    });
    expect(response.statusCode).toBe(200);
  });
});
