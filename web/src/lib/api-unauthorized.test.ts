// @vitest-environment jsdom

/**
 * N4 волны 5: 401 на аутентифицированном запросе сбрасывает auth-стор
 * в anonymous (и in-memory прогресс), а 401 на login — нет (exempt-путь).
 */

import { emptyProgress } from '@skill-tree/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminUsersList, adminVerify, getProgress, isApiError } from './api';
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
  window.sessionStorage.clear();
  queryClient.clear();
  vi.stubGlobal('fetch', vi.fn());
  useAuthStore.setState({ user: ADMIN_USER, status: 'authenticated' });
  useAppStore.setState({
    adminToken: '',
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
  it('401 на обычном запросе сбрасывает сессию, прогресс и React Query кэш', async () => {
    queryClient.setQueryData(['me', 'stats'], { xp: 1 });
    expect(queryClient.getQueryCache().getAll()).toHaveLength(1);
    vi.mocked(fetch).mockResolvedValue(unauthorizedResponse());

    await expect(getProgress()).rejects.toMatchObject({ status: 401 });

    expect(useAuthStore.getState().status).toBe('anonymous');
    expect(useAuthStore.getState().user).toBeNull();
    expect(useAppStore.getState().progress.completedNodes).toEqual([]);
    expect(useAppStore.getState().hydrated).toBe(false);
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  it('401 по X-Admin-Token (adminUsersList/adminVerify) не разлогинивает пользовательскую сессию', async () => {
    window.sessionStorage.setItem('st:admin-token', 'stale-admin-token');
    useAppStore.setState({ adminToken: 'stale-admin-token' });
    queryClient.setQueryData(['admin', 'users'], { items: ['alice'] });
    vi.mocked(fetch).mockImplementation(async () => unauthorizedResponse());

    await expect(adminUsersList({ page: 1 })).rejects.toMatchObject({ status: 401 });
    expect(useAuthStore.getState().status).toBe('authenticated');
    expect(useAuthStore.getState().user).not.toBeNull();
    expect(useAppStore.getState().progress.completedNodes).toEqual(['n1']);

    await expect(adminVerify('wrong-token')).rejects.toMatchObject({ status: 401 });
    expect(useAuthStore.getState().status).toBe('authenticated');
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

  it('signIn очищает React Query кэш предыдущего аккаунта', async () => {
    useAuthStore.setState({ user: null, status: 'anonymous' });
    queryClient.setQueryData(['me', 'stats'], { xp: 999 });
    queryClient.setQueryData(['me', 'attempts'], { attempts: [{ score: 100 }] });
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/auth/login')) {
        return new Response(JSON.stringify({ user: ADMIN_USER }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(emptyProgress()), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    await useAuthStore.getState().signIn('root', 'secret');

    expect(useAuthStore.getState().status).toBe('authenticated');
    expect(queryClient.getQueryData(['me', 'stats'])).toBeUndefined();
    expect(queryClient.getQueryData(['me', 'attempts'])).toBeUndefined();
  });

  it('signOut очищает админ-токен вкладки и React Query кэш', async () => {
    window.sessionStorage.setItem('st:admin-token', 'tab-admin-token');
    useAppStore.setState({ adminToken: 'tab-admin-token' });
    queryClient.setQueryData(['me', 'stats'], { xp: 10 });
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 204 }));

    await useAuthStore.getState().signOut();

    expect(window.sessionStorage.getItem('st:admin-token')).toBeNull();
    expect(useAppStore.getState().adminToken).toBe('');
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });
});
