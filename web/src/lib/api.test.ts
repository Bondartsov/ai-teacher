// @vitest-environment jsdom

/**
 * Клиентская часть Q7: getNode шлёт If-None-Match и при 304 возвращает
 * закэшированные данные, при 200 — обновляет кэш. Сеть подменена fetch-моком.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearNodeCache, getNode, getTree } from './api';
import type { NodeDetail } from './types';

const NODE: NodeDetail = {
  id: 'n1',
  branchId: 'br',
  title: 'Заголовок',
  summary: null,
  tier: 1,
  xp: 10,
  requires: [],
  requiredLevel: 1,
  positionX: 0,
  positionY: 0,
  status: 'published',
  sortOrder: 0,
  achievementId: null,
  contentMd: '# Теория',
  practiceMd: '',
  resourcesMd: '',
  quiz: [],
  version: 3,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
};

const ETAG = '"node-n1-3"';

function jsonResponse(body: unknown, etag: string) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', etag },
  });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  window.sessionStorage.clear();
  clearNodeCache();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearNodeCache();
});

describe('getNode с ETag', () => {
  it('при 304 возвращает кэш, при 200 обновляет его', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(NODE, ETAG));
    const first = await getNode('n1');
    expect(first).toMatchObject({ id: 'n1', title: 'Заголовок', version: 3 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0]?.[1] as RequestInit).headers).not.toHaveProperty('If-None-Match');

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 304, headers: { etag: ETAG } }));
    const fromCache = await getNode('n1');
    expect(fromCache).toEqual(first);
    expect((fetchMock.mock.calls[1]?.[1] as RequestInit).headers).toMatchObject({
      'If-None-Match': ETAG,
    });

    const changed = { ...NODE, title: 'Новый заголовок', version: 4 };
    fetchMock.mockResolvedValueOnce(jsonResponse(changed, '"node-n1-4"'));
    const refreshed = await getNode('n1');
    expect(refreshed.title).toBe('Новый заголовок');
    expect(refreshed.version).toBe(4);

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 304, headers: { etag: '"node-n1-4"' } }));
    expect((await getNode('n1')).title).toBe('Новый заголовок');
  });

  it('clearNodeCache заставляет следующий запрос идти без If-None-Match', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(NODE, ETAG));
    await getNode('n1');
    clearNodeCache('n1');

    fetchMock.mockResolvedValueOnce(jsonResponse(NODE, ETAG));
    await getNode('n1');
    expect((fetchMock.mock.calls[1]?.[1] as RequestInit).headers).not.toHaveProperty('If-None-Match');
  });
});

describe('порог квиза в /api/tree (Q3)', () => {
  it('берёт порог с сервера', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ branches: [], nodes: [], achievements: [], quizPassThreshold: 55 }, '"tree-1"'),
    );
    expect((await getTree()).quizPassThreshold).toBe(55);
  });

  it('старый сервер без поля — дефолт из shared', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ branches: [], nodes: [], achievements: [] }, '"tree-2"'),
    );
    expect((await getTree()).quizPassThreshold).toBe(80);
  });

  it('некорректное значение зажимается в 1..100', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ branches: [], nodes: [], achievements: [], quizPassThreshold: 0 }, '"tree-3"'),
    );
    expect((await getTree()).quizPassThreshold).toBe(1);

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ branches: [], nodes: [], achievements: [], quizPassThreshold: 150 }, '"tree-4"'),
    );
    expect((await getTree()).quizPassThreshold).toBe(100);
  });
});
