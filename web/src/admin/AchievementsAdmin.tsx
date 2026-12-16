import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useBeforeUnload } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FilePlus2, Save, Trash2 } from 'lucide-react';
import { ru } from '@/locales/ru';
import {
  adminCreateAchievement,
  adminDeleteAchievement,
  adminUpdateAchievement,
  errorMessage,
} from '@/lib/api';
import type { Achievement, AchievementInput } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';
import { AdminEmpty, AdminError, AdminLoading, AdminPageHeader, AdminPanel, Field } from './AdminUI';
import { confirmLeaveDirty, setDirty } from './dirtyGuard';
import { useAdminAchievements } from './hooks';

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

function emptyAchievement(): AchievementInput {
  return {
    id: '',
    title: '',
    description: '',
    icon: '🏅',
    conditionJson: '{"kind":"nodes","count":1}',
    hidden: 0,
  };
}

function sameAchievementInput(left: AchievementInput, right: AchievementInput): boolean {
  return (
    (left.id ?? '') === (right.id ?? '') &&
    left.title === right.title &&
    (left.description ?? '') === (right.description ?? '') &&
    (left.icon ?? '') === (right.icon ?? '') &&
    left.conditionJson === right.conditionJson &&
    left.hidden === right.hidden
  );
}

function toInput(item: Achievement): AchievementInput {
  return {
    id: item.id,
    title: item.title,
    description: item.description ?? '',
    icon: item.icon ?? '',
    conditionJson: item.conditionJson,
    hidden: item.hidden,
  };
}

/** CRUD достижений: список слева, форма выбранного/нового справа. */
export function AchievementsAdmin() {
  const achievements = useAdminAchievements();
  const queryClient = useQueryClient();
  const pushToast = useAppStore((state) => state.pushToast);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<AchievementInput>(emptyAchievement());
  const [initial, setInitial] = useState<AchievementInput>(emptyAchievement());
  const [error, setError] = useState<string | null>(null);
  const syncedKeyRef = useRef<string | null>(null);

  const selected = useMemo(
    () => (achievements.data ?? []).find((item) => item.id === selectedId) ?? null,
    [achievements.data, selectedId],
  );

  useEffect(() => {
    const key = selected ? selected.id : '__new__';
    if (syncedKeyRef.current === key) return;
    syncedKeyRef.current = key;
    const next = selected ? toInput(selected) : emptyAchievement();
    setForm(next);
    setInitial(next);
  }, [selected]);

  const dirty = useMemo(() => !sameAchievementInput(form, initial), [form, initial]);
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

  const save = useMutation({
    mutationFn: (input: AchievementInput) =>
      selected
        ? adminUpdateAchievement(selected.id, input)
        : adminCreateAchievement(input),
    onSuccess: (_saved, input) => {
      setInitial(input);
      pushToast({ title: ru.toasts.adminSaved, tone: 'success' });
      setSelectedId(input.id ?? null);
      void queryClient.invalidateQueries({ queryKey: ['admin'] });
      void queryClient.invalidateQueries({ queryKey: ['tree'] });
    },
    onError: (mutationError) => {
      setError(errorMessage(mutationError));
      pushToast({ title: ru.toasts.adminError, description: errorMessage(mutationError), tone: 'error' });
    },
  });

  const remove = useMutation({
    mutationFn: (achievementId: string) => adminDeleteAchievement(achievementId),
    onSuccess: () => {
      setSelectedId(null);
      pushToast({ title: ru.toasts.adminDeleted, tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['admin'] });
      void queryClient.invalidateQueries({ queryKey: ['tree'] });
    },
    onError: (mutationError) => {
      pushToast({ title: ru.toasts.adminError, description: errorMessage(mutationError), tone: 'error' });
    },
  });

  if (achievements.isLoading) return <AdminLoading />;
  if (achievements.isError) return <AdminError error={achievements.error} onRetry={() => void achievements.refetch()} />;

  const submit = () => {
    if (!form.title.trim() || !ID_PATTERN.test((form.id ?? '').trim())) {
      setError(ru.common.required);
      return;
    }
    try {
      JSON.parse(form.conditionJson);
    } catch {
      setError(ru.admin.achievements.condition);
      return;
    }
    setError(null);
    save.mutate(form);
  };

  return (
    <div>
      <AdminPageHeader title={ru.admin.achievements.title} lead={ru.admin.achievements.lead} />

      <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
        <AdminPanel>
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg text-parchment">{ru.admin.nav.achievements}</h2>
            <button type="button" className="btn btn-sm" onClick={() => setSelectedId(null)}>
              <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
              {ru.admin.achievements.create}
            </button>
          </div>
          <div className="mt-4 space-y-1">
            {(achievements.data ?? []).map((achievement: Achievement) => (
              <button
                key={achievement.id}
                type="button"
                onClick={() => setSelectedId(achievement.id)}
                className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm transition-colors ${
                  selectedId === achievement.id
                    ? 'border border-brass/25 bg-brass/8 text-brass'
                    : 'border border-transparent text-muted hover:bg-parchment/5 hover:text-parchment'
                }`}
              >
                <span aria-hidden="true">{achievement.icon ?? '🏅'}</span>
                <span className="min-w-0 flex-1 truncate">{achievement.title}</span>
                {achievement.hidden === 1 ? <span className="font-mono text-[9px] text-faint">?</span> : null}
              </button>
            ))}
            {(achievements.data ?? []).length === 0 ? <AdminEmpty text={ru.admin.achievements.empty} /> : null}
          </div>
        </AdminPanel>

        <AdminPanel>
          <h2 className="font-display text-lg text-parchment">
            {selected ? ru.admin.achievements.edit : ru.admin.achievements.create}
          </h2>

          {error ? (
            <p className="mt-3 rounded-lg border border-bad/30 bg-bad/8 px-3 py-2 text-xs text-bad" role="alert">{error}</p>
          ) : null}

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Field label={ru.common.id} required={!selected} htmlFor="ach-id">
              <input
                id="ach-id"
                className="input"
                value={form.id ?? ''}
                disabled={Boolean(selected)}
                onChange={(event) => setForm({ ...form, id: event.target.value })}
              />
            </Field>
            <Field label={ru.common.title} required htmlFor="ach-title">
              <input
                id="ach-title"
                className="input"
                value={form.title}
                onChange={(event) => setForm({ ...form, title: event.target.value })}
              />
            </Field>
          </div>

          <div className="mt-3 field">
            <label className="label" htmlFor="ach-desc">{ru.common.description}</label>
            <textarea
              id="ach-desc"
              className="input min-h-[72px] py-2"
              value={form.description ?? ''}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
            />
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label={ru.admin.achievements.icon} hint={ru.admin.achievements.iconHint} htmlFor="ach-icon">
              <input
                id="ach-icon"
                className="input"
                value={form.icon ?? ''}
                onChange={(event) => setForm({ ...form, icon: event.target.value })}
              />
            </Field>
            <Field label={ru.admin.achievements.condition} htmlFor="ach-condition">
              <input
                id="ach-condition"
                className="input font-mono text-xs"
                value={form.conditionJson}
                onChange={(event) => setForm({ ...form, conditionJson: event.target.value })}
              />
            </Field>
          </div>

          <label className="mt-3 flex items-center gap-2 text-xs text-muted">
            <input
              type="checkbox"
              checked={form.hidden === 1}
              onChange={(event) => setForm({ ...form, hidden: event.target.checked ? 1 : 0 })}
            />
            {ru.admin.achievements.hidden}
          </label>

          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary btn-sm" disabled={save.isPending} onClick={submit}>
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              {ru.common.save}
            </button>
            {selected ? (
              <button
                type="button"
                className="btn btn-sm border-bad/30 text-bad"
                onClick={() => {
                  if (window.confirm(ru.admin.achievements.deleteConfirm(selected.title))) {
                    remove.mutate(selected.id);
                  }
                }}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                {ru.common.delete}
              </button>
            ) : null}
            <Link to="/admin" className="btn btn-ghost btn-sm" onClick={guardLeave}>{ru.common.back}</Link>
          </div>
        </AdminPanel>
      </div>
    </div>
  );
}
