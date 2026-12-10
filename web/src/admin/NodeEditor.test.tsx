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
    adminPatchNode: vi.fn(),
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
  divider: { name: 'divider' },
  fullscreen: { name: 'fullscreen' },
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
    version: 1,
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
    version: node.version,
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
  vi.mocked(api.adminPatchNode).mockReset();
  vi.mocked(api.adminDeleteNode).mockReset();

  vi.mocked(api.adminBranches).mockResolvedValue([BRANCH]);
  vi.mocked(api.adminCreateNode).mockImplementation(async (input) =>
    makeNode({ ...input, id: input.id ?? 'created-node', updatedAt: new Date().toISOString() }),
  );
  vi.mocked(api.adminPatchNode).mockImplementation(async (nodeId, patch, expectedVersion) =>
    makeNode({
      status: 'published',
      ...patch,
      id: nodeId,
      version: expectedVersion + 1,
      updatedAt: new Date().toISOString(),
    }),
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

    await waitFor(() => expect(vi.mocked(api.adminPatchNode)).toHaveBeenCalledTimes(1));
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
    // После создания остаёмся в редакторе и можем обновлять созданный узел
    // через PATCH с версией из ответа POST.
    expect(screen.queryByText('список узлов')).toBeNull();

    fireEvent.change(screen.getByDisplayValue('Новый узел'), {
      target: { value: 'Новый узел 2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить изменения' }));
    await waitFor(() =>
      expect(vi.mocked(api.adminPatchNode)).toHaveBeenCalledWith(
        'new-node',
        expect.objectContaining({ title: 'Новый узел 2' }),
        1,
      ),
    );
  });

  it('статусные действия: сохранение не меняет статус, черновик у published спрашивает', async () => {
    vi.mocked(api.adminNodes).mockResolvedValue([makeNode({ status: 'published' })]);
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderEditor();
    await screen.findByDisplayValue('Серверный заголовок');

    // «Сохранить изменения» сохраняет текущий статус (published) без подтверждения;
    // неизменённый статус в частичный PATCH не включается.
    fireEvent.change(screen.getByDisplayValue('Серверный заголовок'), {
      target: { value: 'Заголовок после правки' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить изменения' }));
    await waitFor(() => expect(vi.mocked(api.adminPatchNode)).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.adminPatchNode).mock.calls[0]![1].status).toBeUndefined();
    expect(confirmSpy).not.toHaveBeenCalled();

    vi.mocked(api.adminPatchNode).mockClear();

    // «Сохранить черновик» у published: отказ — мутации нет.
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
    expect(confirmSpy).toHaveBeenCalledWith('Узел станет невидимым читателям. Продолжить?');
    expect(vi.mocked(api.adminPatchNode)).not.toHaveBeenCalled();

    // Согласие — статус draft уходит на сервер.
    confirmSpy.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
    await waitFor(() => expect(vi.mocked(api.adminPatchNode)).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.adminPatchNode).mock.calls[0]![1].status).toBe('draft');
  });

  it('смена типа вопроса конвертирует варианты и ответ, не теряя текст', async () => {
    vi.mocked(api.adminNodes).mockResolvedValue([
      makeNode({
        quiz: [
          {
            id: 'q1',
            type: 'single',
            q: 'Вопрос',
            options: ['Альфа', 'Бета', 'Гамма'],
            answer: 1,
            hint: '',
          },
        ],
      }),
    ]);
    renderEditor();
    await screen.findByDisplayValue('Серверный заголовок');

    fireEvent.change(screen.getByLabelText('Тип'), { target: { value: 'multi' } });
    expect(screen.getByDisplayValue('Альфа')).toBeTruthy();
    expect(screen.getByDisplayValue('Бета')).toBeTruthy();
    expect(screen.getByDisplayValue('Гамма')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Сохранить изменения' }));
    await waitFor(() => expect(vi.mocked(api.adminPatchNode)).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.adminPatchNode).mock.calls[0]![1].quiz![0]).toMatchObject({
      type: 'multi',
      options: ['Альфа', 'Бета', 'Гамма'],
      answer: [1],
    });
  });

  it('дублирование вопроса создаёт копию, а DnD меняет порядок в сохраняемом квизе', async () => {
    vi.mocked(api.adminNodes).mockResolvedValue([
      makeNode({
        quiz: [
          { id: 'q1', type: 'single', q: 'Первый', options: ['A', 'B'], answer: 0, hint: '' },
          { id: 'q2', type: 'single', q: 'Второй', options: ['C', 'D'], answer: 0, hint: '' },
        ],
      }),
    ]);
    const { container } = renderEditor();
    await screen.findByDisplayValue('Первый');

    fireEvent.click(screen.getByRole('button', { name: 'Дублировать вопрос Q1' }));
    let order = Array.from(container.querySelectorAll('[data-drag-question]')).map((element) =>
      element.getAttribute('data-drag-question'),
    );
    expect(order).toHaveLength(3);
    expect(screen.getAllByDisplayValue('Первый')).toHaveLength(2);

    // Нативный HTML5 DnD: тянем третий вопрос (копия) на первый, бросаем «до».
    const handles = container.querySelectorAll('[data-drag-question]');
    const source = handles[2] as HTMLElement;
    const target = handles[0] as HTMLElement;
    const dataTransfer = {
      effectAllowed: '',
      dropEffect: '',
      setData: vi.fn(),
      getData: vi.fn(() => ''),
    };
    fireEvent.dragStart(source, { dataTransfer });
    fireEvent.dragOver(target, { dataTransfer, clientY: -1 });
    fireEvent.drop(target, { dataTransfer });

    order = Array.from(container.querySelectorAll('[data-drag-question]')).map((element) =>
      element.getAttribute('data-drag-question'),
    );
    expect(order[0]).not.toBe('q1');

    fireEvent.click(screen.getByRole('button', { name: 'Сохранить изменения' }));
    await waitFor(() => expect(vi.mocked(api.adminPatchNode)).toHaveBeenCalledTimes(1));
    const savedQuiz = vi.mocked(api.adminPatchNode).mock.calls[0]![1].quiz!;
    expect(savedQuiz).toHaveLength(3);
    expect(savedQuiz[0]!.id).toBe(order[0]);
    expect(savedQuiz[1]!.id).toBe(order[1]);
    expect(savedQuiz[2]!.id).toBe(order[2]);
    expect(savedQuiz[0]!.q).toBe('Второй');
    expect(savedQuiz[2]!.q).toBe('Первый');
  });

  it('счётчик и валидация не дают сохранить превышение лимита вопроса', async () => {
    vi.mocked(api.adminNodes).mockResolvedValue([
      makeNode({
        quiz: [{ id: 'q1', type: 'single', q: 'Короткий', options: ['A', 'B'], answer: 0, hint: '' }],
      }),
    ]);
    const { container } = renderEditor();
    await screen.findByDisplayValue('Серверный заголовок');

    const questionField = container.querySelector<HTMLTextAreaElement>('#quiz-q-0')!;
    fireEvent.change(questionField, { target: { value: 'x'.repeat(1001) } });

    expect(screen.getByText('1001/1000')).toBeTruthy();
    const saveButton = screen.getByRole('button', { name: 'Сохранить изменения' }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);
    fireEvent.click(saveButton);
    expect(vi.mocked(api.adminPatchNode)).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('длиннее 1000 символов');
  });

  it('вкладка превью использует общий Markdown, а не встроенное превью MDEditor', async () => {
    vi.mocked(api.adminNodes).mockResolvedValue([makeNode()]);
    const { container } = renderEditor();
    await screen.findByDisplayValue('Серверный заголовок');

    // В режиме редактирования виден только MDEditor (в тесте — textarea).
    expect(screen.getByLabelText('markdown-editor')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: 'Превью' }));

    // Встроенный редактор/превью убран, остаётся общий .md-body.
    expect(screen.queryByLabelText('markdown-editor')).toBeNull();
    const preview = container.querySelector('.md-body');
    expect(preview).not.toBeNull();
    expect(preview?.querySelector('h1')?.textContent).toBe('Теория');
  });

  it('409 VERSION_CONFLICT: сообщение, время, список полей и перезагрузка только после подтверждения', async () => {
    vi.mocked(api.adminNodes).mockResolvedValue([makeNode()]);
    // Локальные компоненты даты, чтобы формат ДД.ММ.ГГГГ ЧЧ:ММ не зависел от TZ.
    const changedAt = new Date(2026, 11, 9, 12, 34).toISOString();
    vi.mocked(api.adminPatchNode).mockRejectedValueOnce(
      new api.ApiError('Запись изменена кем-то ещё', {
        status: 409,
        code: 'VERSION_CONFLICT',
        details: { version: 5, updatedAt: changedAt },
      }),
    );
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderEditor();
    await screen.findByDisplayValue('Серверный заголовок');

    fireEvent.change(screen.getByDisplayValue('Серверный заголовок'), {
      target: { value: 'Моя правка' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить изменения' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Запись изменена кем-то ещё');
    expect(alert.textContent).toContain('09.12.2026 12:34');
    expect(alert.textContent).toContain('Версия на сервере: 5');
    expect(alert.textContent).toContain('Изменённые поля: title');
    const reloadButton = screen.getByRole('button', { name: 'Перезагрузить' });

    // Отказ в подтверждении: локальный ввод и панель остаются, автоперезаписи нет.
    fireEvent.click(reloadButton);
    expect(confirmSpy).toHaveBeenCalledWith(
      'Перезагрузить узел с сервера? Несохранённые изменения будут потеряны.',
    );
    expect(screen.getByDisplayValue('Моя правка')).toBeTruthy();
    expect(screen.getByText('Запись изменена кем-то ещё')).toBeTruthy();

    // Явное согласие: серверные данные применяются, панель исчезает.
    vi.mocked(api.adminNodes).mockResolvedValue([
      makeNode({ title: 'Серверная версия', version: 5 }),
    ]);
    confirmSpy.mockReturnValue(true);
    fireEvent.click(reloadButton);
    await waitFor(() => expect(screen.getByDisplayValue('Серверная версия')).toBeTruthy());
    expect(screen.queryByText('Запись изменена кем-то ещё')).toBeNull();
  });

  it('объяснение вопроса редактируется, имеет счётчик и уходит в PATCH', async () => {
    vi.mocked(api.adminNodes).mockResolvedValue([
      makeNode({
        quiz: [{ id: 'q1', type: 'single', q: 'Вопрос', options: ['A', 'B'], answer: 0, hint: '' }],
      }),
    ]);
    const { container } = renderEditor();
    await screen.findByDisplayValue('Серверный заголовок');

    const field = container.querySelector<HTMLTextAreaElement>('#quiz-e-0')!;
    expect(field.value).toBe('');
    fireEvent.change(field, { target: { value: 'Объяснение' } });
    expect(screen.getByText('10/2000')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Сохранить изменения' }));
    await waitFor(() => expect(vi.mocked(api.adminPatchNode)).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.adminPatchNode).mock.calls[0]![1].quiz![0]).toMatchObject({
      explanation: 'Объяснение',
    });
  });
});
