/**
 * Поиск по всем текстам узла (T5.2): практика, ресурсы и весь quiz_json (Q6).
 * Публичный поиск не показывает черновики, админский — показывает все статусы.
 */

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type AppContext } from '../src/app';
import type { Config } from '../src/config';
import { openStore, type NodeInput, type Store } from '../src/db';
import { setLogLevel } from '../src/logger';
import { registerAndLogin } from './helpers/auth';

const ADMIN_HEADERS = { 'x-admin-token': 'search-test-token' };

function makeConfig(): Config {
  return {
    repoRoot: process.cwd(),
    nodeEnv: 'test',
    port: 0,
    host: '127.0.0.1',
    adminToken: 'search-test-token',
    dbFile: ':memory:',
    webDist: join(tmpdir(), `ai-teacher-search-no-dist-${process.pid}`),
    logLevel: 'silent',
    quizPassThreshold: 80,
    warnings: [],
  };
}

function makeNode(id: string, overrides: Partial<NodeInput> = {}): NodeInput {
  return {
    id,
    branchId: 'br',
    title: `Узел ${id}`,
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
    quiz: [],
    ...overrides,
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
  // Публичный поиск закрыт gate'ом (волна 2): нужна сессия.
  cookie = (await registerAndLogin(app, 'search-user')).cookie;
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

function ids(results: Array<{ id: string }>): string[] {
  return results.map((result) => result.id);
}

describe('поиск по всем текстам', () => {
  beforeEach(() => {
    store.upsertNode(makeNode('n-practice', { practiceMd: '- [ ] УникальныйМаркерПрактики' }));
    store.upsertNode(makeNode('n-resources', { resourcesMd: 'Ссылка: УникальныйМаркерРесурса' }));
    store.upsertNode(
      makeNode('n-quiz', {
        quiz: [
          {
            id: 'q1',
            type: 'single',
            q: 'Где спрятан УникальныйМаркерКвиза?',
            options: ['да', 'нет'],
            answer: 0,
          },
        ],
      }),
    );
    store.upsertNode(makeNode('n-other', { summary: 'Ничего особенного' }));
  });

  it('находит фразу в практике, ресурсе и вопросе квиза', async () => {
    for (const [query, expected] of [
      ['уникальныймаркерпрактики', 'n-practice'],
      ['уникальныймаркерресурса', 'n-resources'],
      ['уникальныймаркерквиза', 'n-quiz'],
    ] as const) {
      const response = await app.inject({
        method: 'GET',
        url: `/api/search?q=${query}`,
        headers: { cookie },
      });
      expect(response.statusCode).toBe(200);
      expect(ids(response.json().results)).toEqual([expected]);
    }

    const noMatch = await app.inject({
      method: 'GET',
      url: '/api/search?q=совершеннонеизвестно',
      headers: { cookie },
    });
    expect(ids(noMatch.json().results)).toEqual([]);
  });

  it('публичный поиск не отдаёт сниппеты контента soon-узла под опубликованной ветвью', async () => {
    store.upsertNode(
      makeNode('n-soon', {
        status: 'soon',
        contentMd: 'СекретныйТекстЗакрытогоУзла',
        summary: 'Узел скоро',
      }),
    );

    const response = await app.inject({
      method: 'GET',
      url: '/api/search?q=секретныйтекстзакрытогоузла',
      headers: { cookie },
    });
    expect(response.statusCode).toBe(200);
    expect(ids(response.json().results)).toEqual([]);
    expect(response.body).not.toContain('СекретныйТекстЗакрытогоУзла');
  });

  it('админский ?q=/api/admin/nodes ищет по квизу и видит черновики', async () => {
    store.upsertNode(makeNode('n-draft', { status: 'draft', quiz: [
      { id: 'q2', type: 'single', q: 'УникальныйМаркерЧерновика?', options: ['a', 'b'], answer: 0 },
    ] }));

    const admin = await app.inject({
      method: 'GET',
      url: '/api/admin/nodes?q=уникальныймаркерчерновика',
      headers: ADMIN_HEADERS,
    });
    expect(admin.statusCode).toBe(200);
    expect(admin.json().nodes.map((node: { id: string }) => node.id)).toEqual(['n-draft']);

    const publicSearch = await app.inject({
      method: 'GET',
      url: '/api/search?q=уникальныймаркерчерновика',
      headers: { cookie },
    });
    expect(ids(publicSearch.json().results)).toEqual([]);
  });
});
