import { useQuery } from '@tanstack/react-query';
import {
  adminAchievements,
  adminBranches,
  adminNodes,
  adminProgress,
  adminValidate,
  getTreeFull,
} from '@/lib/api';
import type {
  Achievement,
  AdminProgressRecord,
  Branch,
  NodeDetail,
  TreeResponse,
  ValidateReport,
} from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';

export const ADMIN_KEYS = {
  branches: ['admin', 'branches'] as const,
  nodes: ['admin', 'nodes'] as const,
  achievements: ['admin', 'achievements'] as const,
  tree: ['tree', 'full'] as const,
  validate: ['admin', 'validate'] as const,
  progress: ['admin', 'progress'] as const,
};

/** Без запроса используем базовый ключ: оптимистичные записи остаются совместимыми. */
export const adminNodesKey = (q = '') => (q.trim() ? [...ADMIN_KEYS.nodes, { q: q.trim() }] : ADMIN_KEYS.nodes);

export function useAdminBranches() {
  const token = useAppStore((state) => state.adminToken);
  return useQuery<Branch[]>({
    queryKey: ADMIN_KEYS.branches,
    queryFn: ({ signal }) => adminBranches(signal),
    enabled: token.length > 0,
    staleTime: 30_000,
    retry: false,
  });
}

export function useAdminNodes(q = '') {
  const token = useAppStore((state) => state.adminToken);
  return useQuery<NodeDetail[]>({
    queryKey: adminNodesKey(q),
    queryFn: ({ signal }) => adminNodes(signal, q),
    enabled: token.length > 0,
    staleTime: 30_000,
    retry: false,
  });
}

export function useAdminAchievements() {
  const token = useAppStore((state) => state.adminToken);
  return useQuery<Achievement[]>({
    queryKey: ADMIN_KEYS.achievements,
    queryFn: ({ signal }) => adminAchievements(signal),
    enabled: token.length > 0,
    staleTime: 30_000,
    retry: false,
  });
}

export function useAdminTree() {
  const token = useAppStore((state) => state.adminToken);
  return useQuery<TreeResponse>({
    queryKey: ADMIN_KEYS.tree,
    queryFn: ({ signal }) => getTreeFull(signal),
    enabled: token.length > 0,
    staleTime: 30_000,
    retry: false,
  });
}

export function useAdminValidate() {
  const token = useAppStore((state) => state.adminToken);
  return useQuery<ValidateReport>({
    queryKey: ADMIN_KEYS.validate,
    queryFn: ({ signal }) => adminValidate(signal),
    enabled: token.length > 0,
    staleTime: 15_000,
    retry: false,
  });
}

export function useAdminProgress() {
  const token = useAppStore((state) => state.adminToken);
  return useQuery<AdminProgressRecord[]>({
    queryKey: ADMIN_KEYS.progress,
    queryFn: ({ signal }) => adminProgress(signal),
    enabled: token.length > 0,
    staleTime: 15_000,
    retry: false,
  });
}
