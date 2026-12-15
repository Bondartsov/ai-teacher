import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, FilePlus2, FileText, GripVertical, Search, Trash2, Waypoints } from 'lucide-react';
import { ru } from '@/locales/ru';
import { adminDeleteNode, adminReorderNodes, errorMessage } from '@/lib/api';
import type { NodeDetail, NodeStatus, ReorderNodesInput } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';
import { AdminEmpty, AdminError, AdminLoading, AdminPageHeader, AdminPanel, StatusBadge } from './AdminUI';
import { ADMIN_KEYS, useAdminBranches, useAdminNodes } from './hooks';

interface DropTarget {
  id: string;
  after: boolean;
}

/** Перемещает id в новую позицию, не меняя исходный массив. */
function moveId(order: string[], sourceId: string, targetId: string, after: boolean): string[] {
  if (sourceId === targetId) return order;
  const rest = order.filter((id) => id !== sourceId);
  const targetIndex = rest.indexOf(targetId);
  if (targetIndex < 0) return order;
  rest.splice(after ? targetIndex + 1 : targetIndex, 0, sourceId);
  return rest;
}

/** Таблица узлов с фильтрами, drag-and-drop и перенумерацией ID. */
export function NodesAdmin() {
  // Фраза уходит на сервер с задержкой, чтобы не бить запросом на каждую букву.
  const [searchTerm, setSearchTerm] = useState('');
  const nodes = useAdminNodes(searchTerm);
  const branches = useAdminBranches();
  const queryClient = useQueryClient();
  const pushToast = useAppStore((state) => state.pushToast);
  const [branchFilter, setBranchFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [onlyEmpty, setOnlyEmpty] = useState(false);
  const [query, setQuery] = useState('');
  const [renameIds, setRenameIds] = useState(true);
  const [pendingOrder, setPendingOrder] = useState<string[] | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearchTerm(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const remove = useMutation({
    mutationFn: (id: string) => adminDeleteNode(id),
    onSuccess: () => {
      pushToast({ title: ru.toasts.adminDeleted, tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['admin'] });
      void queryClient.invalidateQueries({ queryKey: ['tree'] });
    },
    onError: (error) => {
      pushToast({ title: ru.toasts.adminError, description: errorMessage(error), tone: 'error' });
    },
  });

  const reorder = useMutation({
    mutationFn: (input: ReorderNodesInput) => adminReorderNodes(input),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: ADMIN_KEYS.nodes });
      const previous = queryClient.getQueryData<NodeDetail[]>(ADMIN_KEYS.nodes);
      const byId = new Map((previous ?? []).map((node) => [node.id, node]));
      const ordered = input.orderedIds
        .map((id) => byId.get(id))
        .filter((node): node is NodeDetail => node !== undefined);
      const moved = new Set(input.orderedIds);
      const untouched = (previous ?? []).filter((node) => !moved.has(node.id));
      queryClient.setQueryData<NodeDetail[]>(ADMIN_KEYS.nodes, [...untouched, ...ordered]);
      return { previous };
    },
    onError: (error, _input, context) => {
      if (context) queryClient.setQueryData(ADMIN_KEYS.nodes, context.previous ?? []);
      setPendingOrder(null);
      setDropTarget(null);
      setDragId(null);
      pushToast({ title: ru.admin.nodes.reorderError, description: errorMessage(error), tone: 'error' });
    },
    onSuccess: (result) => {
      setPendingOrder(null);
      setDropTarget(null);
      setDragId(null);
      pushToast({
        title: ru.admin.nodes.reorderSuccess(Object.keys(result.idMap).length, result.validation.errors),
        tone: result.validation.errors > 0 ? 'info' : 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.nodes });
      void queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.validate });
      void queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.progress });
      // Инвалидируем и публичное дерево, и полное: после reorder изменились ID.
      void queryClient.invalidateQueries({ queryKey: ['tree'] });
    },
  });

  const filtered = useMemo(() => {
    const list = nodes.data ?? [];
    return list.filter((node) => {
      if (branchFilter && node.branchId !== branchFilter) return false;
      if (statusFilter && node.status !== statusFilter) return false;
      if (onlyEmpty && node.contentMd.trim() !== '') return false;
      return true;
    });
  }, [nodes.data, branchFilter, statusFilter, onlyEmpty]);

  // Перетаскивание доступно только для полного списка одной ветви.
  const canReorder =
    branchFilter.length > 0 && !statusFilter && !onlyEmpty && !query && !reorder.isPending;

  const baseOrder = useMemo(() => filtered.map((node) => node.id), [filtered]);
  const currentOrder = pendingOrder ?? baseOrder;
  const orderedNodes = useMemo(() => {
    const byId = new Map((nodes.data ?? []).map((node) => [node.id, node]));
    return currentOrder
      .map((id) => byId.get(id))
      .filter((node): node is NodeDetail => node !== undefined);
  }, [nodes.data, currentOrder]);
  const movedIds = useMemo(() => {
    const moved = new Set<string>();
    baseOrder.forEach((id, index) => {
      if (id !== currentOrder[index]) moved.add(id);
    });
    return moved;
  }, [baseOrder, currentOrder]);

  const resetOrder = () => {
    setPendingOrder(null);
    setDropTarget(null);
    setDragId(null);
  };

  const handleDragStart = (event: DragEvent<HTMLTableRowElement>, id: string) => {
    if (!canReorder) {
      event.preventDefault();
      return;
    }
    setDragId(id);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', id);
  };

  const handleDragOver = (event: DragEvent<HTMLTableRowElement>, targetId: string) => {
    if (!canReorder || !dragId || dragId === targetId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const rect = event.currentTarget.getBoundingClientRect();
    const after = event.clientY >= rect.top + rect.height / 2;
    if (dropTarget?.id === targetId && dropTarget.after === after) return;
    setDropTarget({ id: targetId, after });
    setPendingOrder(moveId(currentOrder, dragId, targetId, after));
  };

  const handleDrop = (event: DragEvent<HTMLTableRowElement>) => {
    event.preventDefault();
    const droppedId = event.dataTransfer.getData('text/plain') || dragId;
    if (canReorder && droppedId && dropTarget) {
      setPendingOrder(moveId(currentOrder, droppedId, dropTarget.id, dropTarget.after));
    }
    setDragId(null);
    setDropTarget(null);
  };

  const handleDragEnd = () => {
    setDragId(null);
    setDropTarget(null);
  };

  const stepMove = (id: string, delta: -1 | 1) => {
    if (!canReorder) return;
    const from = currentOrder.indexOf(id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= currentOrder.length) return;
    const next = [...currentOrder];
    [next[from], next[to]] = [next[to], next[from]];
    setPendingOrder(next);
    setDropTarget(null);
  };

  if (nodes.isLoading) return <AdminLoading />;
  if (nodes.isError) return <AdminError error={nodes.error} onRetry={() => void nodes.refetch()} />;

  const branchTitle = (id: string) => branches.data?.find((branch) => branch.id === id)?.title ?? id;

  return (
    <div>
      <AdminPageHeader
        title={ru.admin.nodes.title}
        lead={ru.admin.nodes.lead}
        actions={
          <>
            <Link to="/admin/texts" className="btn btn-sm">
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              {ru.admin.texts.title}
            </Link>
            <Link to="/admin/nodes/new" className="btn btn-primary btn-sm">
              <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
              {ru.admin.nodes.create}
            </Link>
          </>
        }
      />

      <AdminPanel>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="field">
            <span className="label">{ru.admin.nodes.filterBranch}</span>
            <select
              className="input"
              value={branchFilter}
              onChange={(event) => {
                setBranchFilter(event.target.value);
                resetOrder();
              }}
            >
              <option value="">{ru.common.all}</option>
              {(branches.data ?? []).map((branch) => (
                <option key={branch.id} value={branch.id}>{branch.title}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">{ru.admin.nodes.filterStatus}</span>
            <select
              className="input"
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value);
                resetOrder();
              }}
            >
              <option value="">{ru.common.all}</option>
              <option value="draft">{ru.status.draft}</option>
              <option value="published">{ru.status.published}</option>
              <option value="soon">{ru.status.soon}</option>
            </select>
          </label>
          <label className="field">
            <span className="label">{ru.common.search}</span>
            <span className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" aria-hidden="true" />
              <input
                className="input pl-8"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  resetOrder();
                }}
              />
            </span>
          </label>
          <label className="field flex items-end gap-2 pb-2">
            <input
              type="checkbox"
              checked={onlyEmpty}
              onChange={(event) => {
                setOnlyEmpty(event.target.checked);
                resetOrder();
              }}
              aria-label={ru.admin.nodes.validateBeforePublish}
            />
            <span className="text-xs text-muted">{ru.admin.nodes.content} — {ru.common.empty}</span>
          </label>
        </div>

        {canReorder ? (
          <p className="nodes-reorder__hint mt-4 flex items-center gap-2">
            <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
            {ru.admin.nodes.dragHint}
          </p>
        ) : null}

        {pendingOrder ? (
          <div className="nodes-reorder__panel" role="region" aria-label={ru.admin.nodes.reorderConfirm}>
            <div className="nodes-reorder__panel-title">{ru.admin.nodes.reorderConfirm}</div>
            <label className="nodes-reorder__check">
              <input
                type="checkbox"
                checked={renameIds}
                onChange={(event) => setRenameIds(event.target.checked)}
              />
              <span>{ru.admin.nodes.renameIdsLabel}</span>
            </label>
            <p className="nodes-reorder__warning">{ru.admin.nodes.renameIdsWarning}</p>
            <div className="nodes-reorder__actions">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={resetOrder}
                disabled={reorder.isPending}
              >
                {ru.admin.nodes.cancelReorder}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={reorder.isPending}
                onClick={() =>
                  reorder.mutate({ branchId: branchFilter, orderedIds: pendingOrder, renameIds })
                }
              >
                {ru.admin.nodes.applyReorder}
              </button>
            </div>
          </div>
        ) : null}

        <div className="mt-5 overflow-x-auto">
          <table className="nodes-reorder__table w-full min-w-[760px] text-left text-sm">
            <thead className="font-mono text-[9px] uppercase tracking-wider text-faint">
              <tr>
                <th className="pb-2"><span className="sr-only">{ru.admin.nodes.dragHandle}</span></th>
                <th className="pb-2">{ru.common.id}</th>
                <th className="pb-2">{ru.common.title}</th>
                <th className="pb-2">{ru.admin.nodes.filterBranch}</th>
                <th className="pb-2">{ru.admin.nodes.tier}</th>
                <th className="pb-2">{ru.common.status}</th>
                <th className="pb-2 text-right">{ru.common.actions}</th>
              </tr>
            </thead>
            <tbody>
              {orderedNodes.map((node) => {
                const position = currentOrder.indexOf(node.id);
                const rowClass = [
                  'border-t border-[color:var(--line)] align-middle',
                  canReorder ? 'nodes-reorder-row--draggable' : '',
                  dragId === node.id ? 'nodes-reorder-row--dragging' : '',
                  movedIds.has(node.id) ? 'nodes-reorder-row--moved' : '',
                  dropTarget?.id === node.id
                    ? dropTarget.after
                      ? 'nodes-reorder-row--drop-after'
                      : 'nodes-reorder-row--drop-before'
                    : '',
                ]
                  .filter(Boolean)
                  .join(' ');
                return (
                  <tr
                    key={node.id}
                    className={rowClass}
                    draggable={canReorder}
                    onDragStart={(event) => handleDragStart(event, node.id)}
                    onDragOver={(event) => handleDragOver(event, node.id)}
                    onDrop={handleDrop}
                    onDragEnd={handleDragEnd}
                  >
                    <td className="py-2.5 pr-0">
                      <span
                        className="nodes-reorder__handle"
                        role="img"
                        aria-label={ru.admin.nodes.dragHandle}
                        aria-disabled={!canReorder}
                        title={ru.admin.nodes.dragHandle}
                      >
                        <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    </td>
                    <td className="py-2.5 font-mono text-[11px] text-faint">{node.id}</td>
                    <td className="py-2.5">
                      <Link to={`/admin/nodes/${node.id}`} className="text-parchment hover:text-brass">
                        {node.title}
                      </Link>
                      <span className="ml-2 font-mono text-[9px] text-faint">{node.xp} XP</span>
                    </td>
                    <td className="py-2.5 text-xs text-muted">{branchTitle(node.branchId)}</td>
                    <td className="py-2.5 font-mono text-[11px] text-muted">{node.tier}</td>
                    <td className="py-2.5"><StatusBadge status={node.status as NodeStatus} /></td>
                    <td className="py-2.5 text-right">
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm nodes-reorder__step"
                          onClick={() => stepMove(node.id, -1)}
                          disabled={!canReorder || position <= 0}
                          aria-label={`${ru.admin.nodes.moveUp}: ${node.title}`}
                        >
                          <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm nodes-reorder__step"
                          onClick={() => stepMove(node.id, 1)}
                          disabled={!canReorder || position >= currentOrder.length - 1}
                          aria-label={`${ru.admin.nodes.moveDown}: ${node.title}`}
                        >
                          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => {
                            if (window.confirm(ru.admin.nodes.deleteConfirm(node.title))) remove.mutate(node.id);
                          }}
                          aria-label={`${ru.common.delete}: ${node.title}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {filtered.length === 0 ? <AdminEmpty text={ru.admin.nodes.empty} /> : null}
        </div>

        <p className="mt-4 flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider text-faint">
          <Waypoints className="h-3.5 w-3.5" aria-hidden="true" />
          {ru.admin.nodes.records(filtered.length, nodes.data?.length ?? 0)}
        </p>
      </AdminPanel>
    </div>
  );
}
