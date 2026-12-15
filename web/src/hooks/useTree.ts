import { useQuery } from '@tanstack/react-query';
import { getTree, getTreeFull } from '@/lib/api';
import { useAppStore } from '@/store/useAppStore';
import { useAuthStore } from '@/store/useAuthStore';
import type { TreeResponse } from '@/lib/types';

export const treeQueryKey = (full: boolean) => ['tree', full ? 'full' : 'public'] as const;

export function useTree() {
  const showDrafts = useAppStore((state) => state.showDrafts);
  const adminToken = useAppStore((state) => state.adminToken);
  const role = useAuthStore((state) => state.user?.role);
  const full = showDrafts && (adminToken.length > 0 || role === 'admin');

  return useQuery<TreeResponse>({
    queryKey: treeQueryKey(full),
    queryFn: ({ signal }) => (full ? getTreeFull(signal) : getTree(signal)),
    // Q7: короткий staleTime + проверка при возврате во вкладку — правки
    // приходят без SSE; полный контент при этом защищён ETag/304.
    staleTime: 10_000,
    retry: 1,
    refetchOnWindowFocus: true,
  });
}
