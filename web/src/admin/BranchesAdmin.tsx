import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { ru } from '@/locales/ru';
import { adminDeleteBranch, errorMessage } from '@/lib/api';
import { withAlpha } from '@/lib/color';
import type { Branch } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';
import { BranchIcon } from '@/components/BranchIcon';
import { AdminEmpty, AdminError, AdminLoading, AdminPageHeader, AdminPanel, StatusBadge } from './AdminUI';
import { ADMIN_KEYS, useAdminBranches, useAdminNodes } from './hooks';

export function BranchesAdmin() {
  const branches = useAdminBranches();
  const nodes = useAdminNodes();
  const queryClient = useQueryClient();
  const pushToast = useAppStore((state) => state.pushToast);

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const node of nodes.data ?? []) map.set(node.branchId, (map.get(node.branchId) ?? 0) + 1);
    return map;
  }, [nodes.data]);

  const remove = useMutation({
    mutationFn: (id: string) => adminDeleteBranch(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ADMIN_KEYS.branches });
      const previous = queryClient.getQueryData<Branch[]>(ADMIN_KEYS.branches);
      queryClient.setQueryData<Branch[]>(ADMIN_KEYS.branches, (old) => old?.filter((branch) => branch.id !== id) ?? []);
      return { previous };
    },
    onError: (error, _id, context) => {
      if (context?.previous) queryClient.setQueryData(ADMIN_KEYS.branches, context.previous);
      pushToast({ title: ru.toasts.adminError, description: errorMessage(error), tone: 'error' });
    },
    onSuccess: () => {
      pushToast({ title: ru.toasts.adminDeleted, tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['tree'] });
      void queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.nodes });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.branches });
    },
  });

  const handleDelete = (branch: Branch) => {
    const count = counts.get(branch.id) ?? 0;
    const message = count > 0
      ? `${ru.admin.branches.deleteConfirm(branch.title)}\n\n${ru.admin.branches.deleteHasNodes(count)}`
      : ru.admin.branches.deleteConfirm(branch.title);
    if (!window.confirm(message)) return;
    remove.mutate(branch.id);
  };

  if (branches.isLoading) return <AdminLoading />;
  if (branches.isError) return <AdminError error={branches.error} onRetry={() => void branches.refetch()} />;

  const list = (branches.data ?? []).slice().sort((a, b) => a.sortOrder - b.sortOrder);

  return (
    <div>
      <AdminPageHeader
        title={ru.admin.branches.title}
        lead={ru.admin.branches.lead(branches.data?.length ?? 0)}
        actions={
          <Link to="/admin/branches/new" className="btn btn-primary btn-sm">
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {ru.admin.branches.create}
          </Link>
        }
      />

      <AdminPanel className="overflow-hidden p-0">
        {list.length === 0 ? (
          <AdminEmpty text={ru.admin.branches.empty} />
        ) : (
          <div className="overflow-x-auto">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>{ru.common.title}</th>
                  <th>{ru.common.id}</th>
                  <th>{ru.common.status}</th>
                  <th>{ru.admin.dashboard.nodes}</th>
                  <th>{ru.common.level}</th>
                  <th>{ru.admin.branches.sortHint}</th>
                  <th className="text-right">{ru.common.actions}</th>
                </tr>
              </thead>
              <tbody>
                {list.map((branch) => (
                  <tr key={branch.id}>
                    <td>
                      <div className="flex items-center gap-2.5">
                        <span
                          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border"
                          style={{
                            borderColor: withAlpha(branch.color, 0.3),
                            background: withAlpha(branch.color, 0.08),
                            color: branch.color,
                          }}
                        >
                          <BranchIcon name={branch.icon} className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <p className="font-semibold text-parchment">{branch.title}</p>
                          <p className="max-w-[280px] truncate text-[11px] text-faint">{branch.description}</p>
                        </div>
                      </div>
                    </td>
                    <td><code className="font-mono text-[11px] text-brass">{branch.id}</code></td>
                    <td><StatusBadge status={branch.status} /></td>
                    <td className="font-mono text-xs">{counts.get(branch.id) ?? 0}</td>
                    <td className="font-mono text-xs">{branch.requiredLevel}</td>
                    <td className="font-mono text-xs">{branch.sortOrder}</td>
                    <td>
                      <div className="flex items-center justify-end gap-1">
                        <Link
                          to={`/admin/branches/${encodeURIComponent(branch.id)}`}
                          className="btn btn-ghost btn-sm"
                          aria-label={`${ru.common.edit}: ${branch.title}`}
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          {ru.common.edit}
                        </Link>
                        <button
                          type="button"
                          onClick={() => handleDelete(branch)}
                          disabled={remove.isPending && remove.variables === branch.id}
                          className="btn btn-ghost btn-sm text-bad hover:bg-bad/10"
                          aria-label={`${ru.common.delete}: ${branch.title}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminPanel>
    </div>
  );
}
