// @vitest-environment jsdom

/** Компонентные тесты массового inline-редактора (T5.1). */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '@/lib/api';
import type { NodeDetail } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';
import { TextsAdmin } from './TextsAdmin';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    adminNodes: vi.fn(),
    adminBatchText: vi.fn(),
  };
});

function makeNode(overrides: Partial<NodeDetail> = {}): NodeDetail {
  return {
    id: 'n1',
    branchId: 'br',
    title: 'Старый заголовок',
    summary: 'Старое описание',
    tier: 1,
    xp: 10,
    requires: [],
    requiredLevel: 1,
    positionX: 0,
    positionY: 0,
    status: 'draft',
    sortOrder: 0,
    achievementId: null,
    contentMd: '# Теория\nВторая строка',
    practiceMd: '',
    resourcesMd: '',
    quiz: [],
    version: 1,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

function renderAdmin() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/admin/texts']}>
        <Routes>
          <Route path="/admin/texts" element={<TextsAdmin />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { queryClient, ...view };
}

beforeEach(() => {
  window.sessionStorage.clear();
  useAppStore.setState({ adminToken: 'test-token', toasts: [] });
  vi.mocked(api.adminNodes).mockReset();
  vi.mocked(api.adminBatchText).mockReset();
  vi.mocked(api.adminNodes).mockResolvedValue([makeNode()]);
  vi.mocked(api.adminBatchText).mockResolvedValue({ ok: true, count: 1, updated: [] });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('TextsAdmin', () => {
  it('показывает первую строку контента и отправляет батч только после подтверждения', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderAdmin();

    expect(await screen.findByText('# Теория')).toBeTruthy();
    expect(screen.queryByText('Вторая строка')).toBeNull();

    fireEvent.change(screen.getByLabelText('Заголовок: n1'), {
      target: { value: 'Новый заголовок' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Применить изменения' }));

    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(api.adminBatchText).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('Новый заголовок')).toBeTruthy();

    confirmSpy.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Применить изменения' }));
    await waitFor(() =>
      expect(api.adminBatchText).toHaveBeenCalledWith([
        { id: 'n1', version: 1, fields: { title: 'Новый заголовок' } },
      ]),
    );
  });

  it('открывает полный контент по кнопке и включает его в батч', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderAdmin();
    await screen.findByText('# Теория');

    fireEvent.click(screen.getByRole('button', { name: 'Править контент: n1' }));
    fireEvent.change(screen.getByLabelText('Первая строка контента: n1'), {
      target: { value: '# Новая теория\nВторая строка' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Применить изменения' }));

    await waitFor(() =>
      expect(api.adminBatchText).toHaveBeenCalledWith([
        { id: 'n1', version: 1, fields: { contentMd: '# Новая теория\nВторая строка' } },
      ]),
    );
  });

  it('фоновый refetch списка не затирает несохранённый ввод', async () => {
    const { queryClient } = renderAdmin();
    await screen.findByText('# Теория');

    fireEvent.change(screen.getByLabelText('Заголовок: n1'), {
      target: { value: 'Локальная правка' },
    });
    vi.mocked(api.adminNodes).mockResolvedValue([makeNode({ title: 'Другой серверный' })]);
    await queryClient.invalidateQueries({ queryKey: ['admin', 'nodes'] });
    await waitFor(() =>
      expect(screen.getByDisplayValue('Локальная правка')).toBeTruthy(),
    );
  });
});
