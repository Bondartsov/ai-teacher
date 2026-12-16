import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useBeforeUnload, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Save, Trash2 } from 'lucide-react';
import { ru } from '@/locales/ru';
import { adminCreateBranch, adminDeleteBranch, adminUpdateBranch, errorMessage } from '@/lib/api';
import type { Branch, BranchInput, BranchStatus, TreeResponse } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';
import { AdminError, AdminLoading, AdminPageHeader, AdminPanel, Field } from './AdminUI';
import { confirmLeaveDirty, setDirty } from './dirtyGuard';
import { ADMIN_KEYS, useAdminBranches, useAdminNodes } from './hooks';

const HEX = /^#[0-9a-f]{6}$/i;
const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

function emptyBranch(sortOrder: number): BranchInput {
  return {
    id: '',
    title: '',
    icon: 'sparkles',
    color: '#e8b15c',
    description: '',
    positionX: 0,
    positionY: 0,
    requiredLevel: 1,
    status: 'draft',
    sortOrder,
  };
}

function toInput(branch: Branch): BranchInput {
  return {
    id: branch.id,
    title: branch.title,
    icon: branch.icon,
    color: branch.color,
    description: branch.description ?? '',
    positionX: branch.positionX,
    positionY: branch.positionY,
    requiredLevel: branch.requiredLevel,
    status: branch.status,
    sortOrder: branch.sortOrder,
  };
}

function sameBranchInput(left: BranchInput, right: BranchInput): boolean {
  return (
    (left.id ?? '') === (right.id ?? '') &&
    left.title === right.title &&
    left.icon === right.icon &&
    left.color === right.color &&
    left.description === right.description &&
    left.positionX === right.positionX &&
    left.positionY === right.positionY &&
    left.requiredLevel === right.requiredLevel &&
    left.status === right.status &&
    left.sortOrder === right.sortOrder
  );
}

export function BranchEditor() {
  const { id } = useParams<{ id: string }>();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const pushToast = useAppStore((state) => state.pushToast);
  const branches = useAdminBranches();
  const nodes = useAdminNodes();
  const [form, setForm] = useState<BranchInput>(emptyBranch(0));
  const [initial, setInitial] = useState<BranchInput>(emptyBranch(0));
  const [error, setError] = useState<string | null>(null);
  const syncedKeyRef = useRef<string | null>(null);

  const existing = useMemo(
    () => (isNew ? null : (branches.data ?? []).find((branch) => branch.id === id) ?? null),
    [branches.data, id, isNew],
  );

  // Форма инициализируется один раз на id (или на новый черновик) и не
  // перезаписывается фоновым refetch списка — ввод пользователя сохраняется.
  useEffect(() => {
    if (!isNew) {
      if (!existing || syncedKeyRef.current === existing.id) return;
      const next = toInput(existing);
      setForm(next);
      setInitial(next);
      syncedKeyRef.current = existing.id;
      return;
    }
    if (!branches.data || syncedKeyRef.current === '__new__') return;
    const blank = emptyBranch(branches.data.length + 1);
    setForm(blank);
    setInitial(blank);
    syncedKeyRef.current = '__new__';
  }, [existing, isNew, branches.data]);

  const dirty = useMemo(() => !sameBranchInput(form, initial), [form, initial]);
  useEffect(() => {
    setDirty(dirty);
    return () => setDirty(false);
  }, [dirty]);
  const handleBeforeUnload = useCallback(
    (event: BeforeUnloadEvent) => {
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = '';
    },
    [dirty],
  );
  useBeforeUnload(handleBeforeUnload);
  const guardLeave = (event: { preventDefault: () => void }) => {
    if (!confirmLeaveDirty(ru.admin.nodes.unsavedLeave)) event.preventDefault();
  };

  const set = <K extends keyof BranchInput>(key: K, value: BranchInput[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setError(null);
  };

  const save = useMutation({
    mutationFn: (input: BranchInput) =>
      isNew ? adminCreateBranch(input) : adminUpdateBranch(existing?.id ?? (id as string), input),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: ADMIN_KEYS.branches });
      const previous = queryClient.getQueryData<Branch[]>(ADMIN_KEYS.branches);
      const treePrevious = queryClient.getQueryData<TreeResponse>(ADMIN_KEYS.tree);
      const now = new Date().toISOString();
      const optimistic: Branch = {
        id: input.id || existing?.id || `temp-${Date.now()}`,
        title: input.title,
        icon: input.icon,
        color: input.color,
        description: input.description,
        positionX: input.positionX,
        positionY: input.positionY,
        requiredLevel: input.requiredLevel,
        status: input.status,
        sortOrder: input.sortOrder,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      queryClient.setQueryData<Branch[]>(ADMIN_KEYS.branches, (old) => {
        const list = old ?? [];
        return list.some((branch) => branch.id === optimistic.id)
          ? list.map((branch) => (branch.id === optimistic.id ? optimistic : branch))
          : [...list, optimistic];
      });
      queryClient.setQueryData<TreeResponse>(ADMIN_KEYS.tree, (old) => {
        if (!old) return old;
        const exists = old.branches.some((branch) => branch.id === optimistic.id);
        return {
          ...old,
          branches: exists
            ? old.branches.map((branch) => (branch.id === optimistic.id ? optimistic : branch))
            : [...old.branches, optimistic],
        };
      });
      return { previous, treePrevious };
    },
    onError: (mutationError, _input, context) => {
      if (context?.previous) queryClient.setQueryData(ADMIN_KEYS.branches, context.previous);
      if (context?.treePrevious) queryClient.setQueryData(ADMIN_KEYS.tree, context.treePrevious);
      setError(errorMessage(mutationError));
      pushToast({ title: ru.toasts.adminError, description: errorMessage(mutationError), tone: 'error' });
    },
    onSuccess: (saved) => {
      queryClient.setQueryData<Branch[]>(ADMIN_KEYS.branches, (old) => {
        const list = (old ?? []).filter((branch) => !branch.id.startsWith('temp-') && branch.id !== saved.id);
        return [...list, saved];
      });
      pushToast({ title: ru.toasts.adminSaved, tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['tree'] });
      navigate('/admin/branches');
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.branches });
    },
  });

  const remove = useMutation({
    mutationFn: () => adminDeleteBranch(existing?.id ?? (id as string)),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ADMIN_KEYS.branches });
      const previous = queryClient.getQueryData<Branch[]>(ADMIN_KEYS.branches);
      queryClient.setQueryData<Branch[]>(ADMIN_KEYS.branches, (old) =>
        (old ?? []).filter((branch) => branch.id !== (existing?.id ?? id)),
      );
      return { previous };
    },
    onError: (mutationError, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(ADMIN_KEYS.branches, context.previous);
      pushToast({ title: ru.toasts.adminError, description: errorMessage(mutationError), tone: 'error' });
    },
    onSuccess: () => {
      pushToast({ title: ru.toasts.adminDeleted, tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['tree'] });
      navigate('/admin/branches');
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ADMIN_KEYS.branches });
    },
  });

  const submit = (status?: BranchStatus) => {
    const nextStatus = status ?? form.status;
    const title = form.title.trim();
    const branchId = (form.id ?? '').trim();
    if (!title) {
      setError(ru.common.required);
      return;
    }
    if (isNew && !ID_PATTERN.test(branchId)) {
      setError(ru.admin.branches.idHint);
      return;
    }
    if (!HEX.test(form.color)) {
      setError(ru.admin.branches.colorHint);
      return;
    }
    save.mutate({ ...form, title, id: isNew ? branchId : existing?.id, status: nextStatus });
  };

  if (!isNew && branches.isLoading) return <AdminLoading />;
  if (!isNew && branches.isError) return <AdminError error={branches.error} onRetry={() => void branches.refetch()} />;
  if (!isNew && !existing && !branches.isLoading) {
    return (
      <div>
        <AdminPageHeader title={ru.admin.branches.edit} />
        <AdminPanel>
          <p className="text-sm text-muted">{ru.errors.notFound}</p>
          <Link to="/admin/branches" className="btn btn-sm mt-4" onClick={guardLeave}>
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            {ru.admin.nav.branches}
          </Link>
        </AdminPanel>
      </div>
    );
  }

  return (
    <div>
      <AdminPageHeader
        title={isNew ? ru.admin.branches.create : ru.admin.branches.edit}
        lead={ru.admin.branches.lead(branches.data?.length ?? 0)}
        actions={
          <>
            <Link to="/admin/branches" className="btn btn-ghost btn-sm" onClick={guardLeave}>
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              {ru.common.back}
            </Link>
            <button type="button" onClick={() => submit()} className="btn btn-primary btn-sm" disabled={save.isPending}>
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              {save.isPending ? ru.common.saving : ru.common.save}
            </button>
          </>
        }
      />

      {error ? (
        <div className="mb-4 rounded-xl border border-bad/30 bg-bad/8 px-4 py-2.5 text-sm text-bad" role="alert">
          {error}
        </div>
      ) : null}

      <form
        className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <AdminPanel className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={ru.common.title} required htmlFor="branch-title">
              <input
                id="branch-title"
                value={form.title}
                onChange={(event) => set('title', event.target.value)}
                className="input"
                required
              />
            </Field>
            <Field label={ru.common.id} hint={ru.admin.branches.idHint} required htmlFor="branch-id">
              <input
                id="branch-id"
                value={form.id ?? ''}
                onChange={(event) => set('id', event.target.value)}
                className="input font-mono text-xs"
                disabled={!isNew}
                required
              />
            </Field>
          </div>

          <Field label={ru.common.description} htmlFor="branch-description">
            <textarea
              id="branch-description"
              value={form.description}
              onChange={(event) => set('description', event.target.value)}
              className="textarea"
              rows={3}
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={ru.admin.branches.iconLabel} hint={ru.admin.branches.iconHint} htmlFor="branch-icon">
              <input
                id="branch-icon"
                value={form.icon}
                onChange={(event) => set('icon', event.target.value)}
                className="input font-mono text-xs"
              />
            </Field>
            <Field label={ru.admin.branches.colorLabel} hint={ru.admin.branches.colorHint} htmlFor="branch-color">
              <div className="flex gap-2">
                <input
                  id="branch-color"
                  type="color"
                  value={HEX.test(form.color) ? form.color : '#e8b15c'}
                  onChange={(event) => set('color', event.target.value)}
                  className="h-[38px] w-12 cursor-pointer rounded-lg border border-[color:var(--line-strong)] bg-ink-900 p-1"
                />
                <input
                  value={form.color}
                  onChange={(event) => set('color', event.target.value)}
                  className="input font-mono text-xs"
                  aria-label={ru.admin.branches.hexLabel}
                />
              </div>
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={ru.common.status} htmlFor="branch-status">
              <select
                id="branch-status"
                value={form.status}
                onChange={(event) => set('status', event.target.value as BranchStatus)}
                className="select"
              >
                <option value="draft">{ru.status.draft}</option>
                <option value="published">{ru.status.published}</option>
                <option value="soon">{ru.status.soon}</option>
              </select>
            </Field>
            <Field label={ru.common.level} htmlFor="branch-level">
              <input
                id="branch-level"
                type="number"
                min={1}
                value={form.requiredLevel}
                onChange={(event) => set('requiredLevel', Number(event.target.value))}
                className="input"
              />
            </Field>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn btn-primary" disabled={save.isPending}>
              <Save className="h-4 w-4" aria-hidden="true" />
              {save.isPending ? ru.common.saving : ru.common.save}
            </button>
            <Link to="/admin/branches" className="btn" onClick={guardLeave}>
              {ru.common.cancel}
            </Link>
            {!isNew ? (
              <button
                type="button"
                onClick={() => {
                  if (!existing) return;
                  const nodeCount = (nodes.data ?? []).filter(
                    (node) => node.branchId === (existing.id ?? id),
                  ).length;
                  const message = nodeCount > 0
                    ? `${ru.admin.branches.deleteConfirm(existing.title)}\n\n${ru.admin.branches.deleteHasNodes(nodeCount)}`
                    : ru.admin.branches.deleteConfirm(existing.title);
                  if (window.confirm(message)) remove.mutate();
                }}
                disabled={remove.isPending}
                className="btn btn-danger ml-auto"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                {ru.common.delete}
              </button>
            ) : null}
          </div>
        </AdminPanel>

        <div className="space-y-4">
          <AdminPanel>
            <h2 className="font-display text-lg text-parchment">{ru.common.position}</h2>
            <p className="mt-1 text-xs text-muted">{ru.admin.nodes.dragStub}</p>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <Field label="X" htmlFor="branch-x">
                <input
                  id="branch-x"
                  type="number"
                  value={form.positionX}
                  onChange={(event) => set('positionX', Number(event.target.value))}
                  className="input"
                />
              </Field>
              <Field label="Y" htmlFor="branch-y">
                <input
                  id="branch-y"
                  type="number"
                  value={form.positionY}
                  onChange={(event) => set('positionY', Number(event.target.value))}
                  className="input"
                />
              </Field>
            </div>
            <div className="mt-3">
              <Field label={ru.admin.branches.orderLabel} hint={ru.admin.branches.sortHint} htmlFor="branch-sort">
                <input
                  id="branch-sort"
                  type="number"
                  value={form.sortOrder}
                  onChange={(event) => set('sortOrder', Number(event.target.value))}
                  className="input"
                />
              </Field>
            </div>
          </AdminPanel>

          <AdminPanel>
            <h2 className="font-display text-lg text-parchment">{ru.common.preview}</h2>
            <div
              className="mt-3 rounded-xl border p-4"
              style={{
                borderColor: HEX.test(form.color) ? `${form.color}55` : 'var(--line)',
                background: `linear-gradient(150deg, ${HEX.test(form.color) ? `${form.color}18` : 'transparent'}, rgb(var(--ink-900) / 0.8))`,
              }}
            >
              <span className="font-mono text-[9px] uppercase tracking-[0.16em] text-faint">{ru.branch.nodeCount(0)}</span>
              <p className="mt-1 font-display text-xl text-parchment">{form.title || ru.common.title}</p>
              <p className="mt-1 text-xs leading-5 text-muted">{form.description || ru.common.description}</p>
            </div>
          </AdminPanel>
        </div>
      </form>
    </div>
  );
}
