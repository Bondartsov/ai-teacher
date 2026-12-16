/**
 * Хранилище пользователей, сессий, попыток и активности (schema v5, ADR-001).
 *
 * Тесты идут на ':memory:' и не трогают data/app.db. Проверяем UNIQUE логина
 * (кириллица), soft delete/restore, отзыв сессий, purge истёкших, порядок
 * попыток, идемпотентность активности и неизменность counts()/прогресса 'local'.
 */

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { emptyProgress } from '@skill-tree/shared';
import type { Config } from '../src/config';
import { openStore, type CreateUserInput, type Store, type UserRecord } from '../src/db';
import { setLogLevel } from '../src/logger';

const NOW = '2026-12-14T10:00:00.000Z';
const FUTURE = '2027-01-01T00:00:00.000Z';

function makeConfig(): Config {
  return {
    repoRoot: process.cwd(),
    nodeEnv: 'test',
    port: 0,
    host: '127.0.0.1',
    adminToken: '',
    dbFile: ':memory:',
    webDist: join(tmpdir(), `ai-teacher-users-store-${process.pid}`),
    logLevel: 'silent',
    quizPassThreshold: 80,
    warnings: [],
  };
}

let store: Store;

beforeEach(() => {
  setLogLevel('silent');
  store = openStore(makeConfig());
});

afterEach(() => {
  store.close();
});

function createUser(overrides: Partial<CreateUserInput> = {}): UserRecord {
  return store.createUser({
    login: 'Алексей',
    loginNorm: 'алексей',
    passwordHash: 'hash:secret-not-for-logs',
    ...overrides,
  });
}

describe('users: create и поиск', () => {
  it('создаёт пользователя и находит по нормализованному логину', () => {
    const user = createUser();
    expect(user).toMatchObject({
      login: 'Алексей',
      loginNorm: 'алексей',
      role: 'user',
      lastLoginAt: null,
      blockedAt: null,
      deletedAt: null,
      adminAlias: null,
      adminNote: null,
      claimedAt: null,
    });
    expect(store.findUserByLoginNorm('алексей')?.id).toBe(user.id);
    // Нормализацию делает вызывающий слой: хранилище сравнивает login_norm как есть.
    expect(store.findUserByLoginNorm('АЛЕКСЕЙ')).toBeUndefined();
    expect(store.findUserById(user.id)?.passwordHash).toBe('hash:secret-not-for-logs');
  });

  it('дубликат login_norm (кириллица в верхнем регистре) отвергает UNIQUE', () => {
    createUser({ login: 'Алексей', loginNorm: 'алексей' });
    expect(() => createUser({ login: 'АЛЕКСЕЙ', loginNorm: 'алексей' })).toThrow(/UNIQUE/i);
    expect(store.listUsers({ includeDeleted: true })).toHaveLength(1);
  });

  it('listUsers: сортировки, фильтр по query и пагинация', () => {
    const anna = createUser({
      login: 'Анна',
      loginNorm: 'анна',
      now: '2026-01-01T00:00:00.000Z',
    });
    const boris = createUser({
      login: 'Борис',
      loginNorm: 'борис',
      now: '2026-01-02T00:00:00.000Z',
    });
    const viktor = createUser({
      login: 'Виктор',
      loginNorm: 'виктор',
      now: '2026-01-03T00:00:00.000Z',
    });

    expect(store.listUsers().map((user) => user.login)).toEqual(['Анна', 'Борис', 'Виктор']);
    expect(store.listUsers({ sort: 'createdAt' }).map((user) => user.login)).toEqual([
      'Виктор',
      'Борис',
      'Анна',
    ]);
    expect(store.listUsers({ limit: 2, page: 2 }).map((user) => user.login)).toEqual(['Виктор']);
    expect(store.listUsers({ query: ' АН ' }).map((user) => user.id)).toEqual([anna.id]);

    store.touchLastLogin(anna.id, '2026-02-01T00:00:00.000Z');
    store.touchLastLogin(viktor.id, '2026-02-03T00:00:00.000Z');
    // Сортировка по lastLoginAt: сначала свежие, null — в конце.
    expect(store.listUsers({ sort: 'lastLoginAt' }).map((user) => user.login)).toEqual([
      'Виктор',
      'Анна',
      'Борис',
    ]);
    expect(boris.lastLoginAt).toBeNull();
  });

  it('listUsers/countUsers ищут по кириллическому admin_alias без учёта регистра', () => {
    const user = createUser({ login: 'Search-Alias', loginNorm: 'search-alias' });
    store.patchAdminFields(user.id, { adminAlias: 'Иван Петров' });

    expect(store.listUsers({ query: 'иван' }).map((item) => item.id)).toEqual([user.id]);
    expect(store.listUsers({ query: 'ИВАН' }).map((item) => item.id)).toEqual([user.id]);
    expect(store.listUsers({ query: 'петров' }).map((item) => item.id)).toEqual([user.id]);
    expect(store.countUsers({ query: 'иван' })).toBe(1);
    expect(store.countUsers({ query: 'нет такого' })).toBe(0);
  });

  it('админские поля, блокировка, роль, claimed и lastLogin обновляются', () => {
    const user = createUser();

    expect(store.patchAdminFields(user.id, { adminAlias: 'Наставник' })).toBe(1);
    expect(store.findUserById(user.id)).toMatchObject({
      adminAlias: 'Наставник',
      adminNote: null,
    });
    expect(store.patchAdminFields(user.id, { adminNote: 'проверен' })).toBe(1);
    expect(store.findUserById(user.id)).toMatchObject({
      adminAlias: 'Наставник',
      adminNote: 'проверен',
    });
    expect(store.patchAdminFields(user.id, { adminAlias: null })).toBe(1);
    expect(store.findUserById(user.id)?.adminAlias).toBeNull();
    expect(store.patchAdminFields(user.id, {})).toBe(0);
    expect(store.patchAdminFields('missing', { adminNote: 'x' })).toBe(0);

    expect(store.setBlocked(user.id, NOW)).toBe(1);
    expect(store.findUserById(user.id)?.blockedAt).toBe(NOW);
    expect(store.setBlocked(user.id, null)).toBe(1);
    expect(store.findUserById(user.id)?.blockedAt).toBeNull();

    expect(store.markClaimed(user.id, NOW)).toBe(1);
    expect(store.touchLastLogin(user.id, NOW)).toBe(1);
    expect(store.setUserRole(user.id, 'admin')).toBe(1);
    expect(store.findUserById(user.id)).toMatchObject({
      claimedAt: NOW,
      lastLoginAt: NOW,
      role: 'admin',
    });
  });
});

describe('users: soft delete', () => {
  it('скрывает пользователя из списка, restore возвращает', () => {
    const target = createUser({ login: 'Первый', loginNorm: 'первый' });
    const other = createUser({ login: 'Второй', loginNorm: 'второй' });

    expect(store.softDeleteUser(target.id, NOW)).toBe(1);
    expect(store.softDeleteUser(target.id, NOW)).toBe(0);
    expect(store.listUsers().map((user) => user.id)).toEqual([other.id]);
    expect(store.listUsers({ includeDeleted: true })).toHaveLength(2);
    expect(store.findUserById(target.id)?.deletedAt).toBe(NOW);

    expect(store.restoreUser(target.id)).toBe(1);
    expect(store.restoreUser(target.id)).toBe(0);
    expect(store.findUserById(target.id)?.deletedAt).toBeNull();
    expect(store.listUsers()).toHaveLength(2);
  });
});

describe('sessions', () => {
  it('getSessionByHash отдаёт сессию и минимальные поля пользователя', () => {
    const user = createUser({ login: 'Сессия', loginNorm: 'сессия' });
    store.insertSession({
      tokenHash: 'hash-1',
      userId: user.id,
      expiresAt: FUTURE,
      remember: true,
      userAgent: 'vitest',
      ip: '127.0.0.1',
    });

    const found = store.getSessionByHash('hash-1');
    expect(found?.session).toMatchObject({
      userId: user.id,
      tokenHash: 'hash-1',
      remember: true,
      userAgent: 'vitest',
      ip: '127.0.0.1',
      revokedAt: null,
    });
    expect(found?.user).toMatchObject({
      id: user.id,
      login: 'Сессия',
      role: 'user',
      blockedAt: null,
      deletedAt: null,
    });
    expect(store.getSessionByHash('missing')).toBeUndefined();
  });

  it('touchSessionLastSeen обновляет lastSeenAt и не задевает чужие хэши', () => {
    const user = createUser({ login: 'Скользящая', loginNorm: 'скользящая' });
    store.insertSession({
      tokenHash: 'seen-hash',
      userId: user.id,
      expiresAt: FUTURE,
      remember: false,
    });

    expect(store.touchSessionLastSeen('seen-hash', NOW)).toBe(1);
    expect(store.listSessions(user.id)[0]?.lastSeenAt).toBe(NOW);
    expect(store.touchSessionLastSeen('missing-hash', NOW)).toBe(0);
  });

  it('revokeAllSessions не трогает чужие сессии, revokeSession идемпотентен', () => {
    const first = createUser({ login: 'Первый', loginNorm: 'первый' });
    const second = createUser({ login: 'Второй', loginNorm: 'второй' });
    for (const [hash, userId] of [
      ['s1', first.id],
      ['s2', first.id],
      ['s3', second.id],
    ] as const) {
      store.insertSession({ tokenHash: hash, userId, expiresAt: FUTURE, remember: false });
    }

    expect(store.revokeSession('s1', NOW)).toBe(1);
    expect(store.revokeSession('s1', NOW)).toBe(0);
    expect(store.revokeAllSessions(first.id, NOW)).toBe(1);

    expect(store.listSessions(first.id).map((session) => session.revokedAt)).toEqual([NOW, NOW]);
    expect(store.listSessions(second.id).map((session) => session.revokedAt)).toEqual([null]);
    expect(store.revokeAllSessions(first.id, NOW)).toBe(0);
  });

  it('purgeExpiredSessions удаляет истёкшие и отозванные, оставляя активные', () => {
    const user = createUser({ login: 'Purge', loginNorm: 'purge' });
    store.insertSession({
      tokenHash: 'expired-1',
      userId: user.id,
      expiresAt: '2026-01-01T00:00:00.000Z',
      remember: false,
    });
    store.insertSession({
      tokenHash: 'expired-2',
      userId: user.id,
      expiresAt: '2026-06-01T00:00:00.000Z',
      remember: false,
    });
    store.insertSession({
      tokenHash: 'revoked',
      userId: user.id,
      expiresAt: FUTURE,
      remember: false,
    });
    store.revokeSession('revoked', NOW);
    store.insertSession({
      tokenHash: 'alive',
      userId: user.id,
      expiresAt: FUTURE,
      remember: true,
    });

    expect(store.purgeExpiredSessions(NOW)).toBe(3);
    expect(store.listSessions(user.id).map((session) => session.tokenHash)).toEqual(['alive']);
    expect(store.purgeExpiredSessions(NOW)).toBe(0);
  });

  it('агрегаты для списка пользователей считаются без N+1', () => {
    const first = createUser({ login: 'Agg-1', loginNorm: 'agg-1' });
    const second = createUser({ login: 'Agg-2', loginNorm: 'agg-2' });
    store.insertSession({ tokenHash: 'agg-s', userId: first.id, expiresAt: FUTURE, remember: false });
    store.insertQuizAttempt({ userId: first.id, nodeId: 'n1', score: 80, passed: true });
    store.insertQuizAttempt({ userId: second.id, nodeId: 'n1', score: 50, passed: false });
    store.upsertActivityDay(second.id, '2026-12-02');

    expect(store.activeSessionCounts(NOW)).toEqual({ [first.id]: 1 });
    expect(store.quizAttemptCountsByUser()).toEqual({ [first.id]: 1, [second.id]: 1 });
    expect(store.lastActivityDaysByUser()).toEqual({ [second.id]: '2026-12-02' });
  });
});

describe('quiz_attempts и activity_days', () => {
  it('listQuizAttempts отдаёт новые сверху и passed как boolean', () => {
    const user = createUser({ login: 'Квиз', loginNorm: 'квиз' });
    store.insertQuizAttempt({
      userId: user.id,
      nodeId: 'n1',
      score: 80,
      passed: true,
      now: '2026-12-01T10:00:00.000Z',
    });
    store.insertQuizAttempt({
      userId: user.id,
      nodeId: 'n2',
      score: 40,
      passed: false,
      now: '2026-12-02T10:00:00.000Z',
    });
    const latest = store.insertQuizAttempt({
      userId: user.id,
      nodeId: 'n1',
      score: 100,
      passed: true,
      now: '2026-12-03T10:00:00.000Z',
    });
    expect(latest).toMatchObject({ nodeId: 'n1', score: 100, passed: true });

    const attempts = store.listQuizAttempts(user.id, { limit: 2 });
    expect(attempts.map((attempt) => attempt.createdAt)).toEqual([
      '2026-12-03T10:00:00.000Z',
      '2026-12-02T10:00:00.000Z',
    ]);
    expect(attempts[1].passed).toBe(false);
    expect(store.listQuizAttempts(user.id)).toHaveLength(3);
    expect(store.listQuizAttempts('missing')).toEqual([]);
  });

  it('quizAttemptSummary: count/averageScore/passedQuizCount по уникальным сданным узлам', () => {
    const user = createUser({ login: 'Сводка', loginNorm: 'сводка' });
    // Пустая сводка: попыток нет.
    expect(store.quizAttemptSummary(user.id)).toEqual({
      count: 0,
      averageScore: null,
      passedQuizCount: 0,
    });

    // n1: 40/false, 80/true, 100/true; n2: 90/true.
    store.insertQuizAttempt({ userId: user.id, nodeId: 'n1', score: 40, passed: false });
    store.insertQuizAttempt({ userId: user.id, nodeId: 'n1', score: 80, passed: true });
    store.insertQuizAttempt({ userId: user.id, nodeId: 'n1', score: 100, passed: true });
    store.insertQuizAttempt({ userId: user.id, nodeId: 'n2', score: 90, passed: true });

    const summary = store.quizAttemptSummary(user.id);
    expect(summary.count).toBe(4);
    expect(summary.averageScore).toBe(77.5);
    // Уникальные узлы с passed=1: n1 (две сдачи — один узел) и n2.
    expect(summary.passedQuizCount).toBe(2);
  });

  it('quizAttemptSummary: только провалы → passedQuizCount=0, средний балл есть', () => {
    const user = createUser({ login: 'Провалы', loginNorm: 'провалы' });
    store.insertQuizAttempt({ userId: user.id, nodeId: 'n1', score: 30, passed: false });
    store.insertQuizAttempt({ userId: user.id, nodeId: 'n1', score: 60, passed: false });
    store.insertQuizAttempt({ userId: user.id, nodeId: 'n2', score: 50, passed: false });

    const summary = store.quizAttemptSummary(user.id);
    expect(summary.count).toBe(3);
    expect(summary.averageScore).toBeCloseTo(140 / 3, 10);
    expect(summary.passedQuizCount).toBe(0);
    // Чужие попытки не влияют на сводку.
    expect(store.quizAttemptSummary('missing')).toEqual({
      count: 0,
      averageScore: null,
      passedQuizCount: 0,
    });
  });

  it('upsertActivityDay идемпотентен по дню и сохраняет непереданные поля', () => {
    const user = createUser({ login: 'Актив', loginNorm: 'актив' });
    store.upsertActivityDay(user.id, '2026-12-02', { xpGained: 50 });
    store.upsertActivityDay(user.id, '2026-12-01', { nodesCompleted: 1 });
    store.upsertActivityDay(user.id, '2026-12-02', { xpGained: 50 });
    store.upsertActivityDay(user.id, '2026-12-02', { nodesCompleted: 2 });

    expect(store.listActivityDays(user.id)).toEqual([
      { userId: user.id, day: '2026-12-01', xpGained: 0, nodesCompleted: 1 },
      { userId: user.id, day: '2026-12-02', xpGained: 50, nodesCompleted: 2 },
    ]);
    expect(store.listActivityDays(user.id, { from: '2026-12-02' })).toHaveLength(1);
    expect(store.listActivityDays(user.id, { to: '2026-12-01' })).toHaveLength(1);
    expect(store.listActivityDays(user.id, { from: '2026-12-03' })).toEqual([]);
  });

  it('addActivityDay прибавляет значения к дню, не задевая другие дни', () => {
    const user = createUser({ login: 'Актив-плюс', loginNorm: 'актив-плюс' });
    store.addActivityDay(user.id, '2026-12-02', { xpGained: 50, nodesCompleted: 1 });
    store.addActivityDay(user.id, '2026-12-01', { nodesCompleted: 3 });
    store.addActivityDay(user.id, '2026-12-02', { xpGained: 50, nodesCompleted: 1 });
    // Отрицательные значения обнуляются, отсутствующие поля дают +0.
    store.addActivityDay(user.id, '2026-12-02', { xpGained: -10, nodesCompleted: -5 });
    store.addActivityDay(user.id, '2026-12-02', {});

    expect(store.listActivityDays(user.id)).toEqual([
      { userId: user.id, day: '2026-12-01', xpGained: 0, nodesCompleted: 3 },
      { userId: user.id, day: '2026-12-02', xpGained: 100, nodesCompleted: 2 },
    ]);
  });
});

describe('совместимость с существующими данными', () => {
  it('counts() и прогресс local не меняются от новых таблиц', () => {
    const payload = { ...emptyProgress(), completedNodes: ['n1'] };
    store.saveProgress('local', payload, NOW);
    const before = store.counts();
    expect(before).toEqual({ branches: 0, nodes: 0, achievements: 0, progress: 1 });

    const user = createUser();
    store.insertSession({
      tokenHash: 'session-hash',
      userId: user.id,
      expiresAt: FUTURE,
      remember: false,
    });
    store.insertQuizAttempt({ userId: user.id, nodeId: 'n1', score: 90, passed: true });
    store.upsertActivityDay(user.id, '2026-12-14', { xpGained: 10, nodesCompleted: 1 });

    expect(store.counts()).toEqual(before);
    expect(store.getProgress('local')).toEqual(payload);
  });
});
