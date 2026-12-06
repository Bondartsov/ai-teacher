import { create } from 'zustand';
import { emptyProgress } from '@skill-tree/shared';
import { getProgress, putProgress } from '@/lib/api';
import { clearAdminToken, readAdminToken, writeAdminToken } from '@/lib/adminToken';
import { recordVisit } from '@/lib/visits';
import { clearPending, readPending, writePending } from './pendingSave';
import type {
  MobileView,
  ProgressPayload,
  SyncState,
  Toast,
  TreeNode,
} from '@/lib/types';

const MIRROR_KEY = 'st:progress-mirror';
const SAVE_DEBOUNCE_MS = 500;

function readMirror(): ProgressPayload | null {
  try {
    const raw = localStorage.getItem(MIRROR_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const base = emptyProgress() as unknown as ProgressPayload;
    return { ...base, ...(parsed as Partial<ProgressPayload>) } as ProgressPayload;
  } catch {
    return null;
  }
}

function writeMirror(progress: ProgressPayload): void {
  try {
    // Зеркало хранит весь прогресс, включая заметки узлов: это localStorage,
    // а не лог. Админ-токен в него не попадает.
    localStorage.setItem(MIRROR_KEY, JSON.stringify(progress));
  } catch {
    // Хранилище переполнено/недоступно — сервер остаётся источником истины.
  }
}

function initialProgress(): ProgressPayload {
  return (readMirror() ?? (emptyProgress() as unknown as ProgressPayload)) as ProgressPayload;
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

  hydrate: () => Promise<void>;
  reloadProgress: () => Promise<void>;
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
  let flushing = false;
  let seq = Math.max(readPending()?.seq ?? 0, initialProgress().revision ?? 0);
  let sentSeq = 0;

  const flush = async (): Promise<void> => {
    if (flushing) return;
    if (!queued) {
      set({ sync: 'saved' });
      return;
    }
    const payload = queued;
    queued = null;
    flushing = true;
    sentSeq = seq;
    try {
      const saved = await putProgress(payload);
      seq = Math.max(seq, saved.revision ?? 0);
      // Зеркало = серверный merged-ответ, а не локальный payload (F-14m).
      writeMirror(saved);
      // Не удаляем более свежий pending, появившийся во время запроса.
      clearPending(sentSeq);
      if (queued) {
        set({ sync: 'saving' });
        scheduleSave(queued);
      } else {
        set({ sync: 'saved' });
      }
    } catch {
      // Сервер недоступен: сохраняем и зеркало, и НЕсинхронизированный Payload.
      // writePending не перезапишет более свежий snapshot, появившийся в полёте.
      writeMirror(payload);
      writePending(payload, sentSeq);
      if (!queued) queued = payload;
      set({ sync: 'error' });
    } finally {
      flushing = false;
    }
  };

  const scheduleSave = (progress: ProgressPayload): void => {
    // Persist сразу при локальном изменении: закрытие вкладки до debounce
    // не теряет правку. seq монотонен и защищает от устаревшего replay.
    seq += 1;
    // revision в payload — та же монотонная метка, что и seq в pending.
    // Сервер отклоняет замену заметок/чек-листов от старого revision.
    const withRevision: ProgressPayload = { ...progress, revision: seq };
    writePending(withRevision, seq);
    queued = withRevision;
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

  return {
    selectedBranchId: null,
    selectedNodeId: null,
    progress: initialProgress(),
    hydrated: false,
    hydrating: false,
    sync: 'idle',
    showDrafts: false,
    mobileView: 'map',
    adminToken: readAdminToken(),
    toasts: [],

    hydrate: async () => {
      if (get().hydrated || get().hydrating) return;
      set({ hydrating: true });
      try {
        const pending = readPending();
        // Replay через серверный merge: правки не теряются, даже если сервер
        // был недоступен в момент сохранения. Старый snapshot не сотрёт новые
        // заметки/чек-листы — сервер сравнивает монотонный revision.
        const progress = pending ? await putProgress(pending.payload) : await getProgress();
        seq = Math.max(seq, progress.revision ?? 0);
        // Если во время replay появились новые правки, их pending останется.
        clearPending(pending?.seq);
        writeMirror(progress);
        set({ progress, hydrated: true, hydrating: false, sync: queued ? 'saving' : 'saved' });
        if (queued) scheduleSave(queued);
      } catch {
        set({
          progress: initialProgress(),
          hydrated: true,
          hydrating: false,
          sync: 'error',
        });
      } finally {
        recordVisit();
      }
    },

    reloadProgress: async () => {
      try {
        const progress = await getProgress();
        writeMirror(progress);
        set({ progress, sync: 'saved' });
      } catch {
        set({ sync: 'error' });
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
