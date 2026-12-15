/**
 * Целостность админских мутаций узлов: удаление зависимого узла и откат
 * ревизии проходят те же проверки публикации/ссылок, что create/PATCH.
 * БД только :memory:.
 */

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type AppContext } from '../src/app';
import type { Config } from '../src/config';
import { openStore, toNodeDetail, type NodeInput, type Store } from '../src/db';
import { setLogLevel } from '../src/logger';

const ADMIN_HEADERS = { 'x-admin-token': 'integrity-test-token' };

function makeConfig(): Config {
  return {
    repoRoot: process.cwd(),
    nodeEnv: 'test',
    port: 0,
    host: '127.0.0.1',
    adminToken: 'integrity-test-token',
    dbFile: ':memory:',
    webDist: join(tmpdir(), `ai-teacher-integrity-no-dist-${process.pid}`),
    logLevel: 'silent',
    quizPassThreshold: 80,
    warnings: [],
  };
}

function makeNode(id: string, overrides: Partial<NodeInput> = {}): NodeInput {
  return {
    id,
    branchId: 'br',
    title: id,
    summary: null,
    contentMd: '# Теория',
    practiceMd: '',
    resourcesMd: '',
    tier: 1,
    xp: 10,
    requires: [],
    requiredLevel: 1,
    positionX: 0,
    positionY: 0,
    status: 'draft',
    sortOrder: 0,
    achievementId: null,
    quiz: [],
    ...overrides,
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
});

afterEach(async () => {
  await app.close();
  store.close();
});

describe('удаление и restore узлов', () => {
  it('не удаляет узел, который требуется другим, и чистит историю/алиасы после удаления', async () => {
    store.upsertNode(makeNode('base'));
    store.upsertNode(makeNode('child', { requires: ['base'] }));
    store.insertNodeAlias('old-base', 'base');

    const blocked = await app.inject({
      method: 'DELETE',
      url: '/api/admin/nodes/base',
      headers: ADMIN_HEADERS,
    });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.code).toBe('node_in_use');
    expect(blocked.json().error.details.nodeIds).toEqual(['child']);
    expect(store.getNode('base')).toBeDefined();

    store.upsertNode(makeNode('child', { requires: [] }));
    const removed = await app.inject({
      method: 'DELETE',
      url: '/api/admin/nodes/base',
      headers: ADMIN_HEADERS,
    });
    expect(removed.statusCode).toBe(200);
    expect(store.getNode('base')).toBeUndefined();
    expect(store.getNodeAlias('old-base')).toBeUndefined();
    expect(store.listRevisions('base')).toEqual([]);
  });

  it('restore отклоняет снимок с опубликованным узлом без теории/квиза', async () => {
    store.upsertNode(makeNode('n1'));
    const snapshot = { ...toNodeDetail(store.getNode('n1')!), status: 'published', contentMd: '', quiz: [] };
    store.db
      .prepare(
        `INSERT INTO node_revisions (node_id, version, snapshot_json, changed_by, changed_at, reason)
         VALUES (?, ?, ?, 'admin', ?, 'create')`,
      )
      .run('n1', 10, JSON.stringify(snapshot), '2026-12-01T00:00:00.000Z');

    const response = await app.inject({
      method: 'POST',
      url: '/api/admin/nodes/n1/revisions/10/restore',
      headers: ADMIN_HEADERS,
      payload: { version: 1 },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('publish_incomplete');
  });

  it('restore отклоняет снимок со ссылкой requires на несуществующий узел', async () => {
    store.upsertNode(makeNode('n1'));
    const snapshot = { ...toNodeDetail(store.getNode('n1')!), requires: ['missing-node'] };
    store.db
      .prepare(
        `INSERT INTO node_revisions (node_id, version, snapshot_json, changed_by, changed_at, reason)
         VALUES (?, ?, ?, 'admin', ?, 'create')`,
      )
      .run('n1', 11, JSON.stringify(snapshot), '2026-12-01T00:00:00.000Z');

    const response = await app.inject({
      method: 'POST',
      url: '/api/admin/nodes/n1/revisions/11/restore',
      headers: ADMIN_HEADERS,
      payload: { version: 1 },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('broken_requires');
  });
});
