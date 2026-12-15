// @vitest-environment jsdom

/**
 * Тест навигационного guard'а админки (волна 1).
 *
 * Декларативный роутер не умеет `unstable_useBlocker`, поэтому клики по
 * ссылкам `AdminShell` спрашивают подтверждение через `dirtyGuard`. Тест
 * проверяет оба исхода: отмена оставляет на месте, согласие — переводит.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '@/lib/api';
import { ru } from '@/locales/ru';
import { useAppStore } from '@/store/useAppStore';
import { useAuthStore } from '@/store/useAuthStore';
import { AdminShell } from './AdminShell';
import { setDirty } from './dirtyGuard';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    getTreeFull: vi.fn(),
    adminVerify: vi.fn(),
  };
});

const TREE = { branches: [], nodes: [], achievements: [], quizPassThreshold: 80 };

beforeEach(() => {
  useAppStore.setState({ adminToken: 'test-token', toasts: [] });
  useAuthStore.setState({ user: null, status: 'anonymous' });
  vi.mocked(api.getTreeFull).mockResolvedValue(TREE);
  setDirty(false);
});

afterEach(() => {
  cleanup();
  setDirty(false);
  window.sessionStorage.clear();
  useAuthStore.setState({ user: null, status: 'loading' });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderShell() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/admin']}>
        <Routes>
          <Route path="/admin" element={<AdminShell />}>
            <Route index element={<p>дашборд</p>} />
            <Route path="nodes" element={<p>страница узлов</p>} />
          </Route>
          <Route path="/login" element={<p>страница входа</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('AdminShell', () => {
  it('спрашивает подтверждение при уходе с несохранёнными изменениями', async () => {
    renderShell();
    await screen.findByText('дашборд');

    setDirty(true);
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const nodesLink = screen.getAllByRole('link', { name: 'Узлы' })[0]!;

    fireEvent.click(nodesLink);
    expect(confirmSpy).toHaveBeenCalledWith('Есть несохранённые изменения. Уйти со страницы без сохранения?');
    expect(screen.getByText('дашборд')).toBeTruthy();

    confirmSpy.mockReturnValue(true);
    fireEvent.click(nodesLink);
    await screen.findByText('страница узлов');
  });

  it('admin-сессия без токена открывает оболочку (TokenGate не показывается)', async () => {
    useAppStore.setState({ adminToken: '' });
    useAuthStore.setState({
      user: { id: 'a1', login: 'root', role: 'admin', createdAt: '2026-01-01T00:00:00.000Z' },
      status: 'authenticated',
    });

    renderShell();

    expect(await screen.findByText('дашборд')).toBeTruthy();
    expect(screen.queryByLabelText(ru.admin.tokenLabel)).toBeNull();
  });

  it('обычный пользователь без токена видит TokenGate', async () => {
    useAppStore.setState({ adminToken: '' });
    useAuthStore.setState({
      user: { id: 'u1', login: 'plain', role: 'user', createdAt: '2026-01-01T00:00:00.000Z' },
      status: 'authenticated',
    });

    renderShell();

    expect(await screen.findByLabelText(ru.admin.tokenLabel)).toBeTruthy();
    expect(screen.queryByText('дашборд')).toBeNull();
  });

  it('пока auth status=loading, показывает загрузку вместо TokenGate', () => {
    useAppStore.setState({ adminToken: '' });
    useAuthStore.setState({ user: null, status: 'loading' });

    renderShell();

    expect(screen.queryByLabelText(ru.admin.tokenLabel)).toBeNull();
    expect(screen.getByRole('status').textContent).toContain(ru.common.loading);
  });

  it('админ по сессии выходит: очищает токен вкладки и уходит на /login', async () => {
    useAppStore.setState({ adminToken: '' });
    window.sessionStorage.setItem('st:admin-token', 'tab-token');
    useAuthStore.setState({
      user: { id: 'a1', login: 'root', role: 'admin', createdAt: '2026-01-01T00:00:00.000Z' },
      status: 'authenticated',
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));

    renderShell();
    fireEvent.click(await screen.findByRole('button', { name: ru.auth.logout }));

    expect(await screen.findByText('страница входа')).toBeTruthy();
    expect(window.sessionStorage.getItem('st:admin-token')).toBeNull();
    expect(useAuthStore.getState().status).toBe('anonymous');
  });
});
