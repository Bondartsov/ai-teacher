// @vitest-environment jsdom

/**
 * Гонки асинхронных операций useAppStore при смене пользователя/выходе:
 * устаревшая гидрация и устаревшая ошибка сохранения не должны менять
 * состояние и очередь нового пользователя.
 */

import { emptyProgress, type ProgressPayload } from '@skill-tree/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getProgress, putProgress } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { useAppStore } from '@/store/useAppStore';

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return { ...actual, getProgress: vi.fn(), putProgress: vi.fn() };
});

vi.mock('@/lib/auth', () => ({
  claimProgress: vi.fn(),
}));

function progressWith(overrides: Partial<ProgressPayload> = {}): ProgressPayload {
  return { ...(emptyProgress() as unknown as ProgressPayload), ...overrides };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  window.localStorage.clear();
  queryClient.clear();
  vi.clearAllMocks();
  useAppStore.getState().resetForSignOut();
  vi.mocked(getProgress).mockResolvedValue(progressWith());
  vi.mocked(putProgress).mockImplementation(async (payload: ProgressPayload) => payload);
});

describe('useAppStore: гонки смены пользователя', () => {
  it('устаревшая гидрация A не перезаписывает прогресс B', async () => {
    const responseA = deferred<ProgressPayload>();
    const responseB = deferred<ProgressPayload>();
    vi.mocked(getProgress)
      .mockImplementationOnce(() => responseA.promise)
      .mockImplementationOnce(() => responseB.promise);

    const hydrateA = useAppStore.getState().hydrate('user-a', { force: true });
    await tick();
    expect(getProgress).toHaveBeenCalledTimes(1);

    const hydrateB = useAppStore.getState().hydrate('user-b', { force: true });
    await tick();
    expect(getProgress).toHaveBeenCalledTimes(2);

    responseB.resolve(progressWith({ completedNodes: ['b-node'] }));
    await hydrateB;
    expect(useAppStore.getState().progress.completedNodes).toEqual(['b-node']);

    responseA.resolve(progressWith({ completedNodes: ['a-node'] }));
    await hydrateA;
    expect(useAppStore.getState().progress.completedNodes).toEqual(['b-node']);
    expect(useAppStore.getState().hydrated).toBe(true);
  });

  it('ошибка сохранения A после перехода на B не ставит payload A в очередь B', async () => {
    vi.mocked(getProgress).mockResolvedValue(progressWith({ completedNodes: ['a-node'] }));
    const pendingSave = deferred<ProgressPayload>();
    vi.mocked(putProgress).mockReturnValueOnce(pendingSave.promise);

    await useAppStore.getState().hydrate('user-a', { force: true });

    // Локальная правка A запускает flush, который зависает в сети.
    useAppStore.getState().setNote('n1', 'a-note');
    useAppStore.getState().retrySave();
    await tick();
    expect(putProgress).toHaveBeenCalledTimes(1);

    // A выходит, входит B: контекст и очередь переключаются.
    vi.mocked(getProgress).mockResolvedValue(progressWith({ completedNodes: ['b-node'] }));
    await useAppStore.getState().hydrate('user-b', { force: true });
    expect(useAppStore.getState().progress.completedNodes).toEqual(['b-node']);

    pendingSave.reject(new Error('network'));
    await tick();

    // Устаревшая ошибка не должна вернуть payload A в очередь B.
    useAppStore.getState().retrySave();
    await tick();
    expect(putProgress).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().progress.completedNodes).toEqual(['b-node']);
  });

  it('выход во время гидрации не применяет устаревший ответ и не пишет зеркало', async () => {
    const responseA = deferred<ProgressPayload>();
    vi.mocked(getProgress).mockImplementationOnce(() => responseA.promise);

    const hydrateA = useAppStore.getState().hydrate('user-a', { force: true });
    await tick();

    useAppStore.getState().resetForSignOut();
    responseA.resolve(progressWith({ completedNodes: ['a-node'] }));
    await hydrateA;

    const state = useAppStore.getState();
    expect(state.progress.completedNodes).toEqual([]);
    expect(state.hydrated).toBe(false);
    expect(state.hydrating).toBe(false);
    expect(state.sync).toBe('idle');
  });

  it('успешное сохранение инвалидирует кэш профиля [me]', async () => {
    vi.mocked(getProgress).mockResolvedValue(progressWith());
    await useAppStore.getState().hydrate('user-a', { force: true });
    queryClient.setQueryData(['me', 'stats'], { xp: 0 });

    useAppStore.getState().setNote('n1', 'note');
    useAppStore.getState().retrySave();
    await tick();
    await tick();

    expect(putProgress).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryState(['me', 'stats'])?.isInvalidated).toBe(true);
  });
});
