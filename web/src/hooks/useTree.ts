import { useQuery } from '@tanstack/react-query';
import { getTree, getTreeFull } from '@/lib/api';
import { useAppStore } from '@/store/useAppStore';
import type { TreeResponse } from '@/lib/types';

export const treeQueryKey = (full: boolean) => ['tree', full ? 'full' : 'public'] as const;

export function useTree() {
  const showDrafts = useAppStore((state) => state.showDrafts);
  const adminToken = useAppStore((state) => state.adminToken);
  const full = showDrafts && adminToken.length > 0;

  return useQuery<TreeResponse>({
    queryKey: treeQueryKey(full),
    queryFn: ({ signal }) => (full ? getTreeFull(signal) : getTree(signal)),
    staleTime: 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
}
