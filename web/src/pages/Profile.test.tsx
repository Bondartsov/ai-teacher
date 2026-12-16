// @vitest-environment jsdom

/**
 * Профиль: «Квизов пройдено» = серверный passedQuizCount (уникальные узлы с
 * пройденной попыткой), «Лучших результатов» = число записей bestScores.
 * Без ответа /api/me/stats счётчики берутся из локального прогресса.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyProgress } from '@skill-tree/shared';
import type { UserStats } from '@skill-tree/shared';
import { ru } from '@/locales/ru';
import { useAppStore } from '@/store/useAppStore';
import { useAuthStore } from '@/store/useAuthStore';
import { Profile } from './Profile';

vi.mock('@/hooks/useTree', () => {
  const data = { branches: [], nodes: [], achievements: [], quizPassThreshold: 80 };
  return {
    useTree: () => ({ data, isLoading: false, isError: false, refetch: vi.fn() }),
  };
});

const USER = {
  id: 'u1',
  login: 'user1',
  role: 'user' as const,
  createdAt: '2026-12-01T09:00:00.000Z',
};

function serverStats(overrides: Partial<UserStats> = {}): UserStats {
  return {
    xp: 120,
    level: 2,
    xpToNextLevel: 163,
    completedCount: 2,
    nodesTotal: 4,
    attemptsCount: 3,
    passedQuizCount: 1,
    averageScore: 55,
    bestScores: { n1: 70, n2: 40 },
    activeDays: 1,
    lastActivityDay: '2026-12-15',
    activity: [{ day: '2026-12-15', xpGained: 10, nodesCompleted: 1 }],
    registeredAt: '2026-12-01T09:00:00.000Z',
    lastLoginAt: null,
    ...overrides,
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function mockApi(options: { stats?: () => Response | Promise<Response> } = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === '/api/me/stats') {
      return options.stats ? options.stats() : jsonResponse(serverStats());
    }
    if (url.startsWith('/api/quiz-attempts')) {
      return jsonResponse({ attempts: [] });
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function renderProfile() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <Profile />
    </QueryClientProvider>,
  );
  return { queryClient, ...view };
}

const initialAuthState = useAuthStore.getState();
const initialAppState = useAppStore.getState();

beforeEach(() => {
  window.localStorage.clear();
  useAuthStore.setState({ user: USER, status: 'authenticated' });
  useAppStore.setState({
    progress: { ...emptyProgress(), quizPassed: { local1: 90, local2: 75 } },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useAuthStore.setState(initialAuthState);
  useAppStore.setState(initialAppState);
  window.localStorage.clear();
});

describe('Profile: квизы и лучшие результаты', () => {
  it('«Квизов пройдено» = passedQuizCount, «Лучших результатов» = размер bestScores', async () => {
    const fetchMock = mockApi({
      stats: () =>
        jsonResponse(serverStats({ passedQuizCount: 1, bestScores: { n1: 70, n2: 40 } })),
    });
    renderProfile();

    expect(
      await screen.findByText(`${ru.profile.quizzes}: 1 · ${ru.profile.bestScores}: 2`),
    ).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/api/me/stats', expect.anything());
  });

  it('нулевая серверная статистика показывает 0 и 0', async () => {
    mockApi({
      stats: () => jsonResponse(serverStats({ passedQuizCount: 0, bestScores: {} })),
    });
    renderProfile();

    expect(
      await screen.findByText(`${ru.profile.quizzes}: 0 · ${ru.profile.bestScores}: 0`),
    ).toBeTruthy();
  });

  it('ошибка /api/me/stats → локальный fallback по progress.quizPassed', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockApi({
      stats: () => jsonResponse({ error: { code: 'internal_error', message: 'boom' } }, 500),
    });
    const { queryClient } = renderProfile();

    await waitFor(() => {
      expect(queryClient.getQueryState(['me', 'stats'])?.status).toBe('error');
    });
    expect(await screen.findByText(`${ru.profile.quizzes}: 2`)).toBeTruthy();
    expect(screen.queryByText(new RegExp(ru.profile.bestScores))).toBeNull();
    expect(warnSpy).toHaveBeenCalled();
  });
});
