/**
 * Политика попыток/активности и legacy-сброса прогресса:
 * скрытые узлы не принимают попытки, активность ограничена 180 днями,
 * сброс в админке чистит все три сущности и ставит resetAt.
 */

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, type AppContext } from '../src/app';
import type { Config } from '../src/config';
import { utcToday } from '../src/days';
import { openStore, type NodeInput, type Store } from '../src/db';
import { setLogLevel } from '../src/logger';
import { authHeaders, registerAndLogin } from './helpers/auth';

const ADMIN_HEADERS = { 'x-admin-token': 'policy-test-token' };

function makeConfig(): Config {
  return {
    repoRoot: process.cwd(),
    nodeEnv: 'test',
    port: 0,
    host: '127.0.0.1',
    adminToken: 'policy-test-token',
    dbFile: ':memory:',
    webDist: join(tmpdir(), `ai-teacher-policy-no-dist-${process.pid}`),
    logLevel: 'silent',
    quizPassThreshold: 80,
    warnings: [],
  };
}

function makeNode(id: string, status: NodeInput['status']): NodeInput {
  return {
    id,
    branchId: 'br',
    title: id,
    summary: null,
    contentMd: 'Теория',
    practiceMd: '',
    resourcesMd: '',
    tier: 1,
    xp: 10,
    requires: [],
    requiredLevel: 1,
    positionX: 0,
    positionY: 0,
    status,
    sortOrder: 0,
    achievementId: null,
    quiz: [],
  };
}

let app: FastifyInstance;
let store: Store;

beforeEach(async () => {
  setLogLevel('silent');
  const config = makeConfig();
  store = openStore(config);
  app = await buildApp({ config, store } as AppContext);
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
  store.upsertNode(makeNode('pub', 'published'));
  store.upsertNode(makeNode('draft', 'draft'));
  store.upsertNode(makeNode('soon', 'soon'));
});

afterEach(async () => {
  await app.close();
  store.close();
});

function oldDay(daysAgo: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - daysAgo);
  return date.toISOString().slice(0, 10);
}

describe('попытки, активность и сброс прогресса', () => {
  it('принимает попытку только по published-узлу опубликованной ветви; активность не старше 180 дней', async () => {
    const auth = await registerAndLogin(app, 'Policy-User');

    for (const nodeId of ['draft', 'soon', 'missing']) {
      const attempt = await app.inject({
        method: 'POST',
        url: '/api/quiz-attempts',
        headers: authHeaders(auth.cookie),
        payload: { nodeId, score: 90 },
      });
      expect(attempt.statusCode).toBe(404);
    }
    const ok = await app.inject({
      method: 'POST',
      url: '/api/quiz-attempts',
      headers: authHeaders(auth.cookie),
      payload: { nodeId: 'pub', score: 50 },
    });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().passed).toBe(false);

    const tooOld = await app.inject({
      method: 'POST',
      url: '/api/activity',
      headers: authHeaders(auth.cookie),
      payload: { day: oldDay(181) },
    });
    expect(tooOld.statusCode).toBe(400);
    const recent = await app.inject({
      method: 'POST',
      url: '/api/activity',
      headers: authHeaders(auth.cookie),
      payload: { day: oldDay(179) },
    });
    expect(recent.statusCode).toBe(204);
  });

  it('legacy POST /api/admin/progress/reset чистит прогресс, попытки и активность и ставит resetAt', async () => {
    const auth = await registerAndLogin(app, 'Legacy-Reset-User');
    const userId = auth.user.id;
    await app.inject({
      method: 'PUT',
      url: '/api/progress',
      headers: authHeaders(auth.cookie),
      payload: { completedNodes: ['pub'], revision: 1 },
    });
    store.insertQuizAttempt({ userId, nodeId: 'pub', score: 100, passed: true });
    store.upsertActivityDay(userId, oldDay(1));

    const reset = await app.inject({
      method: 'POST',
      url: '/api/admin/progress/reset',
      headers: ADMIN_HEADERS,
      payload: {},
    });
    expect(reset.statusCode).toBe(200);
    expect(reset.json().removed).toBe(1);
    expect(store.countQuizAttempts(userId)).toBe(0);
    expect(store.listActivityDays(userId)).toEqual([]);
    const progress = store.getProgress(userId);
    expect(progress?.completedNodes).toEqual([]);
    expect(typeof progress?.resetAt).toBe('string');

    // Устаревший PUT без resetAt игнорируется ранним возвратом и не пишет активность.
    const stale = await app.inject({
      method: 'PUT',
      url: '/api/progress',
      headers: authHeaders(auth.cookie),
      payload: { completedNodes: ['pub'], revision: 5 },
    });
    expect(stale.statusCode).toBe(200);
    expect(stale.json().completedNodes).toEqual([]);
    expect(store.listActivityDays(userId)).toEqual([]);
  });

  it('PUT /api/progress начисляет активность за новые узлы идемпотентно', async () => {
    store.upsertNode({ ...makeNode('pub2', 'published'), xp: 25, sortOrder: 1 });
    const auth = await registerAndLogin(app, 'Activity-Put');
    const put = (completedNodes: string[]) =>
      app.inject({
        method: 'PUT',
        url: '/api/progress',
        headers: authHeaders(auth.cookie),
        payload: { completedNodes, revision: 1 },
      });

    expect((await put(['pub'])).statusCode).toBe(200);
    // Повторный тот же снимок не задваивает счётчики.
    expect((await put(['pub'])).statusCode).toBe(200);
    expect((await put(['pub', 'pub2'])).statusCode).toBe(200);

    const stats = await app.inject({
      method: 'GET',
      url: '/api/me/stats',
      headers: { cookie: auth.cookie },
    });
    expect(stats.statusCode).toBe(200);
    const body = stats.json();
    expect(body.activity).toEqual([{ day: utcToday(), xpGained: 35, nodesCompleted: 2 }]);
    expect(body.xp).toBe(35);
  });

  it('падение addActivityDay откатывает saveProgress: PUT атомарен', async () => {
    const auth = await registerAndLogin(app, 'Atomic-Put');
    const userId = auth.user.id;
    const body = { completedNodes: ['pub'], revision: 1 };
    const spy = vi.spyOn(store, 'addActivityDay').mockImplementationOnce(() => {
      throw new Error('activity write failed');
    });
    try {
      const failed = await app.inject({
        method: 'PUT',
        url: '/api/progress',
        headers: authHeaders(auth.cookie),
        payload: body,
      });
      expect(failed.statusCode).toBe(500);
    } finally {
      spy.mockRestore();
    }
    // Транзакция откатила и прогресс, и активность.
    expect(store.getProgress(userId)?.completedNodes ?? []).toEqual([]);
    expect(store.listActivityDays(userId)).toEqual([]);

    // Повторный PUT после сбоя проходит и начисляет ровно один раз.
    const retry = await app.inject({
      method: 'PUT',
      url: '/api/progress',
      headers: authHeaders(auth.cookie),
      payload: body,
    });
    expect(retry.statusCode).toBe(200);
    expect(retry.json().completedNodes).toEqual(['pub']);
    expect(store.listActivityDays(userId)).toEqual([
      { userId, day: utcToday(), xpGained: 10, nodesCompleted: 1 },
    ]);
  });

  it('PUT /api/progress: узел не из публичного списка даёт 0 XP, но учитывается в nodesCompleted', async () => {
    const auth = await registerAndLogin(app, 'Activity-Unknown');
    const put = await app.inject({
      method: 'PUT',
      url: '/api/progress',
      headers: authHeaders(auth.cookie),
      payload: { completedNodes: ['draft'], revision: 1 },
    });
    expect(put.statusCode).toBe(200);

    const stats = await app.inject({
      method: 'GET',
      url: '/api/me/stats',
      headers: { cookie: auth.cookie },
    });
    expect(stats.statusCode).toBe(200);
    expect(stats.json().activity).toEqual([
      { day: utcToday(), xpGained: 0, nodesCompleted: 1 },
    ]);
  });
});
