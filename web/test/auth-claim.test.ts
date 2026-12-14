// @vitest-environment jsdom

/**
 * Claim-flow волны 4 на уровне useAppStore.hydrate(userId):
 * один раз на пользователя (флаг), 409 тоже ставит флаг и чистит легаси,
 * pending чужого пользователя не флашится.
 */

import { emptyProgress, type ProgressPayload } from '@skill-tree/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getProgress, putProgress } from '@/lib/api';
import { claimProgress } from '@/lib/auth';
import { useAppStore } from '@/store/useAppStore';
import { readPending, writePending } from '@/store/pendingSave';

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

function resetStoreState(): void {
  useAppStore.setState({
    progress: progressWith(),
    hydrated: false,
    hydrating: false,
    sync: 'idle',
    selectedBranchId: null,
    selectedNodeId: null,
  });
}

beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
  vi.mocked(getProgress).mockResolvedValue(progressWith());
  vi.mocked(putProgress).mockImplementation(async (payload: ProgressPayload) => payload);
  resetStoreState();
});

describe('claim при hydrate', () => {
  it('один раз: успешный claim ставит флаг, чистит легаси, повторный hydrate не шлёт второй claim', async () => {
    window.localStorage.setItem(
      'st:progress-mirror',
      JSON.stringify(progressWith({ completedNodes: ['legacy-node'], revision: 2 })),
    );
    window.localStorage.setItem('st:visits', JSON.stringify(['2026-01-01', '2026-01-02']));
    vi.mocked(claimProgress).mockResolvedValue({
      claimed: true,
      progress: progressWith({ completedNodes: ['legacy-node'], revision: 2 }),
    });

    await useAppStore.getState().hydrate('claim-once-user');
    expect(claimProgress).toHaveBeenCalledTimes(1);
    expect(vi.mocked(claimProgress).mock.calls[0]?.[0]).toMatchObject({
      visits: ['2026-01-01', '2026-01-02'],
    });
    expect(vi.mocked(claimProgress).mock.calls[0]?.[0].progress.completedNodes).toEqual([
      'legacy-node',
    ]);
    expect(window.localStorage.getItem('st:claim-done:claim-once-user')).toBe('1');
    expect(window.localStorage.getItem('st:progress-mirror')).toBeNull();
    expect(window.localStorage.getItem('st:visits')).toBeNull();

    // Повторный mount/hydrate того же пользователя второй claim не шлёт.
    useAppStore.setState({ hydrated: false });
    await useAppStore.getState().hydrate('claim-once-user');
    expect(claimProgress).toHaveBeenCalledTimes(1);
  });

  it('409 уже перенесённого claim тоже ставит флаг и чистит легаси', async () => {
    window.localStorage.setItem(
      'st:progress-mirror',
      JSON.stringify(progressWith({ completedNodes: ['legacy-node'] })),
    );
    vi.mocked(claimProgress).mockRejectedValue(
      new ApiError('Уже перенесено', { status: 409, code: 'already_claimed' }),
    );

    await useAppStore.getState().hydrate('claim-409-user');
    expect(claimProgress).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem('st:claim-done:claim-409-user')).toBe('1');
    expect(window.localStorage.getItem('st:progress-mirror')).toBeNull();
    expect(useAppStore.getState().hydrated).toBe(true);
  });

  it('N4: сетевой/500 сбой claim — флаг НЕ ставится, легаси цел, следующий hydrate повторяет claim', async () => {
    window.localStorage.setItem(
      'st:progress-mirror',
      JSON.stringify(progressWith({ completedNodes: ['legacy-node'] })),
    );
    window.localStorage.setItem('st:visits', JSON.stringify(['2026-01-01']));
    vi.mocked(claimProgress).mockRejectedValueOnce(
      new ApiError('Сервер ответил ошибкой.', { status: 500, code: 'internal_error' }),
    );

    await useAppStore.getState().hydrate('claim-fail-user');
    expect(claimProgress).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem('st:claim-done:claim-fail-user')).toBeNull();
    expect(window.localStorage.getItem('st:progress-mirror')).not.toBeNull();
    expect(window.localStorage.getItem('st:visits')).not.toBeNull();
    // Hydrate при этом завершился обычным GET progress — UI не заблокирован.
    expect(useAppStore.getState().hydrated).toBe(true);

    // Следующий hydrate (например, следующий вход) повторяет claim.
    vi.mocked(claimProgress).mockResolvedValueOnce({
      claimed: true,
      progress: progressWith({ completedNodes: ['legacy-node'] }),
    });
    useAppStore.setState({ hydrated: false });
    await useAppStore.getState().hydrate('claim-fail-user', { force: true });
    expect(claimProgress).toHaveBeenCalledTimes(2);
    expect(window.localStorage.getItem('st:claim-done:claim-fail-user')).toBe('1');
    expect(window.localStorage.getItem('st:progress-mirror')).toBeNull();
  });

  it('pending пользователя A не уходит в B: B идёт в GET progress, pending A цел', async () => {
    writePending('store-user-a', progressWith({ notes: { n1: 'чужой pending' } }), 5);

    await useAppStore.getState().hydrate('store-user-b');

    expect(putProgress).not.toHaveBeenCalled();
    expect(getProgress).toHaveBeenCalledTimes(1);
    expect(readPending('store-user-a')?.payload.notes['n1']).toBe('чужой pending');
    expect(useAppStore.getState().progress.notes).toEqual({});
  });

  it('pending текущего пользователя флашится через putProgress', async () => {
    writePending('store-user-c', progressWith({ notes: { n1: 'свой pending' } }), 4);
    vi.mocked(putProgress).mockResolvedValue(progressWith({ notes: { n1: 'свой pending' } }));

    await useAppStore.getState().hydrate('store-user-c');

    expect(putProgress).toHaveBeenCalledTimes(1);
    expect(readPending('store-user-c')).toBeNull();
  });
});
