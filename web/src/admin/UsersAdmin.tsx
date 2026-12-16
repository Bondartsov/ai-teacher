import { useEffect, useState } from 'react';
import {
  ArrowUpDown,
  Ban,
  Check,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Search,
  ShieldOff,
  Trash2,
  UserX,
  X,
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

function statusTone(item: Pick<AdminUserListItem, 'deletedAt' | 'blockedAt'>): 'active' | 'blocked' | 'deleted' {
  if (item.deletedAt) return 'deleted';
  if (item.blockedAt) return 'blocked';
  return 'active';
}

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
  const stats = detail.data?.stats;
  // Сервер считает passedQuizCount по уникальным сданным узлам; fallback на
  // старый формат прогресса — если поле отсутствует в ответе.
  const passedQuizCount =
    stats && typeof stats.passedQuizCount === 'number' && Number.isFinite(stats.passedQuizCount)
      ? stats.passedQuizCount
      : progress
        ? Object.keys(progress.quizPassed).length
        : 0;
  const activity = stats?.activity ?? detail.data?.activity ?? [];

  return (
    <div className="users-admin">
      <AdminPageHeader title={ru.admin.users.title} lead={ru.admin.users.lead} />

      <div className={`users-workspace${selectedId ? ' has-detail' : ''}`}>
        <AdminPanel className="users-list-panel">
          <div className="users-toolbar">
            <div className="users-toolbar__search">
              <Field label={ru.admin.users.colLogin} htmlFor="users-search">
                <div className="users-search-wrap">
                  <Search className="users-search-icon" aria-hidden="true" />
                  <input
                    id="users-search"
                    type="search"
                    value={searchInput}
                    onChange={(event) => setSearchInput(event.target.value)}
                    placeholder={ru.admin.users.searchPlaceholder}
                    className="input users-search-input h-10"
                  />
                </div>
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
              className="btn btn-secondary users-order-btn"
              title={order === 'asc' ? ru.admin.users.orderAsc : ru.admin.users.orderDesc}
              onClick={() => {
                setOrder((current) => (current === 'asc' ? 'desc' : 'asc'));
                setPage(1);
              }}
            >
              <ArrowUpDown className="h-4 w-4" aria-hidden="true" />
              <span>{order === 'asc' ? ru.admin.users.orderAsc : ru.admin.users.orderDesc}</span>
            </button>
          </div>

          {items.length === 0 ? (
            <AdminEmpty text={ru.admin.users.empty} />
          ) : (
            <div className="users-list">
              <div className="users-list__head" aria-hidden="true">
                <span>{ru.admin.users.colLogin}</span>
                <span>{ru.admin.users.colStatus}</span>
                <span>{ru.admin.users.colXp}</span>
                <span>
                  {ru.admin.users.colCompleted} / {ru.admin.users.colAttempts}
                </span>
                <span>{ru.admin.users.colLastActivity}</span>
                <span />
              </div>
              <div className="users-list__body">
                {items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`users-row${item.id === selectedId ? ' is-selected' : ''}`}
                    aria-pressed={item.id === selectedId}
                    aria-label={`${item.login}${item.adminAlias ? ` (${item.adminAlias})` : ''}, ${statusLabel(item)}, ${formatNumber(item.xp)} XP, ${ru.profile.level} ${item.level}, ${ru.admin.users.colCompleted}: ${item.completedCount}, ${ru.admin.users.colAttempts}: ${item.attemptsCount}, ${ru.admin.users.colLastActivity}: ${formatDate(item.lastActivityDay)}`}
                    onClick={() => setSelectedId(item.id)}
                  >
                    <span className="users-row__identity">
                      <span className="users-row__login">{item.login}</span>
                      <span className="users-row__alias">{item.adminAlias ?? '—'}</span>
                    </span>
                    <span className="users-row__cell users-row__cell--status">
                      <span className="users-row__k">{ru.admin.users.colStatus}</span>
                      <span className={`users-status is-${statusTone(item)}`}>{statusLabel(item)}</span>
                    </span>
                    <span className="users-row__cell users-row__cell--num users-row__cell--level">
                      <span className="users-row__k">{ru.admin.users.colLevel}</span>
                      <span className="num">{item.level}</span>
                      <span className="users-row__sub num">{formatNumber(item.xp)} XP</span>
                    </span>
                    <span className="users-row__cell users-row__cell--num users-row__cell--progress">
                      <span className="users-row__k">
                        {ru.admin.users.colCompleted} / {ru.admin.users.colAttempts}
                      </span>
                      <span className="num">
                        {item.completedCount} / {item.attemptsCount}
                      </span>
                      <span className="users-row__sub">
                        {ru.admin.users.colSessions}: {item.activeSessionsCount}
                      </span>
                    </span>
                    <span className="users-row__cell users-row__cell--activity">
                      <span className="users-row__k">{ru.admin.users.colLastActivity}</span>
                      <span className="num">{formatDate(item.lastActivityDay)}</span>
                      <span className="users-row__sub">
                        {ru.admin.users.colLastLogin}: {formatDateTime(item.lastLoginAt)}
                      </span>
                    </span>
                    <ChevronRight className="users-row__chevron" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="users-pagination">
            <span className="users-pagination__info">
              {ru.admin.users.showing(total === 0 ? 0 : `${shownFrom}–${shownTo}`, total)}
            </span>
            <div className="users-pagination__actions">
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
          <AdminPanel className="users-detail-panel">
            {detail.isLoading ? (
              <AdminLoading />
            ) : detail.isError || !detail.data || !detailUser ? (
              <AdminError error={detail.error ?? new Error(ru.errors.notFound)} onRetry={() => void detail.refetch()} />
            ) : (
              <div className="users-detail">
                <div className="users-detail__head">
                  <div className="users-detail__title-wrap">
                    <p className="eyebrow">{ru.admin.users.title}</p>
                    <h2 className="users-detail__title">
                      {ru.admin.users.detailTitle}: {detailUser.login}
                    </h2>
                    <div className="users-detail__badges">
                      <span className={`users-status is-${statusTone(detailUser)}`}>{statusLabel(detailUser)}</span>
                      <span className="users-badge">
                        {detailUser.role === 'admin' ? ru.profile.roleAdmin : ru.profile.roleUser}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="users-detail__close"
                    onClick={() => setSelectedId(null)}
                    aria-label={ru.common.close}
                    title={ru.common.close}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <p className="users-detail__dates">
                  {ru.profile.accountRole}: {detailUser.role === 'admin' ? ru.profile.roleAdmin : ru.profile.roleUser}
                  {' · '}
                  {ru.profile.registeredAt}: {formatDateTime(detailUser.createdAt)}
                  {' · '}
                  {ru.admin.users.colLastLogin}: {formatDateTime(detailUser.lastLoginAt)}
                </p>

                <div className="users-stats" aria-label={ru.admin.users.statsTitle}>
                  <div className="users-stat">
                    <span className="users-stat__k">{ru.admin.users.colXp}</span>
                    <strong className="users-stat__v">{formatNumber(detail.data.stats.xp)}</strong>
                    <span className="users-stat__sub">
                      {ru.profile.level}: {detail.data.stats.level} (
                      {ru.level.toNext(formatNumber(detail.data.stats.xpToNextLevel))})
                    </span>
                  </div>
                  <div className="users-stat">
                    <span className="users-stat__k">{ru.profile.nodesDone}</span>
                    <strong className="users-stat__v">
                      {detail.data.stats.completedCount} / {detail.data.stats.nodesTotal}
                    </strong>
                  </div>
                  <div className="users-stat">
                    <span className="users-stat__k">{ru.profile.attemptsCount}</span>
                    <strong className="users-stat__v">{detail.data.stats.attemptsCount}</strong>
                  </div>
                  <div className="users-stat">
                    <span className="users-stat__k">{ru.profile.averageScore}</span>
                    <strong className="users-stat__v">
                      {detail.data.stats.averageScore === null ? '—' : detail.data.stats.averageScore}
                    </strong>
                  </div>
                  <div className="users-stat">
                    <span className="users-stat__k">{ru.admin.users.colSessions}</span>
                    <strong className="users-stat__v">{detailUser.activeSessionsCount}</strong>
                  </div>
                  <div className="users-stat">
                    <span className="users-stat__k">{ru.admin.users.colLastActivity}</span>
                    <strong className="users-stat__v">{formatDate(detail.data.stats.lastActivityDay)}</strong>
                  </div>
                </div>

                <form
                  className="users-edit-form"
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
                      rows={3}
                      maxLength={2000}
                    />
                  </Field>
                  <div className="users-edit-form__actions">
                    <button type="submit" className="btn btn-primary" disabled={patchUser.isPending}>
                      <Check className="h-4 w-4" aria-hidden="true" />
                      {ru.admin.users.saveFields}
                    </button>
                  </div>
                </form>

                {progress ? (
                  <details className="users-progress">
                    <summary>
                      {ru.admin.users.progressTitle}: {ru.admin.users.progressNodes} {progress.completedNodes.length} ·{' '}
                      {ru.admin.users.progressQuizzes} {passedQuizCount} ·{' '}
                      {ru.admin.users.progressNotes} {Object.keys(progress.notes).length}
                    </summary>
                    <pre className="users-progress__pre">{JSON.stringify(progress, null, 2)}</pre>
                  </details>
                ) : null}

                <section className="users-mini-block">
                  <h3 className="users-mini-block__title">{ru.admin.users.attemptsTitle}</h3>
                  {detail.data.attempts.length === 0 ? (
                    <p className="users-hint">{ru.admin.users.noAttempts}</p>
                  ) : (
                    <ul className="users-mini-list">
                      {detail.data.attempts.slice(0, 10).map((attempt) => (
                        <li key={attempt.id}>
                          <span className="users-mini-list__mono">{attempt.nodeId}</span>
                          <span>{attempt.score}</span>
                          <span className={attempt.passed ? 'users-tone-good' : 'users-tone-bad'}>
                            {attempt.passed ? ru.admin.users.attemptPassed : ru.admin.users.attemptFailed}
                          </span>
                          <span className="users-mini-list__time">{formatDateTime(attempt.createdAt)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="users-mini-block">
                  <h3 className="users-mini-block__title">{ru.admin.users.activityTitle}</h3>
                  <p className="users-hint">{ru.admin.users.activityDays(activity.length)}</p>
                  {activity.length > 0 ? (
                    <ul className="users-mini-list">
                      {[...activity].reverse().slice(0, 7).map((row) => (
                        <li key={row.day}>
                          <span className="users-mini-list__time">{formatDate(row.day)}</span>
                          <span>XP {formatNumber(row.xpGained)}</span>
                          <span>
                            {ru.admin.users.progressNodes.toLowerCase()}: {formatNumber(row.nodesCompleted)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </section>

                <div className="users-actions">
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
                    className="users-delete"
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
                    <div className="users-delete__row">
                      <Field
                        label={ru.admin.users.deleteConfirmLabel}
                        hint={ru.admin.users.deleteConfirmHint}
                        htmlFor="user-delete-confirm"
                      >
                        <input
                          id="user-delete-confirm"
                          type="text"
                          value={confirmLogin}
                          onChange={(event) => setConfirmLogin(event.target.value)}
                          className="input h-10"
                          autoComplete="off"
                        />
                      </Field>
                      <button
                        type="submit"
                        className="btn users-delete__btn"
                        disabled={confirmLogin !== detailUser.login || deleteUser.isPending}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        {ru.admin.users.deleteAction}
                      </button>
                    </div>
                  </form>
                ) : null}

                <p className="users-detail__foot">
                  <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                  {statusLabel(detailUser)}
                </p>
              </div>
            )}
          </AdminPanel>
        ) : null}
      </div>
    </div>
  );
}
