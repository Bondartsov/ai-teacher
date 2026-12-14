/**
 * Контракт объяснений квиза (T7.1): мягкий парсер старых quiz_json,
 * серверная zod-валидация и предупреждение валидатора о длинном тексте.
 */

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type AppContext } from '../src/app';
import type { Config } from '../src/config';
import { openStore, parseQuiz, toNodeDetail, type NodeInput, type Store } from '../src/db';
import { setLogLevel } from '../src/logger';
import { registerAndLogin } from './helpers/auth';
import { QUIZ_EXPLANATION_MAX } from '@skill-tree/shared';

const ADMIN_HEADERS = { 'x-admin-token': 'explanation-test-token' };

function makeConfig(): Config {
  return {
    repoRoot: process.cwd(),
    nodeEnv: 'test',
    port: 0,
    host: '127.0.0.1',
    adminToken: 'explanation-test-token',
    dbFile: ':memory:',
    webDist: join(tmpdir(), `ai-teacher-explanation-no-dist-${process.pid}`),
    logLevel: 'silent',
    quizPassThreshold: 80,
    warnings: [],
  };
}

function makeNode(explanation?: string): NodeInput {
  return {
    id: 'n1',
    branchId: 'br',
    title: 'Узел',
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
    status: 'published',
    sortOrder: 0,
    achievementId: null,
    quiz: [
      {
        id: 'q1',
        type: 'single',
        q: 'Вопрос?',
        options: ['да', 'нет'],
        answer: 0,
        ...(explanation === undefined ? {} : { explanation }),
      },
    ],
  };
}

let app: FastifyInstance;
let store: Store;
let cookie: string;

beforeEach(async () => {
  setLogLevel('silent');
  const config = makeConfig();
  store = openStore(config);
  app = await buildApp({ config, store } as AppContext);
  // Страница узла закрыта gate'ом (волна 2): нужна сессия.
  cookie = (await registerAndLogin(app, 'explain-user')).cookie;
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
});

afterEach(async () => {
  await app.close();
  store.close();
});

describe('мягкий парсер quiz_json', () => {
  it('подставляет пустое объяснение для старых записей и сохраняет новое', () => {
    const oldJson = JSON.stringify([{ id: 'q1', type: 'single', q: 'Старый?', options: ['a', 'b'], answer: 0 }]);
    const newJson = JSON.stringify([
      { id: 'q2', type: 'single', q: 'Новый?', options: ['a', 'b'], answer: 1, explanation: '**Потому что**' },
    ]);

    expect(parseQuiz(oldJson)[0]?.explanation).toBe('');
    expect(parseQuiz(newJson)[0]?.explanation).toBe('**Потому что**');
    expect(parseQuiz('{ не json')).toEqual([]);
  });

  it('читает старый quiz_json из БД, не переписывая его', () => {
    const oldJson = JSON.stringify([{ id: 'q1', type: 'single', q: 'Старый?', options: ['a', 'b'], answer: 0 }]);
    store.upsertNode(makeNode());
    store.db.prepare('UPDATE nodes SET quiz_json = ? WHERE id = ?').run(oldJson, 'n1');

    expect(toNodeDetail(store.getNode('n1')!).quiz[0]?.explanation).toBe('');
    // Q10: исходные данные в БД остались без ключа explanation.
    const raw = store.db.prepare('SELECT quiz_json AS quizJson FROM nodes WHERE id = ?').get<{ quizJson: string }>('n1');
    expect(raw?.quizJson).toBe(oldJson);
  });
});

describe('публичная выдача объяснения', () => {
  it('отдаёт explanation нового формата и пустую строку для старого quiz_json', async () => {
    store.upsertNode(makeNode('**Потому что**'));
    const fresh = await app.inject({
      method: 'GET',
      url: '/api/node/n1',
      headers: { cookie },
    });
    expect(fresh.statusCode).toBe(200);
    expect(fresh.json().quiz[0].explanation).toBe('**Потому что**');

    const oldJson = JSON.stringify([
      { id: 'q1', type: 'single', q: 'Старый?', options: ['a', 'b'], answer: 0 },
    ]);
    store.db.prepare('UPDATE nodes SET quiz_json = ? WHERE id = ?').run(oldJson, 'n1');
    const legacy = await app.inject({
      method: 'GET',
      url: '/api/node/n1',
      headers: { cookie },
    });
    expect(legacy.statusCode).toBe(200);
    expect(legacy.json().quiz[0].explanation).toBe('');
  });

  it('PATCH сохраняет объяснение и следующий GET его возвращает', async () => {
    store.upsertNode(makeNode());
    const patched = await app.inject({
      method: 'PATCH',
      url: '/api/admin/nodes/n1',
      headers: ADMIN_HEADERS,
      payload: {
        version: 1,
        quiz: [
          {
            id: 'q1',
            type: 'single',
            q: 'Вопрос?',
            options: ['да', 'нет'],
            answer: 0,
            explanation: '**Так и есть**',
          },
        ],
      },
    });
    expect(patched.statusCode).toBe(200);

    const detail = await app.inject({
      method: 'GET',
      url: '/api/node/n1',
      headers: { cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().quiz[0].explanation).toBe('**Так и есть**');
  });
});

describe('валидация объяснения', () => {
  it('zod принимает объяснение в лимите и отвергает длинное', async () => {
    const ok = await app.inject({
      method: 'POST',
      url: '/api/admin/nodes',
      headers: ADMIN_HEADERS,
      payload: makeNode('x'.repeat(QUIZ_EXPLANATION_MAX)),
    });
    expect(ok.statusCode).toBe(201);

    const tooLong = await app.inject({
      method: 'POST',
      url: '/api/admin/nodes',
      headers: ADMIN_HEADERS,
      payload: {
        ...makeNode(),
        id: 'n2',
        quiz: [
          {
            id: 'q2',
            type: 'single',
            q: 'Вопрос?',
            options: ['да', 'нет'],
            answer: 0,
            explanation: 'x'.repeat(QUIZ_EXPLANATION_MAX + 1),
          },
        ],
      },
    });
    expect(tooLong.statusCode).toBe(400);
    expect(tooLong.json().error.code).toBe('validation_failed');
  });

  it('валидатор графа предупреждает о длинном объяснении', async () => {
    store.upsertNode(makeNode('x'.repeat(QUIZ_EXPLANATION_MAX + 1)));
    const response = await app.inject({
      method: 'POST',
      url: '/api/admin/validate',
      headers: ADMIN_HEADERS,
      payload: {},
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'quiz_explanation_too_long', severity: 'warning' }),
      ]),
    );
  });
});
