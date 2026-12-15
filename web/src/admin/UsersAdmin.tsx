import { useEffect, useState } from 'react';
import {
  Ban,
  Check,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  ShieldOff,
  Trash2,
  UserX,
} from 'lucide-react';
import { ru } from '@/locales/ru';
import { errorMessage, type AdminUserListItem, type AdminUsersListParams } from '@/lib/api';
import { formatDate, formatDateTime, formatNumber } from '@/lib/format';
import { useAppStore } from '@/store/useAppStore';
import { useAuthStore } from '@/store/useAuthStore';
import { AdminEmpty, AdminError, AdminLoading, AdminPageHeader, AdminPanel, Field } from './AdminUI';
import {
  useAdminBlockUser,
  useAdminDeleteUser,
  useAdminPatchUser,
  useAdminResetUserProgress,
  useAdminRestoreUser,
  useAdminRevokeUserSessions,
  useAdminUnblockUser,
  useAdminUserDetail,
  useAdminUsers,
} from './hooks';

const PAGE_LIMIT = 20;

type StatusFilter = NonNullable<AdminUsersListParams['status']>;
type SortField = NonNullable<AdminUsersListParams['sort']>;

function statusLabel(item: Pick<AdminUserListItem, 'deletedAt' | 'blockedAt'>): string {
  if (item.deletedAt) return ru.admin.users.statusDeleted;
  if (item.blockedAt) return ru.admin.users.statusBlocked;
  return ru.admin.users.statusActive;
}

export function UsersAdmin() {
  const pushToast = useAppStore((state) => state.pushToast);
  const currentUserId = useAuthStore((state) => state.user?.id);
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<StatusFilter>('active');
  const [sort, setSort] = useState<SortField>('login');
  const [order, setOrder] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Debounce поиска 300 мс — на уровне компонента, хук получает готовые params.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const users = useAdminUsers({ query: query || undefined, status, sort, order, page, limit: PAGE_LIMIT });
  const detail = useAdminUserDetail(selectedId);
  const patchUser = useAdminPatchUser();
  const blockUser = useAdminBlockUser();
  const unblockUser = useAdminUnblockUser();
  const deleteUser = useAdminDeleteUser();
  const restoreUser = useAdminRestoreUser();
  const resetProgress = useAdminResetUserProgress();
  const revokeSessions = useAdminRevokeUserSessions();

  const [aliasValue, setAliasValue] = useState('');
  const [noteValue, setNoteValue] = useState('');
  const [confirmLogin, setConfirmLogin] = useState('');

  const detailUser = detail.data?.user;
  const isSelf = Boolean(detailUser && currentUserId && detailUser.id === currentUserId);
  useEffect(() => {
    if (!detailUser) return;
    setAliasValue(detailUser.adminAlias ?? '');
    setNoteValue(detailUser.adminNote ?? '');
    setConfirmLogin('');
  }, [detailUser?.id, detailUser?.adminAlias, detailUser?.adminNote]);

  const notifyError = (error: unknown) => {
    pushToast({ title: ru.toasts.adminError, description: errorMessage(error), tone: 'error' });
  };
  const notifyDone = () => {
    pushToast({ title: ru.admin.users.actionDone, tone: 'success' });
  };

  if (users.isLoading) return <AdminLoading />;
  if (users.isError) return <AdminError error={users.error} onRetry={() => void users.refetch()} />;

  const items = users.data?.items ?? [];
  const total = users.data?.total ?? 0;
  const shownFrom = total === 0 ? 0 : (page - 1) * PAGE_LIMIT + 1;
  const shownTo = Math.min(total, page * PAGE_LIMIT);
  const canPrev = page > 1;
  const canNext = page * PAGE_LIMIT < total;
  const progress = detail.data?.progress;

  return (
    <div>
      <AdminPageHeader title={ru.admin.users.title} lead={ru.admin.users.lead} />

      <AdminPanel>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1">
            <Field label={ru.admin.users.colLogin} htmlFor="users-search">
              <input
                id="users-search"
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder={ru.admin.users.searchPlaceholder}
                className="input h-10"
              />
            </Field>
          </div>
          <Field label={ru.admin.users.colStatus} htmlFor="users-status">
            <select
              id="users-status"
              className="input h-10"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as StatusFilter);
                setPage(1);
              }}
            >
              <option value="active">{ru.admin.users.statusAllActive}</option>
              <option value="blocked">{ru.admin.users.statusBlockedOnly}</option>
              <option value="deleted">{ru.admin.users.statusDeletedOnly}</option>
              <option value="all">{ru.admin.users.statusAll}</option>
            </select>
          </Field>
          <Field label={ru.admin.users.sortLabel} htmlFor="users-sort">
            <select
              id="users-sort"
              className="input h-10"
              value={sort}
              onChange={(event) => {
                setSort(event.target.value as SortField);
                setPage(1);
              }}
            >
              <option value="login">{ru.admin.users.sortLogin}</option>
              <option value="createdAt">{ru.admin.users.sortCreated}</option>
              <option value="lastLoginAt">{ru.admin.users.sortLastLogin}</option>
              <option value="xp">{ru.admin.users.sortXp}</option>
              <option value="completedCount">{ru.admin.users.sortCompleted}</option>
            </select>
          </Field>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setOrder((current) => (current === 'asc' ? 'desc' : 'asc'));
              setPage(1);
            }}
          >
            {order === 'asc' ? ru.admin.users.orderAsc : ru.admin.users.orderDesc}
          </button>
        </div>

        {items.length === 0 ? (
          <AdminEmpty text={ru.admin.users.empty} />
        ) : (
          <div className="overflow-x-auto">
            <table className="settings-table min-w-[980px]">
              <thead>
                <tr>
                  <th>{ru.admin.users.colLogin}</th>
                  <th>{ru.admin.users.colAlias}</th>
                  <th>{ru.admin.users.colStatus}</th>
                  <th>{ru.admin.users.colXp}</th>
                  <th>{ru.admin.users.colLevel}</th>
                  <th>{ru.admin.users.colCompleted}</th>
                  <th>{ru.admin.users.colAttempts}</th>
                  <th>{ru.admin.users.colSessions}</th>
                  <th>{ru.admin.users.colLastLogin}</th>
                  <th>{ru.admin.users.colLastActivity}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr
                    key={item.id}
                    onClick={() => setSelectedId(item.id)}
                    style={{ cursor: 'pointer', background: item.id === selectedId ? 'var(--ds-surface-2)' : undefined }}
                  >
                    <td>
                      <button
                        type="button"
                        className="text-left font-medium text-parchment hover:text-brass focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brass"
                        onClick={(event) => {
                          event.stopPropagation();
                          setSelectedId(item.id);
                        }}
                        aria-label={`${ru.admin.users.detailTitle}: ${item.login}`}
                      >
                        {item.login}
                      </button>
                    </td>
                    <td>{item.adminAlias ?? '—'}</td>
                    <td>
                      <span className="chip">{statusLabel(item)}</span>
                    </td>
                    <td className="num">{formatNumber(item.xp)}</td>
                    <td className="num">{item.level}</td>
                    <td className="num">{item.completedCount}</td>
                    <td className="num">{item.attemptsCount}</td>
                    <td className="num">{item.activeSessionsCount}</td>
                    <td className="num">{formatDateTime(item.lastLoginAt)}</td>
                    <td className="num">{formatDate(item.lastActivityDay)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="mt-4 flex items-center justify-between">
          <span className="meta">
            {ru.admin.users.showing(total === 0 ? 0 : `${shownFrom}–${shownTo}`, total)}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={!canPrev}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              {ru.admin.users.prevPage}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={!canNext}
              onClick={() => setPage((current) => current + 1)}
            >
              {ru.admin.users.nextPage}
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </AdminPanel>

      {selectedId ? (
        <AdminPanel className="mt-4">
          {detail.isLoading ? (
            <AdminLoading />
          ) : detail.isError || !detail.data || !detailUser ? (
            <AdminError error={detail.error ?? new Error(ru.errors.notFound)} onRetry={() => void detail.refetch()} />
          ) : (
            <>
              <h2 className="font-display text-xl text-parchment">
                {ru.admin.users.detailTitle}: {detailUser.login}
              </h2>
              <p className="meta mt-2">
                {ru.profile.accountRole}: {detailUser.role === 'admin' ? ru.profile.roleAdmin : ru.profile.roleUser}
                {' · '}
                {ru.profile.registeredAt}: {formatDateTime(detailUser.createdAt)}
                {' · '}
                {ru.admin.users.colLastLogin}: {formatDateTime(detailUser.lastLoginAt)}
              </p>

              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                <p className="meta">
                  XP: {formatNumber(detail.data.stats.xp)} · {ru.profile.level}: {detail.data.stats.level} (
                  {ru.level.toNext(formatNumber(detail.data.stats.xpToNextLevel))})
                </p>
                <p className="meta">
                  {ru.profile.nodesDone}: {detail.data.stats.completedCount} / {detail.data.stats.nodesTotal}
                </p>
                <p className="meta">
                  {ru.profile.attemptsCount}: {detail.data.stats.attemptsCount} · {ru.profile.averageScore}:{' '}
                  {detail.data.stats.averageScore === null ? '—' : detail.data.stats.averageScore}
                </p>
                <p className="meta">
                  {ru.admin.users.activityDays(detail.data.stats.activeDays)} ·{' '}
                  {ru.admin.users.colLastActivity}: {formatDate(detail.data.stats.lastActivityDay)}
                </p>
              </div>

              <form
                className="mt-5 space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  patchUser.mutate(
                    { id: detailUser.id, adminAlias: aliasValue, adminNote: noteValue },
                    {
                      onSuccess: () => pushToast({ title: ru.common.saved, tone: 'success' }),
                      onError: notifyError,
                    },
                  );
                }}
              >
                <Field label={ru.admin.users.aliasLabel} htmlFor="user-alias">
                  <input
                    id="user-alias"
                    type="text"
                    value={aliasValue}
                    onChange={(event) => setAliasValue(event.target.value)}
                    className="input h-10"
                    maxLength={64}
                  />
                </Field>
                <Field label={ru.admin.users.noteLabel} htmlFor="user-note">
                  <textarea
                    id="user-note"
                    value={noteValue}
                    onChange={(event) => setNoteValue(event.target.value)}
                    className="textarea"
                    rows={4}
                    maxLength={2000}
                  />
                </Field>
                <button type="submit" className="btn btn-primary" disabled={patchUser.isPending}>
                  <Check className="h-4 w-4" aria-hidden="true" />
                  {ru.admin.users.saveFields}
                </button>
              </form>

              {progress ? (
                <details className="mt-5">
                  <summary className="cursor-pointer text-sm text-parchment">
                    {ru.admin.users.progressTitle}: {ru.admin.users.progressNodes} {progress.completedNodes.length} ·{' '}
                    {ru.admin.users.progressQuizzes} {Object.keys(progress.quizPassed).length} ·{' '}
                    {ru.admin.users.progressNotes} {Object.keys(progress.notes).length}
                  </summary>
                  <pre className="mt-3 max-h-80 overflow-auto rounded-lg bg-ink-950 p-3 font-mono text-[10px] leading-4 text-muted">
                    {JSON.stringify(progress, null, 2)}
                  </pre>
                </details>
              ) : null}

              <div className="mt-5">
                <h3 className="text-sm font-semibold text-parchment">{ru.admin.users.attemptsTitle}</h3>
                {detail.data.attempts.length === 0 ? (
                  <p className="meta mt-2">{ru.admin.users.noAttempts}</p>
                ) : (
                  <ul className="mt-2 space-y-1">
                    {detail.data.attempts.slice(0, 10).map((attempt) => (
                      <li key={attempt.id} className="meta">
                        {attempt.nodeId} · {attempt.score} ·{' '}
                        {attempt.passed ? ru.admin.users.attemptPassed : ru.admin.users.attemptFailed} ·{' '}
                        {formatDateTime(attempt.createdAt)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="mt-5">
                <h3 className="text-sm font-semibold text-parchment">{ru.admin.users.activityTitle}</h3>
                <p className="meta mt-2">{ru.admin.users.activityDays(detail.data.activity.length)}</p>
                <ul className="mt-1 space-y-1">
                  {[...detail.data.activity].reverse().slice(0, 7).map((row) => (
                    <li key={row.day} className="meta">
                      {formatDate(row.day)} · XP {row.xpGained} · {ru.admin.users.progressNodes.toLowerCase()}:{' '}
                      {row.nodesCompleted}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 flex flex-wrap gap-2">
                {detailUser.deletedAt ? (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={restoreUser.isPending}
                    onClick={() =>
                      restoreUser.mutate(detailUser.id, { onSuccess: notifyDone, onError: notifyError })
                    }
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    {ru.admin.users.restore}
                  </button>
                ) : detailUser.blockedAt ? (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={unblockUser.isPending}
                    onClick={() =>
                      unblockUser.mutate(detailUser.id, { onSuccess: notifyDone, onError: notifyError })
                    }
                  >
                    <Check className="h-4 w-4" aria-hidden="true" />
                    {ru.admin.users.unblock}
                  </button>
                ) : isSelf ? null : (
                  <button
                    type="button"
                    className="btn btn-secondary border-bad/30 text-bad"
                    disabled={blockUser.isPending}
                    onClick={() => {
                      if (!window.confirm(ru.admin.users.blockConfirm)) return;
                      blockUser.mutate(detailUser.id, { onSuccess: notifyDone, onError: notifyError });
                    }}
                  >
                    <Ban className="h-4 w-4" aria-hidden="true" />
                    {ru.admin.users.block}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={resetProgress.isPending}
                  onClick={() => {
                    if (!window.confirm(ru.admin.users.resetConfirm)) return;
                    resetProgress.mutate(detailUser.id, { onSuccess: notifyDone, onError: notifyError });
                  }}
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  {ru.admin.users.resetProgress}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={revokeSessions.isPending}
                  onClick={() => {
                    if (!window.confirm(ru.admin.users.revokeConfirm)) return;
                    revokeSessions.mutate(detailUser.id, { onSuccess: notifyDone, onError: notifyError });
                  }}
                >
                  <ShieldOff className="h-4 w-4" aria-hidden="true" />
                  {ru.admin.users.revokeSessions}
                </button>
              </div>

              {!detailUser.deletedAt && !isSelf ? (
                <form
                  className="mt-5 flex flex-wrap items-end gap-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    deleteUser.mutate(
                      { id: detailUser.id, confirmLogin },
                      {
                        onSuccess: () => {
                          notifyDone();
                          setSelectedId(null);
                          setConfirmLogin('');
                        },
                        onError: notifyError,
                      },
                    );
                  }}
                >
                  <div className="min-w-56 flex-1">
                    <Field label={ru.admin.users.deleteConfirmLabel} hint={ru.admin.users.deleteConfirmHint} htmlFor="user-delete-confirm">
                      <input
                        id="user-delete-confirm"
                        type="text"
                        value={confirmLogin}
                        onChange={(event) => setConfirmLogin(event.target.value)}
                        className="input h-10"
                        autoComplete="off"
                      />
                    </Field>
                  </div>
                  <button
                    type="submit"
                    className="btn border-bad/30 text-bad"
                    disabled={confirmLogin !== detailUser.login || deleteUser.isPending}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    {ru.admin.users.deleteAction}
                  </button>
                </form>
              ) : null}

              <p className="meta mt-4 flex items-center gap-2">
                <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                {statusLabel(detailUser)}
              </p>
            </>
          )}
        </AdminPanel>
      ) : null}
    </div>
  );
}
