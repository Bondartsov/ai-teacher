// @vitest-environment jsdom

/**
 * UsersAdmin (волна 5): список из мока, поиск с debounce, карточка с
 * alias/note, сохранение псевдонима, подтверждение удаления и блокировка.
 * Сеть полностью замокана на уровне @/lib/api.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { emptyProgress } from '@skill-tree/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminUserDetail, AdminUserListItem } from '@/lib/api';
import * as api from '@/lib/api';
import { ru } from '@/locales/ru';
import { useAppStore } from '@/store/useAppStore';
import { useAuthStore } from '@/store/useAuthStore';
import { UsersAdmin } from './UsersAdmin';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    adminUsersList: vi.fn(),
    adminUserDetail: vi.fn(),
    adminPatchUser: vi.fn(),
    adminBlockUser: vi.fn(),
    adminUnblockUser: vi.fn(),
    adminDeleteUser: vi.fn(),
    adminRestoreUser: vi.fn(),
    adminResetUserProgress: vi.fn(),
    adminRevokeUserSessions: vi.fn(),
  };
});

const ITEM: AdminUserListItem = {
  id: 'u1',
  login: 'alice',
  role: 'user',
  createdAt: '2026-01-01T10:00:00.000Z',
  adminAlias: 'Алиас Алисы',
  adminNote: 'заметка про Алису',
  blockedAt: null,
  deletedAt: null,
  lastLoginAt: '2026-12-01T10:00:00.000Z',
  activeSessionsCount: 1,
  claimedAt: null,
  xp: 150,
  level: 2,
  completedCount: 3,
  attemptsCount: 2,
  lastActivityDay: '2026-12-02',
};

const DETAIL: AdminUserDetail = {
  user: {
    id: 'u1',
    login: 'alice',
    role: 'user',
    createdAt: '2026-01-01T10:00:00.000Z',
    adminAlias: 'Алиас Алисы',
    adminNote: 'заметка про Алису',
    blockedAt: null,
    deletedAt: null,
    lastLoginAt: '2026-12-01T10:00:00.000Z',
    activeSessionsCount: 1,
    claimedAt: null,
  },
  stats: {
    xp: 150,
    level: 2,
    xpToNextLevel: 50,
    completedCount: 3,
    nodesTotal: 10,
    attemptsCount: 2,
    passedQuizCount: 1,
    averageScore: 82,
    bestScores: { n1: 85 },
    activeDays: 1,
    lastActivityDay: '2026-12-02',
    activity: [{ day: '2026-12-02', xpGained: 10, nodesCompleted: 1 }],
    registeredAt: '2026-01-01T10:00:00.000Z',
    lastLoginAt: '2026-12-01T10:00:00.000Z',
  },
  progress: {
    ...(emptyProgress() as unknown as AdminUserDetail['progress']),
    completedNodes: ['n1'],
    notes: { n1: 'моя заметка' },
  },
  attempts: [{ id: 1, nodeId: 'n1', score: 85, passed: true, createdAt: '2026-12-02T11:00:00.000Z' }],
  activity: [{ day: '2026-12-02', xpGained: 10, nodesCompleted: 1 }],
};

function renderUsers() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <UsersAdmin />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useAppStore.setState({ adminToken: 'test-token', toasts: [] });
  useAuthStore.setState({ user: null, status: 'anonymous' });
  vi.mocked(api.adminUsersList).mockResolvedValue({ items: [ITEM], total: 1, page: 1, limit: 20 });
  vi.mocked(api.adminUserDetail).mockResolvedValue(DETAIL);
  vi.mocked(api.adminPatchUser).mockResolvedValue({ user: DETAIL.user });
  vi.mocked(api.adminBlockUser).mockResolvedValue({ user: DETAIL.user });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.mocked(api.adminUsersList).mockReset();
});

describe('UsersAdmin', () => {
  it('рендерит список: логин, alias и статус', async () => {
    renderUsers();

    expect(await screen.findByText('alice')).toBeTruthy();
    expect(screen.getByText('Алиас Алисы')).toBeTruthy();
    expect(screen.getByText(ru.admin.users.statusActive)).toBeTruthy();
  });

  it('поиск с debounce доезжает до adminUsersList как query', async () => {
    renderUsers();
    await screen.findByText('alice');

    fireEvent.change(screen.getByPlaceholderText(ru.admin.users.searchPlaceholder), {
      target: { value: 'ali' },
    });

    await waitFor(
      () => {
        expect(api.adminUsersList).toHaveBeenCalledWith(
          expect.objectContaining({ query: 'ali' }),
          expect.anything(),
        );
      },
      { timeout: 3000 },
    );
  });

  it('клик по строке открывает карточку с alias и note', async () => {
    renderUsers();
    await screen.findByText('alice');

    fireEvent.click(screen.getByText('alice'));

    const aliasInput = await screen.findByLabelText(ru.admin.users.aliasLabel);
    expect((aliasInput as HTMLInputElement).value).toBe('Алиас Алисы');
    const noteInput = screen.getByLabelText(ru.admin.users.noteLabel) as HTMLTextAreaElement;
    expect(noteInput.value).toBe('заметка про Алису');
  });

  it('сохранение псевдонима вызывает patch с alias и note', async () => {
    renderUsers();
    await screen.findByText('alice');
    fireEvent.click(screen.getByText('alice'));

    const aliasInput = await screen.findByLabelText(ru.admin.users.aliasLabel);
    fireEvent.change(aliasInput, { target: { value: 'Новый алиас' } });
    fireEvent.click(screen.getByRole('button', { name: ru.admin.users.saveFields }));

    await waitFor(() => {
      expect(api.adminPatchUser).toHaveBeenCalledWith('u1', {
        adminAlias: 'Новый алиас',
        adminNote: 'заметка про Алису',
      });
    });
  });

  it('удаление disabled, пока confirmLogin не совпал с логином, и enabled при совпадении', async () => {
    renderUsers();
    await screen.findByText('alice');
    fireEvent.click(screen.getByText('alice'));
    await screen.findByLabelText(ru.admin.users.deleteConfirmLabel);

    const deleteButton = screen.getByRole('button', { name: ru.admin.users.deleteAction });
    expect((deleteButton as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByLabelText(ru.admin.users.deleteConfirmLabel), {
      target: { value: 'alice' },
    });
    expect((deleteButton as HTMLButtonElement).disabled).toBe(false);
  });

  it('block вызывает api после подтверждения', async () => {
    renderUsers();
    await screen.findByText('alice');
    fireEvent.click(screen.getByText('alice'));
    await screen.findByLabelText(ru.admin.users.deleteConfirmLabel);

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: ru.admin.users.block }));

    await waitFor(() => {
      expect(api.adminBlockUser).toHaveBeenCalledWith('u1');
    });
  });

  it('N2: ввод в поиск не размонтирует input и не теряет фокус (keepPreviousData)', async () => {
    renderUsers();
    await screen.findByText('alice');

    const input = screen.getByPlaceholderText(ru.admin.users.searchPlaceholder) as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: 'ali' } });

    // Debounce + перезапрос: тот же DOM-узел и фокус на месте.
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(screen.getByPlaceholderText(ru.admin.users.searchPlaceholder)).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('ali');
  });

  it('N5: смена status/sort/page уходит параметрами в api', async () => {
    vi.mocked(api.adminUsersList).mockResolvedValue({ items: [ITEM], total: 50, page: 1, limit: 20 });
    renderUsers();
    await screen.findByText('alice');

    fireEvent.change(screen.getByLabelText(ru.admin.users.colStatus), {
      target: { value: 'blocked' },
    });
    await waitFor(() => {
      expect(api.adminUsersList).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'blocked' }),
        expect.anything(),
      );
    });

    fireEvent.change(screen.getByLabelText(ru.admin.users.sortLabel), {
      target: { value: 'xp' },
    });
    await waitFor(() => {
      expect(api.adminUsersList).toHaveBeenCalledWith(
        expect.objectContaining({ sort: 'xp' }),
        expect.anything(),
      );
    });

    fireEvent.click(screen.getByRole('button', { name: ru.admin.users.nextPage }));
    await waitFor(() => {
      expect(api.adminUsersList).toHaveBeenCalledWith(
        expect.objectContaining({ page: 2 }),
        expect.anything(),
      );
    });
  });

  it('N5: у deleted пользователя видна кнопка restore и вызывает api', async () => {
    const deletedDetail: AdminUserDetail = {
      ...DETAIL,
      user: { ...DETAIL.user, deletedAt: '2026-12-03T00:00:00.000Z' },
    };
    vi.mocked(api.adminUserDetail).mockResolvedValue(deletedDetail);
    vi.mocked(api.adminRestoreUser).mockResolvedValue({ user: deletedDetail.user });

    renderUsers();
    await screen.findByText('alice');
    fireEvent.click(screen.getByText('alice'));

    const restoreButton = await screen.findByRole('button', { name: ru.admin.users.restore });
    fireEvent.click(restoreButton);

    await waitFor(() => {
      expect(api.adminRestoreUser).toHaveBeenCalledWith('u1');
    });
  });

  it('N5: reset и revoke требуют confirm (false — без вызова, true — вызов)', async () => {
    vi.mocked(api.adminResetUserProgress).mockResolvedValue({ ok: true });
    vi.mocked(api.adminRevokeUserSessions).mockResolvedValue(undefined);
    renderUsers();
    await screen.findByText('alice');
    fireEvent.click(screen.getByText('alice'));
    await screen.findByLabelText(ru.admin.users.deleteConfirmLabel);

    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(screen.getByRole('button', { name: ru.admin.users.resetProgress }));
    fireEvent.click(screen.getByRole('button', { name: ru.admin.users.revokeSessions }));
    expect(api.adminResetUserProgress).not.toHaveBeenCalled();
    expect(api.adminRevokeUserSessions).not.toHaveBeenCalled();

    confirmSpy.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: ru.admin.users.resetProgress }));
    await waitFor(() => expect(api.adminResetUserProgress).toHaveBeenCalledWith('u1'));

    fireEvent.click(screen.getByRole('button', { name: ru.admin.users.revokeSessions }));
    await waitFor(() => expect(api.adminRevokeUserSessions).toHaveBeenCalledWith('u1'));
  });

  it('метрика «Квизов сдано» берёт stats.passedQuizCount, а не число ключей progress.quizPassed', async () => {
    const detail: AdminUserDetail = {
      ...DETAIL,
      stats: { ...DETAIL.stats, passedQuizCount: 3, bestScores: { n1: 85, n2: 90, n3: 70 } },
      progress: { ...DETAIL.progress, quizPassed: { n1: 85 } },
    };
    vi.mocked(api.adminUserDetail).mockResolvedValue(detail);

    renderUsers();
    await screen.findByText('alice');
    fireEvent.click(screen.getByText('alice'));

    await screen.findByLabelText(ru.admin.users.aliasLabel);
    expect(screen.getByText(new RegExp(`${ru.admin.users.progressQuizzes} 3`))).toBeTruthy();
  });

  it('блок активности показывает xpGained и nodesCompleted из stats.activity', async () => {
    const detail: AdminUserDetail = {
      ...DETAIL,
      stats: {
        ...DETAIL.stats,
        activeDays: 2,
        activity: [
          { day: '2026-12-01', xpGained: 15, nodesCompleted: 1 },
          { day: '2026-12-02', xpGained: 40, nodesCompleted: 2 },
        ],
      },
      // Верхнеуровневое activity сервер дублирует; блок берёт stats.activity.
      activity: [],
    };
    vi.mocked(api.adminUserDetail).mockResolvedValue(detail);

    renderUsers();
    await screen.findByText('alice');
    fireEvent.click(screen.getByText('alice'));

    expect(await screen.findByText(ru.admin.users.activityDays(2))).toBeTruthy();
    expect(screen.getByText('XP 15')).toBeTruthy();
    expect(screen.getByText('XP 40')).toBeTruthy();
    expect(screen.getByText(`${ru.admin.users.progressNodes.toLowerCase()}: 1`)).toBeTruthy();
    expect(screen.getByText(`${ru.admin.users.progressNodes.toLowerCase()}: 2`)).toBeTruthy();
  });

  it('при пустой активности показывает 0 дней без пустого списка', async () => {
    const detail: AdminUserDetail = {
      ...DETAIL,
      stats: { ...DETAIL.stats, activeDays: 0, activity: [] },
      activity: [],
    };
    vi.mocked(api.adminUserDetail).mockResolvedValue(detail);

    renderUsers();
    await screen.findByText('alice');
    fireEvent.click(screen.getByText('alice'));

    expect(await screen.findByText(ru.admin.users.activityDays(0))).toBeTruthy();
    const section = screen.getByText(ru.admin.users.activityTitle).closest('section');
    expect(section).not.toBeNull();
    expect(section?.querySelector('ul')).toBeNull();
  });

  it('блок активности показывает не больше 7 последних дней', async () => {
    const days = Array.from({ length: 9 }, (_, index) => ({
      day: `2026-12-0${index + 1}`,
      xpGained: (index + 1) * 10,
      nodesCompleted: 1,
    }));
    const detail: AdminUserDetail = {
      ...DETAIL,
      stats: { ...DETAIL.stats, activeDays: days.length, activity: days },
      activity: days,
    };
    vi.mocked(api.adminUserDetail).mockResolvedValue(detail);

    renderUsers();
    await screen.findByText('alice');
    fireEvent.click(screen.getByText('alice'));

    expect(await screen.findByText(ru.admin.users.activityDays(9))).toBeTruthy();
    const section = screen.getByText(ru.admin.users.activityTitle).closest('section');
    expect(section?.querySelectorAll('li')).toHaveLength(7);
    expect(screen.getByText('XP 90')).toBeTruthy();
    expect(screen.queryByText('XP 20')).toBeNull();
  });

  it('N5: ошибка мутации показывает тост и не ломает список', async () => {
    vi.mocked(api.adminPatchUser).mockRejectedValue(new Error('Сервер ответил ошибкой.'));
    renderUsers();
    await screen.findByText('alice');
    fireEvent.click(screen.getByText('alice'));
    await screen.findByLabelText(ru.admin.users.aliasLabel);

    fireEvent.click(screen.getByRole('button', { name: ru.admin.users.saveFields }));

    await waitFor(() => {
      expect(
        useAppStore.getState().toasts.some((toast) => toast.title === ru.toasts.adminError),
      ).toBe(true);
    });
    // Список и карточка на месте.
    expect(screen.getByText('alice')).toBeTruthy();
    expect(screen.getByLabelText(ru.admin.users.aliasLabel)).toBeTruthy();
  });
});
