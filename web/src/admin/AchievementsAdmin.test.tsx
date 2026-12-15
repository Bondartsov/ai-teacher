// @vitest-environment jsdom

/** Достижения: фоновый refetch сохраняет ввод, сохранение сбрасывает dirty. */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Achievement } from '@/lib/types';
import * as api from '@/lib/api';
import { ru } from '@/locales/ru';
import { useAppStore } from '@/store/useAppStore';
import { AchievementsAdmin } from './AchievementsAdmin';
import { isDirty, setDirty } from './dirtyGuard';
import { ADMIN_KEYS } from './hooks';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    adminAchievements: vi.fn(),
    adminCreateAchievement: vi.fn(),
    adminUpdateAchievement: vi.fn(),
    adminDeleteAchievement: vi.fn(),
  };
});

function makeAchievement(overrides: Partial<Achievement> = {}): Achievement {
  return {
    id: 'first-steps',
    title: 'Первый шаг',
    description: 'Описание',
    icon: '🏅',
    conditionJson: '{"kind":"nodes","count":1}',
    hidden: 0,
    ...overrides,
  };
}

function renderAdmin() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/admin/achievements']}>
        <Routes>
          <Route path="/admin" element={<p>главная админки</p>} />
          <Route path="/admin/achievements" element={<AchievementsAdmin />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { queryClient, ...view };
}

beforeEach(() => {
  window.sessionStorage.clear();
  useAppStore.setState({ adminToken: 'test-token', toasts: [] });
  setDirty(false);
  vi.mocked(api.adminAchievements).mockReset();
  vi.mocked(api.adminCreateAchievement).mockReset();
  vi.mocked(api.adminUpdateAchievement).mockReset();
  vi.mocked(api.adminDeleteAchievement).mockReset();
  vi.mocked(api.adminAchievements).mockResolvedValue([makeAchievement()]);
});

afterEach(() => {
  cleanup();
  setDirty(false);
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('AchievementsAdmin', () => {
  it('фоновый refetch не перезаписывает несохранённый ввод', async () => {
    const { queryClient } = renderAdmin();
    fireEvent.click(await screen.findByRole('button', { name: /Первый шаг/ }));
    const title = await screen.findByDisplayValue('Первый шаг');
    fireEvent.change(title, { target: { value: 'Локальная правка' } });

    vi.mocked(api.adminAchievements).mockResolvedValue([
      makeAchievement({ title: 'Пришло с сервера' }),
    ]);
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ADMIN_KEYS.achievements });
    });

    expect(screen.getByDisplayValue('Локальная правка')).toBeTruthy();
    expect(screen.queryByDisplayValue('Пришло с сервера')).toBeNull();
  });

  it('после успешного сохранения dirty сброшен и уход не спрашивает подтверждение', async () => {
    const saved = makeAchievement({ title: 'Сохранённое' });
    vi.mocked(api.adminUpdateAchievement).mockResolvedValue(saved);
    renderAdmin();
    fireEvent.click(await screen.findByRole('button', { name: /Первый шаг/ }));
    const title = await screen.findByDisplayValue('Первый шаг');
    fireEvent.change(title, { target: { value: 'Сохранённое' } });
    expect(isDirty()).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: ru.common.save }));
    await waitFor(() => expect(api.adminUpdateAchievement).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isDirty()).toBe(false));

    const confirmSpy = vi.spyOn(window, 'confirm');
    fireEvent.click(screen.getByRole('link', { name: ru.common.back }));
    expect(confirmSpy).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByText('главная админки')).toBeTruthy());
  });
});
