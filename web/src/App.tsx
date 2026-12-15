import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/lib/queryClient';
import { useAppStore } from '@/store/useAppStore';
import { useAuthStore } from '@/store/useAuthStore';
import { postActivity } from '@/lib/auth';
import { localTodayKey } from '@/lib/visits';
import { ru } from '@/locales/ru';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { AuthGate } from '@/components/AuthGate';
import { Layout } from '@/components/Layout';
import { Home } from '@/pages/Home';
import { Login } from '@/pages/Login';
import { Register } from '@/pages/Register';
import { Profile } from '@/pages/Profile';
import { Search } from '@/pages/Search';

// Админка (MDEditor, редакторы, пользователи) грузится отдельным lazy-чанком:
// читателю она не нужна и раздувает основной бандл.
const AdminShell = lazy(() => import('@/admin/AdminShell').then((m) => ({ default: m.AdminShell })));
const Dashboard = lazy(() => import('@/admin/Dashboard').then((m) => ({ default: m.Dashboard })));
const BranchesAdmin = lazy(() =>
  import('@/admin/BranchesAdmin').then((m) => ({ default: m.BranchesAdmin })),
);
const BranchEditor = lazy(() =>
  import('@/admin/BranchEditor').then((m) => ({ default: m.BranchEditor })),
);
const NodesAdmin = lazy(() =>
  import('@/admin/NodesAdmin').then((m) => ({ default: m.NodesAdmin })),
);
const NodeEditor = lazy(() =>
  import('@/admin/NodeEditor').then((m) => ({ default: m.NodeEditor })),
);
const TextsAdmin = lazy(() =>
  import('@/admin/TextsAdmin').then((m) => ({ default: m.TextsAdmin })),
);
const AchievementsAdmin = lazy(() =>
  import('@/admin/AchievementsAdmin').then((m) => ({ default: m.AchievementsAdmin })),
);
const ValidateAdmin = lazy(() =>
  import('@/admin/ValidateAdmin').then((m) => ({ default: m.ValidateAdmin })),
);
const DataAdmin = lazy(() => import('@/admin/DataAdmin').then((m) => ({ default: m.DataAdmin })));
const UsersAdmin = lazy(() => import('@/admin/UsersAdmin').then((m) => ({ default: m.UsersAdmin })));

function RouteFallback() {
  return (
    <div className="grid min-h-[50vh] place-items-center" role="status">
      <p className="text-sm text-muted">{ru.common.loading}</p>
    </div>
  );
}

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
          <Suspense fallback={<RouteFallback />}>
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
          </Suspense>
        </Hydration>
      </ErrorBoundary>
    </QueryClientProvider>
  );
}
