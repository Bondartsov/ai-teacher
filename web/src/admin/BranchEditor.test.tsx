// @vitest-environment jsdom

/** Редактор ветви: фоновый refetch не теряет ввод и dirty-guard спрашивает уход. */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Branch } from '@/lib/types';
import * as api from '@/lib/api';
import { ru } from '@/locales/ru';
import { useAppStore } from '@/store/useAppStore';
import { BranchEditor } from './BranchEditor';
import { setDirty } from './dirtyGuard';
import { ADMIN_KEYS } from './hooks';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    adminBranches: vi.fn(),
    adminNodes: vi.fn(),
    adminCreateBranch: vi.fn(),
    adminUpdateBranch: vi.fn(),
    adminDeleteBranch: vi.fn(),
  };
});

function makeBranch(overrides: Partial<Branch> = {}): Branch {
  return {
    id: 'b-1',
    title: 'Старое имя',
    icon: 'sparkles',
    color: '#e8b15c',
    description: 'Описание',
    positionX: 0,
    positionY: 0,
    requiredLevel: 1,
    status: 'draft',
    sortOrder: 0,
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:00.000Z',
    ...overrides,
  };
}

function renderEditor() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/admin/branches/b-1']}>
        <Routes>
          <Route path="/admin/branches" element={<p>список ветвей</p>} />
          <Route path="/admin/branches/:id" element={<BranchEditor />} />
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
  vi.mocked(api.adminBranches).mockReset();
  vi.mocked(api.adminNodes).mockReset();
  vi.mocked(api.adminCreateBranch).mockReset();
  vi.mocked(api.adminUpdateBranch).mockReset();
  vi.mocked(api.adminDeleteBranch).mockReset();
  vi.mocked(api.adminBranches).mockResolvedValue([makeBranch()]);
  vi.mocked(api.adminNodes).mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  setDirty(false);
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('BranchEditor', () => {
  it('фоновый refetch не перезаписывает несохранённый ввод', async () => {
    const { queryClient } = renderEditor();
    const title = await screen.findByDisplayValue('Старое имя');

    fireEvent.change(title, { target: { value: 'Локальная правка' } });

    vi.mocked(api.adminBranches).mockResolvedValue([makeBranch({ title: 'Пришло с сервера' })]);
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ADMIN_KEYS.branches });
    });

    expect(screen.getByDisplayValue('Локальная правка')).toBeTruthy();
    expect(screen.queryByDisplayValue('Пришло с сервера')).toBeNull();
  });

  it('«Назад» с несохранёнными изменениями спрашивает подтверждение', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderEditor();
    const title = await screen.findByDisplayValue('Старое имя');
    fireEvent.change(title, { target: { value: 'Черновая правка' } });

    fireEvent.click(screen.getByRole('link', { name: ru.common.back }));
    expect(confirmSpy).toHaveBeenCalledWith(ru.admin.nodes.unsavedLeave);
    expect(screen.queryByText('список ветвей')).toBeNull();
    expect(screen.getByDisplayValue('Черновая правка')).toBeTruthy();

    confirmSpy.mockReturnValue(true);
    fireEvent.click(screen.getByRole('link', { name: ru.common.back }));
    await waitFor(() => expect(screen.getByText('список ветвей')).toBeTruthy());
  });
});
