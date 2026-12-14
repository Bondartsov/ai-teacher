// @vitest-environment jsdom

/**
 * N4 волны 5: 401 на аутентифицированном запросе сбрасывает auth-стор
 * в anonymous (и in-memory прогресс), а 401 на login — нет (exempt-путь).
 */

import { emptyProgress } from '@skill-tree/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminUsersList, isApiError } from './api';
import { login } from './auth';
import { queryClient } from './queryClient';
import { useAppStore } from '@/store/useAppStore';
import { useAuthStore } from '@/store/useAuthStore';

function unauthorizedResponse(): Response {
  return new Response(
    JSON.stringify({ error: { code: 'unauthorized', message: 'Требуется вход' } }),
    { status: 401, headers: { 'content-type': 'application/json' } },
  );
}

const ADMIN_USER = {
  id: 'a1',
  login: 'root',
  role: 'admin' as const,
  createdAt: '2026-01-01T00:00:00.000Z',
};

beforeEach(() => {
  window.localStorage.clear();
  queryClient.clear();
  vi.stubGlobal('fetch', vi.fn());
  useAuthStore.setState({ user: ADMIN_USER, status: 'authenticated' });
  useAppStore.setState({
    progress: {
      ...(emptyProgress() as unknown as ReturnType<typeof useAppStore.getState>['progress']),
      completedNodes: ['n1'],
    },
    hydrated: true,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, status: 'anonymous' });
});

describe('401-сброс auth (N4)', () => {
  it('401 от adminUsersList сбрасывает сессию, прогресс и React Query кэш', async () => {
    queryClient.setQueryData(['admin', 'users'], { items: ['alice'] });
    expect(queryClient.getQueryCache().getAll()).toHaveLength(1);
    vi.mocked(fetch).mockResolvedValue(unauthorizedResponse());

    await expect(adminUsersList({ page: 1 })).rejects.toMatchObject({ status: 401 });

    expect(useAuthStore.getState().status).toBe('anonymous');
    expect(useAuthStore.getState().user).toBeNull();
    expect(useAppStore.getState().progress.completedNodes).toEqual([]);
    expect(useAppStore.getState().hydrated).toBe(false);
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  it('401 на login не сбрасывает уже установленную сессию (exempt)', async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(
        JSON.stringify({ error: { code: 'invalid_credentials', message: 'Неверный логин или пароль' } }),
        { status: 401, headers: { 'content-type': 'application/json' } },
      ),
    );

    const error = await login('root', 'wrong-password').catch((caught: unknown) => caught);
    expect(isApiError(error)).toBe(true);
    expect(useAuthStore.getState().status).toBe('authenticated');
    expect(useAuthStore.getState().user?.login).toBe('root');
  });
});
