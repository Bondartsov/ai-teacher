// @vitest-environment jsdom

/**
 * Компонентные тесты редактора узла (волна 1).
 *
 * Проверяют контракт «сохраняем без перехода в список и защищаем ввод»:
 * - после успешного сохранения остаёмся в редакторе, тост «Сохранено», dirty сброшен;
 * - рефетч данных не перезаписывает несохранённый ввод;
 * - «Назад» с несохранёнными изменениями спрашивает подтверждение;
 * - свежий черновик из sessionStorage показывается баннером и применяется только
 *   по кнопке «Восстановить»;
 * - «Сохранить изменения» не меняет статус, «Сохранить черновик» у published
 *   спрашивает «Узел станет невидимым читателям. Продолжить?».
 *
 * `@/lib/api` замокан: реальных запросов нет, MDEditor заменён textarea.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Branch, NodeDetail, NodeInput } from '@/lib/types';
import * as api from '@/lib/api';
import { useAppStore } from '@/store/useAppStore';
import { isDirty } from './dirtyGuard';
import { ADMIN_KEYS } from './hooks';
import { NodeEditor } from './NodeEditor';
import { nodeDraftKey } from './nodeDraft';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    adminNodes: vi.fn(),
    adminBranches: vi.fn(),
    adminCreateNode: vi.fn(),
    adminUpdateNode: vi.fn(),
    adminDeleteNode: vi.fn(),
  };
});

vi.mock('@uiw/react-md-editor', () => ({
  default: ({ value, onChange }: { value?: string; onChange?: (value?: string) => void }) => (
    <textarea
      aria-label="markdown-editor"
      value={value ?? ''}
      onChange={(event) => onChange?.(event.target.value)}
    />
  ),
}));

const BRANCH: Branch = {
  id: 'branch-1',
  title: 'Ветвь',
  icon: 'code',
  color: '#E8B15C',
  description: null,
  positionX: 0,
  positionY: 0,
  requiredLevel: 1,
  status: 'published',
  sortOrder: 0,
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T09:00:00.000Z',
};

function makeNode(overrides: Partial<NodeDetail> = {}): NodeDetail {
  return {
    id: 'node-1',
    branchId: BRANCH.id,
    title: 'Серверный заголовок',
    summary: 'Краткое описание',
    tier: 1,
    xp: 15,
    requires: [],
    requiredLevel: 1,
    positionX: 0,
    positionY: 0,
    status: 'draft',
    sortOrder: 0,
    achievementId: null,
    contentMd: '# Теория',
    practiceMd: '',
    resourcesMd: '',
    quiz: [],
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

function inputFrom(node: NodeDetail): NodeInput {
  return {
    id: node.id,
    branchId: node.branchId,
    title: node.title,
    summary: node.summary ?? '',
    tier: node.tier,
    xp: node.xp,
    requires: [...node.requires],
    requiredLevel: node.requiredLevel,
    positionX: node.positionX,
    positionY: node.positionY,
    status: node.status,
    sortOrder: node.sortOrder,
    achievementId: node.achievementId,
    contentMd: node.contentMd,
    practiceMd: node.practiceMd,
    resourcesMd: node.resourcesMd,
    quiz: node.quiz.map((question) => ({ ...question })),
  };
}

function renderEditor(path = '/admin/nodes/node-1') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin/nodes" element={<p>список узлов</p>} />
          <Route path="/admin/nodes/:id" element={<NodeEditor />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { queryClient, ...view };
}

beforeEach(() => {
  window.sessionStorage.clear();
  useAppStore.setState({ adminToken: 'test-token', toasts: [] });

  vi.mocked(api.adminBranches).mockReset();
  vi.mocked(api.adminNodes).mockReset();
  vi.mocked(api.adminCreateNode).mockReset();
  vi.mocked(api.adminUpdateNode).mockReset();
  vi.mocked(api.adminDeleteNode).mockReset();

  vi.mocked(api.adminBranches).mockResolvedValue([BRANCH]);
  vi.mocked(api.adminCreateNode).mockImplementation(async (input) =>
    makeNode({ ...input, id: input.id ?? 'created-node', updatedAt: new Date().toISOString() }),
  );
  vi.mocked(api.adminUpdateNode).mockImplementation(async (nodeId, input) =>
    makeNode({ ...input, id: nodeId, updatedAt: new Date().toISOString() }),
  );
});

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('NodeEditor', () => {
  it('после сохранения остаётся в редакторе, показывает «Сохранено» и сбрасывает dirty', async () => {
    vi.mocked(api.adminNodes).mockResolvedValue([makeNode()]);
    renderEditor();

    const title = await screen.findByDisplayValue('Серверный заголовок');
    fireEvent.change(title, { target: { value: 'Правка без сохранения' } });
    expect(isDirty()).toBe(true);

    // Q2: черновик пишется в sessionStorage после debounce (~600 мс).
    await waitFor(() => expect(window.sessionStorage.getItem(nodeDraftKey('node-1'))).not.toBeNull(), {
      timeout: 3_000,
    });
    const stored = JSON.parse(window.sessionStorage.getItem(nodeDraftKey('node-1')) ?? '{}') as {
      data?: { title?: string };
    };
    expect(stored.data?.title).toBe('Правка без сохранения');

    fireEvent.click(screen.getByRole('button', { name: 'Сохранить изменения' }));

    await waitFor(() => expect(vi.mocked(api.adminUpdateNode)).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(isDirty()).toBe(false));

    // Остались на странице редактирования: ввод сохранён, список не открылся,
    // черновик после успешного сохранения удалён.
    expect(screen.getByDisplayValue('Правка без сохранения')).toBeTruthy();
    expect(screen.queryByText('список узлов')).toBeNull();
    expect(window.sessionStorage.getItem(nodeDraftKey('node-1'))).toBeNull();
    expect(useAppStore.getState().toasts.some((toast) => toast.title === 'Сохранено')).toBe(true);
  });

  it('рефетч данных не перезаписывает несохранённый ввод', async () => {
    vi.mocked(api.adminNodes).mockResolvedValue([makeNode()]);
    const { queryClient } = renderEditor();

    const title = await screen.findByDisplayValue('Серверный заголовок');
    fireEvent.change(title, { target: { value: 'Локальная правка' } });

    vi.mocked(api.adminNodes).mockResolvedValue([makeNode({ title: 'Пришло с сервера' })]);
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: ADMIN_KEYS.nodes });
    });

    expect(screen.getByDisplayValue('Локальная правка')).toBeTruthy();
    expect(screen.queryByDisplayValue('Пришло с сервера')).toBeNull();
  });

  it('«Назад» с несохранёнными изменениями спрашивает подтверждение', async () => {
    vi.mocked(api.adminNodes).mockResolvedValue([makeNode()]);
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderEditor();

    const title = await screen.findByDisplayValue('Серверный заголовок');
    fireEvent.change(title, { target: { value: 'Черновая правка' } });

    fireEvent.click(screen.getByRole('link', { name: 'Назад' }));
    expect(confirmSpy).toHaveBeenCalledWith('Есть несохранённые изменения. Уйти со страницы без сохранения?');
    expect(screen.getByDisplayValue('Черновая правка')).toBeTruthy();
    expect(screen.queryByText('список узлов')).toBeNull();

    confirmSpy.mockReturnValue(true);
    fireEvent.click(screen.getByRole('link', { name: 'Назад' }));
    await waitFor(() => expect(screen.getByText('список узлов')).toBeTruthy());
  });

  it('показывает свежий черновик и восстанавливает его только по кнопке', async () => {
    const serverTime = new Date('2026-12-01T10:00:00.000Z');
    vi.mocked(api.adminNodes).mockResolvedValue([makeNode({ updatedAt: serverTime.toISOString() })]);
    const draft = {
      savedAt: new Date(serverTime.getTime() + 60_000).toISOString(),
      data: { ...inputFrom(makeNode()), title: 'Из черновика' },
    };
    window.sessionStorage.setItem(nodeDraftKey('node-1'), JSON.stringify(draft));

    renderEditor();
    await screen.findByDisplayValue('Серверный заголовок');

    // Серверный текст показан как есть, черновик — только баннером.
    expect(screen.getByText(/Найден несохранённый черновик от/)).toBeTruthy();
    expect(screen.getByDisplayValue('Серверный заголовок')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Восстановить' }));
    expect(screen.getByDisplayValue('Из черновика')).toBeTruthy();
    expect(screen.queryByText(/Найден несохранённый черновик/)).toBeNull();
  });

  it('новый узел: создание остаётся в редакторе, повторное сохранение обновляет созданный', async () => {
    vi.mocked(api.adminNodes).mockResolvedValue([]);
    const { container } = renderEditor('/admin/nodes/new');
    const branchSelect = container.querySelector<HTMLSelectElement>('#node-branch');
    await waitFor(() => expect(branchSelect?.value).toBe('branch-1'));

    fireEvent.change(container.querySelector<HTMLInputElement>('#node-id')!, {
      target: { value: 'new-node' },
    });
    fireEvent.change(container.querySelector<HTMLInputElement>('#node-title')!, {
      target: { value: 'Новый узел' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить изменения' }));

    await waitFor(() => expect(vi.mocked(api.adminCreateNode)).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByDisplayValue('Новый узел')).toBeTruthy());
    // После создания остаёмся в редакторе и можем обновлять созданный узел.
    expect(screen.queryByText('список узлов')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Сохранить изменения' }));
    await waitFor(() =>
      expect(vi.mocked(api.adminUpdateNode)).toHaveBeenCalledWith(
        'new-node',
        expect.objectContaining({ title: 'Новый узел' }),
      ),
    );
  });

  it('статусные действия: сохранение не меняет статус, черновик у published спрашивает', async () => {
    vi.mocked(api.adminNodes).mockResolvedValue([makeNode({ status: 'published' })]);
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderEditor();
    await screen.findByDisplayValue('Серверный заголовок');

    // «Сохранить изменения» сохраняет текущий статус (published) без подтверждения.
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить изменения' }));
    await waitFor(() => expect(vi.mocked(api.adminUpdateNode)).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.adminUpdateNode).mock.calls[0]![1].status).toBe('published');
    expect(confirmSpy).not.toHaveBeenCalled();

    vi.mocked(api.adminUpdateNode).mockClear();

    // «Сохранить черновик» у published: отказ — мутации нет.
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
    expect(confirmSpy).toHaveBeenCalledWith('Узел станет невидимым читателям. Продолжить?');
    expect(vi.mocked(api.adminUpdateNode)).not.toHaveBeenCalled();

    // Согласие — статус draft уходит на сервер.
    confirmSpy.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
    await waitFor(() => expect(vi.mocked(api.adminUpdateNode)).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.adminUpdateNode).mock.calls[0]![1].status).toBe('draft');
  });
});
