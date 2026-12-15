import { create } from 'zustand';
import type { PublicUser } from '@skill-tree/shared';
import { isApiError, setUnauthorizedHandler } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { login as apiLogin, logout as apiLogout, me as apiMe, register as apiRegister } from '@/lib/auth';
import { useAppStore } from './useAppStore';

export type AuthStatus = 'loading' | 'anonymous' | 'authenticated';

interface AuthState {
  user: PublicUser | null;
  status: AuthStatus;
  bootstrap: () => Promise<void>;
  signIn: (login: string, password: string, remember?: boolean) => Promise<PublicUser>;
  signUp: (login: string, password: string, remember?: boolean) => Promise<PublicUser>;
  signOut: () => Promise<void>;
}

function logAuthProblem(event: string, error: unknown): void {
  // Без секретов и без содержимого запросов: только код/статус ошибки.
  console.warn('[skill-tree]', {
    ts: new Date().toISOString(),
    level: 'warn',
    event,
    code: isApiError(error) ? error.code : 'UNKNOWN',
    status: isApiError(error) ? error.status : null,
  });
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  status: 'loading',

  bootstrap: async () => {
    try {
      const response = await apiMe();
      set({ user: response.user, status: 'authenticated' });
    } catch (error) {
      // 401 — обычный гость. Сеть/5xx не блокируем навсегда: anonymous,
      // AuthGate покажет форму входа, ошибка — только в structured log.
      if (!(isApiError(error) && error.status === 401)) {
        logAuthProblem('auth.bootstrap_failed', error);
      }
      set({ user: null, status: 'anonymous' });
    }
  },

  signIn: async (loginName, password, remember) => {
    const response = await apiLogin(loginName, password, remember);
    // Смена/повторный вход в той же вкладке: чужие данные профиля и админки
    // из React Query кэша не должны показываться новому пользователю.
    queryClient.clear();
    set({ user: response.user, status: 'authenticated' });
    // Claim+hydrate прогресса инициируем после установки user; не блокируем вход.
    // force: перелогин того же пользователя в той же SPA-сессии перечитывает прогресс.
    void useAppStore.getState().hydrate(response.user.id, { force: true });
    return response.user;
  },

  signUp: async (loginName, password, remember) => {
    const response = await apiRegister(loginName, password, remember);
    queryClient.clear();
    set({ user: response.user, status: 'authenticated' });
    void useAppStore.getState().hydrate(response.user.id, { force: true });
    return response.user;
  },

  signOut: async () => {
    try {
      await apiLogout();
    } catch (error) {
      // Выход локально не блокируем: сессия могла уже истечь на сервере.
      logAuthProblem('auth.logout_failed', error);
    }
    // Явный выход завершает оба канала доступа этой вкладки: пользовательскую
    // сессию и админ-токен, чтобы следующий вход начинался «с чистого листа».
    useAppStore.getState().logoutAdmin();
    queryClient.clear();
    set({ user: null, status: 'anonymous' });
    useAppStore.getState().resetForSignOut();
  },
}));

// N4 волны 5: 401 на аутентифицированном запросе (кроме exempt-путей входа)
// означает протухшую сессию — сбрасываем auth и in-memory прогресс.
// AdminShell после этого снова покажет TokenGate для admin-сессии.
setUnauthorizedHandler(() => {
  if (useAuthStore.getState().status !== 'authenticated') return;
  useAuthStore.setState({ user: null, status: 'anonymous' });
  useAppStore.getState().resetForSignOut();
  // Кэш запросов мог содержать данные уже неактуальной сессии — очищаем.
  queryClient.clear();
});
