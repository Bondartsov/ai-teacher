import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAppStore } from '@/store/useAppStore';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { Layout } from '@/components/Layout';
import { Home } from '@/pages/Home';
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
import { ProgressAdmin } from '@/admin/ProgressAdmin';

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
  const hydrate = useAppStore((state) => state.hydrate);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  return <>{children}</>;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary>
        <Hydration>
          <Routes>
            <Route element={<Layout />}>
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
              <Route path="progress" element={<ProgressAdmin />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Hydration>
      </ErrorBoundary>
    </QueryClientProvider>
  );
}
