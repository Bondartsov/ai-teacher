import { create } from 'zustand';
import { emptyProgress } from '@skill-tree/shared';
import { getProgress, putProgress, isApiError, normalizeProgress } from '@/lib/api';
import { claimProgress } from '@/lib/auth';
import { clearAdminToken, readAdminToken, writeAdminToken } from '@/lib/adminToken';
import { clearLegacyVisits, getLegacyVisits, recordVisit } from '@/lib/visits';
import { queryClient } from '@/lib/queryClient';
import {
  clearLegacyPending,
  clearPending,
  readLegacyPending,
  readPending,
  writePending,
} from './pendingSave';
import type {
  MobileView,
  ProgressPayload,
  SyncState,
  Toast,
  TreeNode,
} from '@/lib/types';

const LEGACY_MIRROR_KEY = 'st:progress-mirror';
const CLAIM_DONE_PREFIX = 'st:claim-done:';
const SAVE_DEBOUNCE_MS = 500;

function mirrorKeyForUser(userId: string): string {
  return `st:progress-mirror:${userId}`;
}

function claimDoneKeyForUser(userId: string): string {
  return `${CLAIM_DONE_PREFIX}${userId}`;
}

function normalizeMirror(raw: string | null): ProgressPayload | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return normalizeProgress(parsed);
  } catch {
    return null;
  }
}

function readMirror(userId: string): ProgressPayload | null {
  try {
    return normalizeMirror(localStorage.getItem(mirrorKeyForUser(userId)));
  } catch {
    return null;
  }
}

function writeMirror(userId: string, progress: ProgressPayload): void {
  try {
    // Зеркало хранит весь прогресс, включая заметки узлов: это localStorage,
    // а не лог. Админ-токен и токен сессии в него не попадают никогда.
    localStorage.setItem(mirrorKeyForUser(userId), JSON.stringify(progress));
  } catch {
    // Хранилище переполнено/недоступно — сервер остаётся источником истины.
  }
}

/** Легаси-зеркало без суффикса — только источник claim. */
function readLegacyMirror(): ProgressPayload | null {
  try {
    return normalizeMirror(localStorage.getItem(LEGACY_MIRROR_KEY));
  } catch {
    return null;
  }
}

function clearLegacyMirror(): void {
  try {
    localStorage.removeItem(LEGACY_MIRROR_KEY);
  } catch {
    // ignore
  }
}

function hasClaimDone(userId: string): boolean {
  try {
    return localStorage.getItem(claimDoneKeyForUser(userId)) === '1';
  } catch {
    return false;
  }
}

function markClaimDone(userId: string): void {
  try {
    localStorage.setItem(claimDoneKeyForUser(userId), '1');
  } catch {
    // ignore
  }
}

function emptyProgressState(): ProgressPayload {
  return emptyProgress() as unknown as ProgressPayload;
}

interface AppState {
  selectedBranchId: string | null;
  selectedNodeId: string | null;
  progress: ProgressPayload;
  hydrated: boolean;
  hydrating: boolean;
  sync: SyncState;
  showDrafts: boolean;
  mobileView: MobileView;
  adminToken: string;
  toasts: Toast[];

  hydrate: (userId: string, options?: { force?: boolean }) => Promise<void>;
  /** Сброс прогресса при выходе: прогресс пуст, текущего пользователя нет. */
  resetForSignOut: () => void;
  retrySave: () => void;

  selectBranch: (branchId: string | null) => void;
  openNode: (node: Pick<TreeNode, 'id' | 'branchId'>) => void;
  closeNode: () => void;

  completeNode: (nodeId: string) => void;
  togglePractice: (nodeId: string, index: number) => void;
  setNote: (nodeId: string, text: string) => void;
  recordQuiz: (nodeId: string, score: number) => void;
  markAchievementsSeen: (ids: string[]) => void;

  setShowDrafts: (value: boolean) => void;
  setMobileView: (view: MobileView) => void;
  setAdminToken: (token: string) => void;
  logoutAdmin: () => void;

  pushToast: (toast: Omit<Toast, 'id'>) => void;
  dismissToast: (id: string) => void;
}

export const useAppStore = create<AppState>((set, get) => {
  let saveTimer: number | null = null;
  let queued: ProgressPayload | null = null;
  let queuedUserId: string | null = null;
  let flushing = false;
  let flushToken = 0;
  let hydrateToken = 0;
  let contextEpoch = 0;
  let seq = 0;
  let currentUserId: string | null = null;
  // Claim в полёте — по userId: hydrate другого пользователя не должен
  // подхватить чужой промис (N5 волны 4).
  const claimInFlightByUser = new Map<string, Promise<void>>();

  /** Сброс пользовательского контекста: старые async-операции теряют право на state. */
  const invalidateUserContext = (): void => {
    contextEpoch += 1;
    hydrateToken += 1;
    flushToken += 1;
    flushing = false;
  };

  const flush = async (): Promise<void> => {
    if (flushing) return;
    if (!queued || queuedUserId === null) {
      set({ sync: 'saved' });
      return;
    }
    const payload = queued;
    const userId = queuedUserId;
    queued = null;
    queuedUserId = null;
    flushing = true;
    const myToken = ++flushToken;
    const myEpoch = contextEpoch;
    const isCurrent = () => myEpoch === contextEpoch && currentUserId === userId;
    const sentSeq = seq;
    try {
      const saved = await putProgress(payload);
      // Зеркало = серверный merged-ответ, а не локальный payload (F-14m).
      writeMirror(userId, saved);
      // Не удаляем более свежий pending, появившийся во время запроса.
      clearPending(userId, sentSeq);
      if (!isCurrent()) {
        // Пока запрос летел, пользователь вышел/сменился — чужой state не трогаем.
        return;
      }
      seq = Math.max(seq, saved.revision ?? 0);
      void queryClient.invalidateQueries({ queryKey: ['me'] });
      if (queued) {
        set({ sync: 'saving' });
        scheduleSave(queued);
      } else {
        // Сервер мог вернуть пустой снимок после admin reset — применяем его.
        set({ progress: saved, sync: 'saved' });
      }
    } catch {
      // Сервер недоступен: сохраняем и зеркало, и НЕсинхронизированный Payload.
      writeMirror(userId, payload);
      writePending(userId, payload, sentSeq);
      if (!isCurrent()) return;
      if (!queued) {
        queued = payload;
        queuedUserId = userId;
      }
      set({ sync: 'error' });
    } finally {
      if (myToken === flushToken) {
        flushing = false;
      }
    }
  };

  const scheduleSave = (progress: ProgressPayload): void => {
    // Persist сразу при локальном изменении: закрытие вкладки до debounce
    // не теряет правку. seq монотонен и защищает от устаревшего replay.
    seq += 1;
    const withRevision: ProgressPayload = { ...progress, revision: seq };
    if (currentUserId !== null) {
      writePending(currentUserId, withRevision, seq);
    }
    queued = withRevision;
    queuedUserId = currentUserId;
    set({ progress: withRevision, sync: 'saving' });
    if (saveTimer !== null) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveTimer = null;
      void flush();
    }, SAVE_DEBOUNCE_MS);
  };

  const patchProgress = (patch: (current: ProgressPayload) => ProgressPayload): void => {
    const next = patch(get().progress);
    set({ progress: next });
    scheduleSave(next);
  };

  /**
   * Одноразовый claim легаси-данных (волна 4): pending новее mirror —
   * берём фактический актуальный снимок по существующей логике сторa
   * (pending, если есть, иначе mirror). При 200/409 — флаг и чистка легаси;
   * при сети/500 флаг не ставим, claim повторится при следующем входе.
   * Payload в лог не попадает: только код ошибки и userId.
   */
  const runClaimIfNeeded = (userId: string): Promise<void> => {
    const existing = claimInFlightByUser.get(userId);
    if (existing) return existing;
    const promise = (async (): Promise<void> => {
      if (hasClaimDone(userId)) return;
      const legacyPending = readLegacyPending();
      const legacyMirror = readLegacyMirror();
      const legacyVisits = getLegacyVisits();
      if (!legacyPending && !legacyMirror && legacyVisits.length === 0) return;

      const progress = legacyPending?.payload ?? legacyMirror ?? emptyProgressState();
      try {
        await claimProgress({ progress, visits: legacyVisits });
      } catch (error) {
        if (isApiError(error) && error.status === 409) {
          // Уже перенесено (например, с другого устройства): легаси больше не нужен.
        } else {
          console.warn('[skill-tree]', {
            ts: new Date().toISOString(),
            level: 'warn',
            event: 'auth.claim_failed',
            userId,
            code: isApiError(error) ? error.code : 'UNKNOWN',
          });
          return;
        }
      }
      markClaimDone(userId);
      clearLegacyPending();
      clearLegacyMirror();
      clearLegacyVisits();
    })();
    claimInFlightByUser.set(userId, promise);
    // Очистка — на внешнем промисе: синхронный return в async-функции выше
    // иначе выполнился бы до присваивания и оставил запись залипшей.
    void promise.finally(() => {
      if (claimInFlightByUser.get(userId) === promise) claimInFlightByUser.delete(userId);
    });
    return promise;
  };

  return {
    selectedBranchId: null,
    selectedNodeId: null,
    // До hydrate(userId) прогресс пуст: легаси-зеркало не должно протекать
    // в UI чужого пользователя — оно только источник claim внутри hydrate.
    progress: emptyProgressState(),
    hydrated: false,
    hydrating: false,
    sync: 'idle',
    showDrafts: false,
    mobileView: 'map',
    adminToken: readAdminToken(),
    toasts: [],

    resetForSignOut: () => {
      // Защита в глубину при logout: in-memory прогресс сбрасываем сразу,
      // до навигации вызывающего. Ключи localStorage не трогаем (pending
      // пользователя останется под своим ключом для следующего входа).
      if (saveTimer !== null) {
        window.clearTimeout(saveTimer);
        saveTimer = null;
      }
      queued = null;
      queuedUserId = null;
      seq = 0;
      currentUserId = null;
      invalidateUserContext();
      claimInFlightByUser.clear();
      set({
        progress: emptyProgressState(),
        hydrated: false,
        hydrating: false,
        sync: 'idle',
        selectedNodeId: null,
      });
    },

    hydrate: async (userId: string, options?: { force?: boolean }) => {
      const switched = currentUserId !== userId;
      // force — повторный логин того же пользователя в той же SPA-сессии
      // после logout: стор уже hydrated, но прогресс нужно перечитать.
      if (!switched && options?.force !== true && (get().hydrated || get().hydrating)) return;
      const myHydrate = ++hydrateToken;
      const myEpoch = contextEpoch;
      currentUserId = userId;
      if (switched) {
        // Смена пользователя: чужой прогресс не должен мелькать в UI,
        // а старые запросы прошлого пользователя теряют доступ к state.
        invalidateUserContext();
        if (saveTimer !== null) {
          window.clearTimeout(saveTimer);
          saveTimer = null;
        }
        queued = null;
        queuedUserId = null;
        seq = 0;
        set({ progress: emptyProgressState(), hydrated: false, hydrating: true, sync: 'idle' });
      } else {
        set({ hydrating: true });
      }
      // После invalidateUserContext() в switched-ветке берём актуальные токены.
      const effectiveHydrate = switched ? hydrateToken : myHydrate;
      const effectiveEpoch = switched ? contextEpoch : myEpoch;
      const isCurrent = () =>
        effectiveHydrate === hydrateToken &&
        effectiveEpoch === contextEpoch &&
        currentUserId === userId;
      try {
        // Claim строго ДО GET progress: серверный мердж применится к снимку,
        // затем обычный hydrate подтянет уже merged-состояние.
        await runClaimIfNeeded(userId);
        if (!isCurrent()) return;

        const pending = readPending(userId);
        // Replay через серверный merge: правки не теряются, даже если сервер
        // был недоступен в момент сохранения.
        const progress = pending ? await putProgress(pending.payload) : await getProgress();
        if (!isCurrent()) return;
        seq = Math.max(seq, pending?.seq ?? 0, progress.revision ?? 0);
        // Если во время replay появились новые правки, их pending останется.
        clearPending(userId, pending?.seq);
        writeMirror(userId, progress);
        set({ progress, hydrated: true, hydrating: false, sync: queued ? 'saving' : 'saved' });
        if (queued) scheduleSave(queued);
      } catch {
        if (!isCurrent()) return;
        set({
          progress: readMirror(userId) ?? emptyProgressState(),
          hydrated: true,
          hydrating: false,
          sync: 'error',
        });
      } finally {
        if (effectiveEpoch === contextEpoch && currentUserId === userId) {
          recordVisit(userId);
        }
      }
    },

    retrySave: () => {
      if (saveTimer !== null) {
        window.clearTimeout(saveTimer);
        saveTimer = null;
      }
      void flush();
    },

    selectBranch: (branchId) => {
      if (get().selectedBranchId === branchId) return;
      set({ selectedBranchId: branchId, selectedNodeId: null });
    },

    openNode: (node) => {
      set({ selectedBranchId: node.branchId, selectedNodeId: node.id });
    },

    closeNode: () => set({ selectedNodeId: null }),

    completeNode: (nodeId) => {
      if (get().progress.completedNodes.includes(nodeId)) return;
      patchProgress((current) => ({
        ...current,
        completedNodes: [...current.completedNodes, nodeId],
        lastVisit: new Date().toISOString(),
      }));
    },

    togglePractice: (nodeId, index) => {
      patchProgress((current) => {
        const currentList = current.practiceChecklists[nodeId] ?? [];
        const next = [...currentList];
        while (next.length <= index) next.push(false);
        next[index] = !next[index];
        return {
          ...current,
          practiceChecklists: { ...current.practiceChecklists, [nodeId]: next },
        };
      });
    },

    setNote: (nodeId, text) => {
      patchProgress((current) => ({
        ...current,
        notes: { ...current.notes, [nodeId]: text },
      }));
    },

    recordQuiz: (nodeId, score) => {
      const normalized = Math.max(0, Math.min(100, Math.round(score)));
      patchProgress((current) => {
        const best = current.quizPassed[nodeId] ?? 0;
        if (normalized <= best) return current;
        return {
          ...current,
          quizPassed: { ...current.quizPassed, [nodeId]: normalized },
        };
      });
    },

    markAchievementsSeen: (ids) => {
      if (ids.length === 0) return;
      const current = get().progress;
      const seen = new Set(current.seenAchievements);
      const fresh = ids.filter((id) => !seen.has(id));
      if (fresh.length === 0) return;
      patchProgress((state) => ({
        ...state,
        seenAchievements: [...state.seenAchievements, ...fresh],
      }));
    },

    setShowDrafts: (value) => set({ showDrafts: value }),
    setMobileView: (view) => set({ mobileView: view }),

    setAdminToken: (token) => {
      writeAdminToken(token);
      set({ adminToken: token.trim() });
    },

    logoutAdmin: () => {
      clearAdminToken();
      set({ adminToken: '' });
    },

    pushToast: (toast) => {
      const id =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `toast-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      set((state) => ({ toasts: [...state.toasts, { ...toast, id }] }));
      window.setTimeout(() => {
        set((state) => ({ toasts: state.toasts.filter((item) => item.id !== id) }));
      }, 5200);
    },

    dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((item) => item.id !== id) })),
  };
});

/** Селектор уровня по опыту, чтобы не тянуть формулы в каждый компонент. */
export const selectCompletedCount = (state: AppState): number => state.progress.completedNodes.length;
