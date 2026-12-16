// @vitest-environment jsdom

/**
 * Синхронизация карты Home с URL: параметры node/branch открывают/закрывают
 * выбор, а переход на «/» из открытой модалки (меняются только searchParams)
 * очищает состояние стора.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '@/store/useAppStore';
import { useAuthStore } from '@/store/useAuthStore';
import { Home } from './Home';

vi.mock('@/hooks/useTree', () => {
  const branch = {
    id: 'b-1',
    title: 'Ветвь',
    icon: 'sparkles',
    color: '#e8b15c',
    description: null,
    positionX: 0,
    positionY: 0,
    requiredLevel: 1,
    status: 'published',
    sortOrder: 0,
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-01T09:00:00.000Z',
  };
  const extraBranches = [1, 2].map((index) => ({
    ...branch,
    id: `b-${index + 1}`,
    title: `Ветвь ${index + 1}`,
    sortOrder: index,
  }));
  const node = {
    id: 'n-1',
    branchId: 'b-1',
    title: 'Узел',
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
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  };
  const data = {
    branches: [branch, ...extraBranches],
    nodes: [node],
    achievements: [],
    quizPassThreshold: 80,
  };
  return {
    useTree: () => ({ data, isLoading: false, isError: false, refetch: vi.fn() }),
  };
});

vi.mock('@/components/NodePanel', () => ({ NodePanel: () => null }));

function LocationProbe() {
  const location = useLocation();
  return (
    <>
      <Link to="/">root-link</Link>
      <output data-testid="search">{location.search}</output>
    </>
  );
}

function renderHome(initial: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initial]}>
        <Home />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  useAuthStore.setState({ user: null, status: 'anonymous' });
  useAppStore.setState({
    selectedBranchId: null,
    selectedNodeId: null,
    showDrafts: false,
    adminToken: '',
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useAppStore.setState({ selectedBranchId: null, selectedNodeId: null });
});

describe('Home URL → state', () => {
  it('переход с /?branch=...&node=... на / закрывает модалку и панель ветви', async () => {
    renderHome('/?branch=b-1&node=n-1');

    await waitFor(() => {
      expect(useAppStore.getState().selectedNodeId).toBe('n-1');
      expect(useAppStore.getState().selectedBranchId).toBe('b-1');
    });

    fireEvent.click(screen.getByRole('link', { name: 'root-link' }));

    await waitFor(() => {
      const state = useAppStore.getState();
      expect(state.selectedNodeId).toBeNull();
      expect(state.selectedBranchId).toBeNull();
    });
    expect(screen.getByTestId('search').textContent).toBe('');
  });

  it('?branch=... без узла открывает ветвь и не открывает модалку', async () => {
    renderHome('/?branch=b-1');

    await waitFor(() => expect(useAppStore.getState().selectedBranchId).toBe('b-1'));
    expect(useAppStore.getState().selectedNodeId).toBeNull();
  });
});

describe('Home: подпись орбиты ветвей', () => {
  it('hero-орбита получает фактическое число ветвей, а не константу 12', () => {
    const { container } = renderHome('/');

    const core = container.querySelector('.orbit-core');
    expect(core?.getAttribute('data-label')).toBe('3 ветви');
    expect(container.textContent).not.toContain('12 ветвей');
  });
});
