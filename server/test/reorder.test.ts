/**
 * Перестановка узлов и алиасы ID: свежие ID не пересекаются с текущими
 * и старыми, прогресс/ссылки переносятся однозначно, версии и ревизии растут.
 * БД только :memory:, data/app.db не затрагивается.
 */

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { emptyProgress } from '@skill-tree/shared';
import type { Config } from '../src/config';
import { openStore, parseQuiz, toNodeDetail, type NodeInput, type Store } from '../src/db';
import { setLogLevel } from '../src/logger';
import { resolveNodeId, reorderNodes } from '../src/reorder';
import { remapPatchAliases } from '../src/routes/progress';

function makeConfig(): Config {
  return {
    repoRoot: process.cwd(),
    nodeEnv: 'test',
    port: 0,
    host: '127.0.0.1',
    adminToken: '',
    dbFile: ':memory:',
    webDist: join(tmpdir(), `ai-teacher-reorder-no-dist-${process.pid}`),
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
    quiz: [
      {
        id: `${id}-q1`,
        type: 'single',
        q: 'Вопрос?',
        options: ['да', 'нет'],
        answer: 0,
      },
    ],
    ...overrides,
  };
}

let store: Store;

beforeEach(() => {
  setLogLevel('silent');
  store = openStore(makeConfig());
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
  store.upsertNode(
    makeNode('br-01', {
      contentMd: 'Смотри также [второй](/?node=br-02) и /node/br-02',
      requires: [],
      positionX: 0,
      sortOrder: 0,
    }),
  );
  store.upsertNode(makeNode('br-02', { positionX: 1, sortOrder: 1 }));
});

afterEach(() => {
  store.close();
});

describe('reorder и алиасы', () => {
  it('выдаёт свежие ID, не переносит текущий прогресс на соседний узел', () => {
    const user = store.createUser({
      login: 'Reorder-User',
      loginNorm: 'reorder-user',
      passwordHash: 'x',
    });
    store.saveProgress(
      user.id,
      {
        ...emptyProgress(),
        completedNodes: ['br-01'],
        notes: { 'br-01': 'заметка первого' },
        revision: 3,
      },
      '2026-12-01T00:00:00.000Z',
    );

    const result = reorderNodes(store, {
      branchId: 'br',
      orderedIds: ['br-02', 'br-01'],
    });

    const newFirst = result.idMap['br-02'];
    const newSecond = result.idMap['br-01'];
    expect(newFirst).toBeTruthy();
    expect(newSecond).toBeTruthy();
    expect(newFirst).not.toBe('br-01');
    expect(newSecond).not.toBe('br-02');
    expect(newFirst).not.toBe(newSecond);
    expect(store.getNode(newFirst)?.title).toBe('Узел br-02');
    expect(store.getNode(newSecond)?.title).toBe('Узел br-01');

    // Старый ID однозначно ведёт к новому узлу; новый ID остаётся собой.
    expect(resolveNodeId(store, 'br-02')).toBe(newFirst);
    expect(resolveNodeId(store, 'br-01')).toBe(newSecond);
    expect(resolveNodeId(store, newFirst)).toBe(newFirst);
    expect(resolveNodeId(store, newSecond)).toBe(newSecond);

    // Текущий прогресс с актуальным ID не должен переезжать на соседний узел.
    const currentPatch = remapPatchAliases(store, {
      completedNodes: [newSecond],
      notes: { [newSecond]: 'заметка первого' },
    });
    expect(currentPatch.completedNodes).toEqual([newSecond]);
    expect(Object.keys(currentPatch.notes ?? {})).toEqual([newSecond]);

    // Устаревший ID клиента переименовывается в новый.
    const stalePatch = remapPatchAliases(store, { completedNodes: ['br-01'] });
    expect(stalePatch.completedNodes).toEqual([newSecond]);

    // Сохранённый прогресс в БД переписан на новые ID.
    const saved = store.getProgress(user.id);
    expect(saved?.completedNodes).toEqual([newSecond]);
    expect(saved?.notes).toEqual({ [newSecond]: 'заметка первого' });

    // Ссылки в markdown и quiz-id переписаны на новые ID.
    expect(store.getNode(newSecond)?.contentMd).toContain(newFirst);
    expect(store.getNode(newSecond)?.contentMd).toContain(`/node/${newFirst}`);
    expect(parseQuiz(store.getNode(newSecond)?.quizJson ?? '[]')[0]?.id).toBe(
      `${newSecond}-q1`,
    );
  });

  it('увеличивает версию, пишет ревизию reorder и переносит историю на новый ID', () => {
    const before = store.getNode('br-01')!;
    expect(before.version).toBe(1);
    store.recordNodeRevision('br-01', 'create', '2026-12-01T00:00:00.000Z');

    const result = reorderNodes(store, {
      branchId: 'br',
      orderedIds: ['br-02', 'br-01'],
    });
    const newFirst = result.idMap['br-02']!;
    const newSecond = result.idMap['br-01']!;

    const second = store.getNode(newSecond)!;
    expect(second.version).toBe(2);
    expect(store.getNode(newFirst)!.version).toBe(2);

    const history = store.listRevisions(newSecond);
    expect(history.map((revision) => revision.version)).toEqual([2, 1]);
    expect(history[0]?.reason).toBe('reorder');
    expect(history[1]?.reason).toBe('create');
    expect(store.listRevisions('br-01')).toEqual([]);
  });

  it('двойной reorder не создаёт циклов и оставляет актуальные ID стабильными', () => {
    const first = reorderNodes(store, {
      branchId: 'br',
      orderedIds: ['br-02', 'br-01'],
    });
    const firstNewIds = [first.idMap['br-02']!, first.idMap['br-01']!] as const;

    const second = reorderNodes(store, {
      branchId: 'br',
      orderedIds: [firstNewIds[1], firstNewIds[0]],
    });
    const secondNewIds = [second.idMap[firstNewIds[1]]!, second.idMap[firstNewIds[0]]!] as const;

    for (const id of [...firstNewIds, ...secondNewIds]) {
      expect(resolveNodeId(store, id)).toBe(
        store.getNode(id) ? id : store.getNodeAlias(id) ?? id,
      );
    }
    // Старые ID из первого reorder разрешаются по цепочке до финальных.
    expect(resolveNodeId(store, 'br-01')).toBe(secondNewIds[0]);
    expect(resolveNodeId(store, 'br-02')).toBe(secondNewIds[1]);
    expect(store.getNode(secondNewIds[0])?.title).toBe('Узел br-01');
    expect(store.getNode(secondNewIds[1])?.title).toBe('Узел br-02');
  });

  it('перестановка без фактических изменений: idMap пуст, версии не растут', () => {
    const result = reorderNodes(store, {
      branchId: 'br',
      orderedIds: ['br-01', 'br-02'],
    });
    expect(result.changed).toBe(false);
    expect(result.idMap).toEqual({});
    expect(store.getNode('br-01')?.version).toBe(1);
    expect(store.getNode('br-02')?.version).toBe(1);
    expect(store.getNode('br-01')?.id).toBe('br-01');
  });

  it('renameIds=false меняет только порядок и не создаёт алиасов', () => {
    const result = reorderNodes(store, {
      branchId: 'br',
      orderedIds: ['br-02', 'br-01'],
      renameIds: false,
    });
    expect(result.idMap).toEqual({});
    expect(store.listNodeAliasOldIds()).toEqual([]);
    expect(store.listNodes().map((node) => [node.id, node.sortOrder])).toEqual([
      ['br-02', 0],
      ['br-01', 1],
    ]);
    expect(store.getNode('br-01')?.version).toBe(2);
    expect(store.getNode('br-01')?.contentMd).toContain('br-02');
    expect(toNodeDetail(store.getNode('br-01')!).title).toBe('Узел br-01');
  });
});
