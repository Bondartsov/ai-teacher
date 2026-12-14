import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAppStore } from '@/store/useAppStore';
import { useAuthStore } from '@/store/useAuthStore';
import { postActivity } from '@/lib/auth';
import { localTodayKey } from '@/lib/visits';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { AuthGate } from '@/components/AuthGate';
import { Layout } from '@/components/Layout';
import { Home } from '@/pages/Home';
import { Login } from '@/pages/Login';
import { Register } from '@/pages/Register';
import { Profile } from '@/pages/Profile';
import { Search } from '@/pages/Search';
import { AdminShell } from '@/admin/AdminShell';
import { Dashboard } from '@/admin/Dashboard';
import { BranchesAdmin } from '@/admin/BranchesAdmin';
import { BranchEditor } from '@/admin/BranchEditor';
import { NodesAdmin } from '@/admin/NodesAdmin';
import { NodeEditor } from '@/admin/NodeEditor';
import { TextsAdmin } from '@/admin/TextsAdmin';
import { AchievementsAdmin } from '@/admin/AchievementsAdmin';
import { ValidateAdmin } from '@/admin/ValidateAdmin';
import { DataAdmin } from '@/admin/DataAdmin';
import { UsersAdmin } from '@/admin/UsersAdmin';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
      staleTime: 30_000,
    },
  },
});

function Hydration({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    void (async () => {
      // Сначала сессия: без неё прогресс не грузим и activity не постим.
      await useAuthStore.getState().bootstrap();
      const auth = useAuthStore.getState();
      if (auth.status === 'authenticated' && auth.user) {
        // claim живёт внутри hydrate и выполняется ДО GET progress.
        await useAppStore.getState().hydrate(auth.user.id);
        try {
          await postActivity(localTodayKey());
        } catch (error) {
          // Activity не блокирует UI: только structured log без payload.
          console.warn('[skill-tree]', {
            ts: new Date().toISOString(),
            level: 'warn',
            event: 'auth.activity_failed',
            userId: auth.user.id,
          });
          void error;
        }
      }
    })();
  }, []);

  return <>{children}</>;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary>
        <Hydration>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<Register />} />
            {/* Админка намеренно вне AuthGate: AdminShell сам показывает
                TokenGate по токену (работает как раньше, волна 5 добавит вход по сессии). */}
            <Route
              element={
                <AuthGate>
                  <Layout />
                </AuthGate>
              }
            >
              <Route path="/" element={<Home />} />
              <Route path="/profile" element={<Profile />} />
              <Route path="/search" element={<Search />} />
            </Route>
            <Route path="/admin" element={<AdminShell />}>
              <Route index element={<Dashboard />} />
              <Route path="branches" element={<BranchesAdmin />} />
              <Route path="branches/:id" element={<BranchEditor />} />
              <Route path="nodes" element={<NodesAdmin />} />
              <Route path="nodes/:id" element={<NodeEditor />} />
              <Route path="texts" element={<TextsAdmin />} />
              <Route path="achievements" element={<AchievementsAdmin />} />
              <Route path="validate" element={<ValidateAdmin />} />
              <Route path="data" element={<DataAdmin />} />
              <Route path="users" element={<UsersAdmin />} />
              {/* Алиас старой закладки: /admin/progress ведёт туда же. */}
              <Route path="progress" element={<UsersAdmin />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Hydration>
      </ErrorBoundary>
    </QueryClientProvider>
  );
}
