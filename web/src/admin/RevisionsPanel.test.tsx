// @vitest-environment jsdom

/** Компонентные тесты панели истории правок (T6.3). */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '@/lib/api';
import type { NodeDetail, NodeRevision } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';
import { RevisionsPanel } from './RevisionsPanel';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    adminRevisions: vi.fn(),
    adminRestoreRevision: vi.fn(),
  };
});

function snapshot(version: number, title: string, contentMd: string): NodeDetail {
  return {
    id: 'n1',
    branchId: 'br',
    title,
    summary: null,
    tier: 1,
    xp: 10,
    requires: [],
    requiredLevel: 1,
    positionX: 0,
    positionY: 0,
    status: 'draft',
    sortOrder: 0,
    achievementId: null,
    contentMd,
    practiceMd: '',
    resourcesMd: '',
    quiz: [],
    version,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  };
}

function revision(version: number, title: string, contentMd: string, reason: NodeRevision['reason']): NodeRevision {
  return {
    version,
    reason,
    changedBy: 'admin',
    changedAt: new Date(2026, 11, 9, 12, 30 + version).toISOString(),
    snapshot: snapshot(version, title, contentMd),
  };
}

const REVISIONS: NodeRevision[] = [
  revision(3, 'Третий', '# Третий', 'patch'),
  revision(2, 'Второй', '# Начальный', 'restore'),
  revision(1, 'Начальный', '# Начальный', 'create'),
];

function renderPanel(onRestored = vi.fn()) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <RevisionsPanel nodeId="n1" expectedVersion={3} onRestored={onRestored} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, onRestored };
}

beforeEach(() => {
  useAppStore.setState({ adminToken: 'test-token', toasts: [] });
  vi.mocked(api.adminRevisions).mockReset();
  vi.mocked(api.adminRestoreRevision).mockReset();
  vi.mocked(api.adminRevisions).mockResolvedValue(REVISIONS);
  vi.mocked(api.adminRestoreRevision).mockResolvedValue(snapshot(4, 'Начальный', '# Начальный'));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('RevisionsPanel', () => {
  it('показывает дату ДД.ММ.ГГГГ ЧЧ:ММ и diff по именам полей', async () => {
    renderPanel();
    await screen.findByText(/v3 · 09\.12\.2026 12:33/);

    // v2 относительно v1: изменился title; v3 относительно v2: title и contentMd.
    expect(screen.getAllByText(/Изменены: title/)).toHaveLength(2);
    expect(screen.getByText(/Изменены: title, contentMd/)).toBeTruthy();
    expect(screen.getByText('Начальная версия')).toBeTruthy();
  });

  it('откат требует подтверждения и несёт ожидаемую версию', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { onRestored } = renderPanel();
    await screen.findByText(/v3 · 09\.12\.2026 12:33/);

    const restoreButtons = screen.getAllByRole('button', { name: 'Откатить' });
    // Текущая версия (v3) показана, но кнопка отката для неё недоступна.
    expect(restoreButtons).toHaveLength(3);
    expect((restoreButtons[0] as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(restoreButtons[2]!);
    expect(confirmSpy).toHaveBeenCalledWith(
      'Откатить узел к версии 1? Текущий ввод будет заменён, история сохранится.',
    );
    expect(api.adminRestoreRevision).not.toHaveBeenCalled();

    confirmSpy.mockReturnValue(true);
    fireEvent.click(restoreButtons[2]!);
    await waitFor(() =>
      expect(api.adminRestoreRevision).toHaveBeenCalledWith('n1', 1, 3),
    );
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'n1', version: 4 }),
    ));
  });
});
