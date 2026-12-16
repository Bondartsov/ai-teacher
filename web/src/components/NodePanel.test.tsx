// @vitest-environment jsdom

/**
 * NodePanel: тексты пустых состояний вкладок.
 *
 * - Практика без шагов: `practiceMd` заполнен (вкладка «Практика» видна), но
 *   чек-листа `- [ ] ...` в нём нет, а checklist-квиза нет — `practiceItems()`
 *   возвращает [] и показывается `ru.node.emptyPractice`, а не `emptyContent`.
 * - Пустая теория: `contentMd` пуст — показывается `ru.node.emptyContent`.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyProgress } from '@skill-tree/shared';
import { ru } from '@/locales/ru';
import { getNode } from '@/lib/api';
import type { NodeDetail } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';
import { useAuthStore } from '@/store/useAuthStore';
import { NodePanel } from './NodePanel';

vi.mock('@/hooks/useTree', () => {
  const data = {
    branches: [
      {
        id: 'branch-1',
        title: 'Ветвь',
        icon: 'code',
        color: '#e8b15c',
        description: null,
        positionX: 0,
        positionY: 0,
        requiredLevel: 1,
        status: 'published',
        sortOrder: 0,
        createdAt: '2026-12-01T09:00:00.000Z',
        updatedAt: '2026-12-01T09:00:00.000Z',
      },
    ],
    nodes: [
      {
        id: 'node-1',
        branchId: 'branch-1',
        title: 'Узел',
        summary: null,
        tier: 1,
        xp: 10,
        requires: [],
        requiredLevel: 1,
        positionX: 0,
        positionY: 0,
        status: 'published',
        achievementId: null,
        sortOrder: 0,
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    achievements: [],
    quizPassThreshold: 80,
  };
  return { useTree: () => ({ data, isLoading: false, isError: false, refetch: vi.fn() }) };
});

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return { ...actual, getNode: vi.fn() };
});

const getNodeMock = vi.mocked(getNode);

function makeNodeDetail(overrides: Partial<NodeDetail> = {}): NodeDetail {
  return {
    id: 'node-1',
    branchId: 'branch-1',
    title: 'Узел',
    summary: null,
    tier: 1,
    xp: 10,
    requires: [],
    requiredLevel: 1,
    positionX: 0,
    positionY: 0,
    status: 'published',
    achievementId: null,
    sortOrder: 0,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    contentMd: '',
    practiceMd: '',
    resourcesMd: '',
    quiz: [],
    version: 1,
    ...overrides,
  };
}

function renderPanel() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <NodePanel nodeId="node-1" onClose={vi.fn()} onNavigate={vi.fn()} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
  useAuthStore.setState({ user: null, status: 'anonymous' });
  useAppStore.setState({
    progress: emptyProgress(),
    adminToken: '',
    showDrafts: false,
    toasts: [],
  });
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe('NodePanel: пустые состояния вкладок', () => {
  it('пустая практика показывает emptyPractice и не показывает emptyContent', async () => {
    // Текст есть (вкладка «Практика» создаётся), но пунктов чек-листа и
    // checklist-квиза нет — practiceItems() возвращает [].
    getNodeMock.mockResolvedValue(
      makeNodeDetail({
        contentMd: '## Теория\n\nПолезный материал.',
        practiceMd: 'Прочитайте раздел и понаблюдайте за результатом.',
      }),
    );

    renderPanel();

    const practiceTab = await screen.findByRole('tab', { name: ru.node.practiceTab });
    fireEvent.click(practiceTab);

    expect(screen.getByText(ru.node.emptyPractice)).toBeTruthy();
    expect(screen.queryByText(ru.node.emptyContent)).toBeNull();
  });

  it('пустая теория показывает emptyContent', async () => {
    getNodeMock.mockResolvedValue(
      makeNodeDetail({
        contentMd: '   ',
        practiceMd: '',
      }),
    );

    renderPanel();

    expect(await screen.findByText(ru.node.emptyContent)).toBeTruthy();
    expect(screen.queryByText(ru.node.emptyPractice)).toBeNull();
  });
});
