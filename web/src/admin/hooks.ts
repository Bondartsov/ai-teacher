import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  adminAchievements,
  adminBlockUser,
  adminBranches,
  adminDeleteUser,
  adminNodes,
  adminPatchUser,
  adminProgress,
  adminResetUserProgress,
  adminRestoreUser,
  adminRevokeUserSessions,
  adminUnblockUser,
  adminUserDetail,
  adminUsersList,
  adminValidate,
  getTreeFull,
  type AdminUserDetail,
  type AdminUsersListParams,
  type AdminUsersListResponse,
} from '@/lib/api';
import type { AdminUser } from '@skill-tree/shared';
import type {
  Achievement,
  AdminProgressRecord,
  Branch,
  NodeDetail,
  TreeResponse,
  ValidateReport,
} from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';
import { useAuthStore } from '@/store/useAuthStore';

export const ADMIN_KEYS = {
  branches: ['admin', 'branches'] as const,
  nodes: ['admin', 'nodes'] as const,
  achievements: ['admin', 'achievements'] as const,
  tree: ['tree', 'full'] as const,
  validate: ['admin', 'validate'] as const,
  progress: ['admin', 'progress'] as const,
  users: ['admin', 'users'] as const,
};

/** Без запроса используем базовый ключ: оптимистичные записи остаются совместимыми. */
export const adminNodesKey = (q = '') => (q.trim() ? [...ADMIN_KEYS.nodes, { q: q.trim() }] : ADMIN_KEYS.nodes);

/**
 * Доступ к админ-хукам: валидный токен ИЛИ auth-сессия с ролью admin
 * (волна 5). Сессионный админ ходит без X-Admin-Token — по cookie.
 */
export function useAdminEnabled(): boolean {
  const token = useAppStore((state) => state.adminToken);
  const role = useAuthStore((state) => state.user?.role);
  return token.length > 0 || role === 'admin';
}

export function useAdminBranches() {
  const enabled = useAdminEnabled();
  return useQuery<Branch[]>({
    queryKey: ADMIN_KEYS.branches,
    queryFn: ({ signal }) => adminBranches(signal),
    enabled,
    staleTime: 30_000,
    retry: false,
  });
}

export function useAdminNodes(q = '') {
  const enabled = useAdminEnabled();
  return useQuery<NodeDetail[]>({
    queryKey: adminNodesKey(q),
    queryFn: ({ signal }) => adminNodes(signal, q),
    enabled,
    staleTime: 30_000,
    retry: false,
  });
}

export function useAdminAchievements() {
  const enabled = useAdminEnabled();
  return useQuery<Achievement[]>({
    queryKey: ADMIN_KEYS.achievements,
    queryFn: ({ signal }) => adminAchievements(signal),
    enabled,
    staleTime: 30_000,
    retry: false,
  });
}

export function useAdminTree() {
  const enabled = useAdminEnabled();
  return useQuery<TreeResponse>({
    queryKey: ADMIN_KEYS.tree,
    queryFn: ({ signal }) => getTreeFull(signal),
    enabled,
    staleTime: 30_000,
    retry: false,
  });
}

export function useAdminValidate() {
  const enabled = useAdminEnabled();
  return useQuery<ValidateReport>({
    queryKey: ADMIN_KEYS.validate,
    queryFn: ({ signal }) => adminValidate(signal),
    enabled,
    staleTime: 15_000,
    retry: false,
  });
}

export function useAdminProgress() {
  const enabled = useAdminEnabled();
  return useQuery<AdminProgressRecord[]>({
    queryKey: ADMIN_KEYS.progress,
    queryFn: ({ signal }) => adminProgress(signal),
    enabled,
    staleTime: 15_000,
    retry: false,
  });
}

/* ── Пользователи (волна 5) ─────────────────────────────────── */

export function useAdminUsers(params: AdminUsersListParams) {
  const enabled = useAdminEnabled();
  return useQuery<AdminUsersListResponse>({
    queryKey: [...ADMIN_KEYS.users, params],
    queryFn: ({ signal }) => adminUsersList(params, signal),
    enabled,
    // N2 волны 5: смена поиска/страницы не размонтирует список (и ввод
    // не теряет фокус): предыдущие данные остаются до новых.
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    retry: false,
  });
}

export function useAdminUserDetail(id: string | null) {
  const enabled = useAdminEnabled();
  return useQuery<AdminUserDetail>({
    queryKey: [...ADMIN_KEYS.users, id],
    queryFn: ({ signal }) => adminUserDetail(id as string, signal),
    enabled: enabled && id !== null,
    staleTime: 15_000,
    retry: false,
  });
}

function useInvalidateAdminUsers() {
  const queryClient = useQueryClient();
  return (id?: string) => {
    void queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.users });
    if (id) void queryClient.invalidateQueries({ queryKey: [...ADMIN_KEYS.users, id] });
    void queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.progress });
  };
}

export function useAdminPatchUser() {
  const invalidate = useInvalidateAdminUsers();
  return useMutation<{ user: AdminUser }, unknown, { id: string; adminAlias?: string; adminNote?: string }>({
    mutationFn: ({ id, adminAlias, adminNote }) => adminPatchUser(id, { adminAlias, adminNote }),
    onSuccess: (_data, variables) => invalidate(variables.id),
  });
}

export function useAdminBlockUser() {
  const invalidate = useInvalidateAdminUsers();
  return useMutation<{ user: AdminUser }, unknown, string>({
    mutationFn: (id) => adminBlockUser(id),
    onSuccess: (_data, id) => invalidate(id),
  });
}

export function useAdminUnblockUser() {
  const invalidate = useInvalidateAdminUsers();
  return useMutation<{ user: AdminUser }, unknown, string>({
    mutationFn: (id) => adminUnblockUser(id),
    onSuccess: (_data, id) => invalidate(id),
  });
}

export function useAdminDeleteUser() {
  const invalidate = useInvalidateAdminUsers();
  return useMutation<{ user: AdminUser }, unknown, { id: string; confirmLogin: string }>({
    mutationFn: ({ id, confirmLogin }) => adminDeleteUser(id, confirmLogin),
    onSuccess: (_data, variables) => invalidate(variables.id),
  });
}

export function useAdminRestoreUser() {
  const invalidate = useInvalidateAdminUsers();
  return useMutation<{ user: AdminUser }, unknown, string>({
    mutationFn: (id) => adminRestoreUser(id),
    onSuccess: (_data, id) => invalidate(id),
  });
}

export function useAdminResetUserProgress() {
  const invalidate = useInvalidateAdminUsers();
  return useMutation<{ ok: boolean }, unknown, string>({
    mutationFn: (id) => adminResetUserProgress(id),
    onSuccess: (_data, id) => invalidate(id),
  });
}

export function useAdminRevokeUserSessions() {
  const invalidate = useInvalidateAdminUsers();
  return useMutation<void, unknown, string>({
    mutationFn: (id) => adminRevokeUserSessions(id),
    onSuccess: (_data, id) => invalidate(id),
  });
}
