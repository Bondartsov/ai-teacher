import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Award,
  CalendarDays,
  Check,
  Compass,
  Flame,
  Lock,
  RotateCcw,
  Sparkles,
  Target,
  Trophy,
} from 'lucide-react';
import { ru } from '@/locales/ru';
import { withAlpha } from '@/lib/color';
import { formatDate, formatDateTime, formatNumber } from '@/lib/format';
import {
  branchNodes,
  completedInBranch,
  computeLevel,
  deriveAchievements,
  levelProgress,
  skillPoints,
  totalXp,
} from '@/lib/progression';
import { getMyStats, listMyAttempts } from '@/lib/auth';
import { buildHeatmapFromDays, clearVisits, getVisits } from '@/lib/visits';
import { useAppStore } from '@/store/useAppStore';
import { useAuthStore } from '@/store/useAuthStore';
import { useTree } from '@/hooks/useTree';
import { BranchIcon } from '@/components/BranchIcon';

const HEATMAP_WEEKS = 12;

const ACHIEVEMENT_ICON = {
  'first-steps': Sparkles,
  'five-nodes': Flame,
  'tenth-node': Target,
  'level-five': Trophy,
  'quiz-master': Award,
  'branch-master': Compass,
} as const;

export function Profile() {
  const { data } = useTree();
  const progress = useAppStore((state) => state.progress);
  const markAchievementsSeen = useAppStore((state) => state.markAchievementsSeen);
  const user = useAuthStore((state) => state.user);
  const userId = user?.id ?? '';
  const [visits, setVisits] = useState<string[]>(() => (userId ? getVisits(userId) : []));

  // Сервер — источник правды (волна 4); локальные вычисления остаются
  // мгновенным отображением до загрузки stats/pops.
  const statsQuery = useQuery({
    queryKey: ['me', 'stats'],
    queryFn: ({ signal }) => getMyStats(signal),
    enabled: Boolean(user),
    staleTime: 0,
  });
  const attemptsQuery = useQuery({
    queryKey: ['me', 'attempts'],
    queryFn: ({ signal }) => listMyAttempts(50, signal),
    enabled: Boolean(user),
    staleTime: 0,
  });
  const serverStats = statsQuery.data;

  useEffect(() => {
    setVisits(userId ? getVisits(userId) : []);
  }, [userId]);

  const nodes = data?.nodes ?? [];
  const branches = data?.branches ?? [];
  const completed = progress.completedNodes;
  const xp = serverStats?.xp ?? totalXp(nodes, completed);
  const levelInfo = levelProgress(xp);
  const level = serverStats?.level ?? computeLevel(xp);
  const sp = skillPoints(level, progress.spentSkillPoints);
  const localQuizCount = Object.keys(progress.quizPassed).length;
  const quizCount =
    typeof serverStats?.passedQuizCount === 'number'
      ? serverStats.passedQuizCount
      : localQuizCount;
  const achievements = useMemo(() => deriveAchievements(progress, nodes, level), [progress, nodes, level]);
  const unseen = achievements.filter((item) => item.earned && !item.seen);
  const heatmapDays = serverStats ? serverStats.activity.map((row) => row.day) : visits;
  const heatmap = useMemo(() => buildHeatmapFromDays(heatmapDays, HEATMAP_WEEKS), [heatmapDays]);
  const nodeTitle = (nodeId: string) => nodes.find((node) => node.id === nodeId)?.title ?? nodeId;

  const handleResetVisits = () => {
    if (!window.confirm(ru.profile.resetLocalConfirm)) return;
    if (userId) clearVisits(userId);
    setVisits([]);
  };

  return (
    <div>
      <section className="section" style={{ borderTop: 0 }}>
        <div className="container">
          <header className="page-head">
            <p className="eyebrow">03 · {ru.profile.eyebrow}</p>
            <h1>{ru.profile.title}</h1>
            <p className="lead">{ru.profile.lead}</p>
          </header>

          {user ? (
            <section className="panel" style={{ padding: '18px 20px', marginBottom: 16 }} aria-label={ru.profile.account}>
              <div className="panel-head">
                <h2 className="panel-title">{ru.profile.account}</h2>
              </div>
              <div className="grid-2" style={{ display: 'grid', gap: 8 }}>
                <p className="meta">
                  {ru.profile.accountLogin}: <span style={{ color: 'var(--ds-fg)' }}>{user.login}</span>
                </p>
                <p className="meta">
                  {ru.profile.accountRole}:{' '}
                  <span style={{ color: 'var(--ds-fg)' }}>
                    {user.role === 'admin' ? ru.profile.roleAdmin : ru.profile.roleUser}
                  </span>
                </p>
                <p className="meta">
                  {ru.profile.registeredAt}: {formatDate(serverStats?.registeredAt ?? user.createdAt)}
                </p>
                <p className="meta">
                  {ru.profile.attemptsCount}: {serverStats?.attemptsCount ?? '—'} ·{' '}
                  {ru.profile.averageScore}:{' '}
                  {serverStats?.averageScore === null || serverStats?.averageScore === undefined
                    ? '—'
                    : serverStats.averageScore}
                </p>
              </div>
            </section>
          ) : null}

          <div className="grid-4">
            <div className="panel" style={{ padding: '18px 20px' }}>
              <p className="panel-note">{ru.profile.xpTotal}</p>
              <p className="numeral-value" style={{ marginTop: 10 }}>
                {formatNumber(xp)}
              </p>
              <p className="meta" style={{ marginTop: 8 }}>
                XP
              </p>
            </div>

            <div className="panel" style={{ padding: '18px 20px' }}>
              <p className="panel-note">{ru.profile.level}</p>
              <p className="numeral-value" style={{ marginTop: 10 }}>
                {levelInfo.level}
              </p>
              <div className="progress-track" style={{ marginTop: 12 }}>
                <i style={{ width: `${Math.max(1, levelInfo.percent)}%`, background: 'var(--ds-accent)' }} />
              </div>
              <p className="meta" style={{ marginTop: 8 }}>
                {levelInfo.toNext > 0 ? ru.level.toNext(formatNumber(levelInfo.toNext)) : ru.level.max}
              </p>
            </div>

            <div className="panel" style={{ padding: '18px 20px' }}>
              <p className="panel-note">{ru.profile.skillPoints}</p>
              <p className="numeral-value" style={{ marginTop: 10, color: 'var(--ds-accent)' }}>
                {sp}
              </p>
              <p className="meta" style={{ marginTop: 8 }}>
                {ru.level.skillPointsShort}
              </p>
            </div>

            <div className="panel" style={{ padding: '18px 20px' }}>
              <p className="panel-note">{ru.profile.nodesDone}</p>
              <p className="numeral-value" style={{ marginTop: 10 }}>
                {completed.length}
                <span className="meta" style={{ fontSize: 13, marginLeft: 4 }}>
                  / {nodes.length || '—'}
                </span>
              </p>
              <p className="meta" style={{ marginTop: 8 }}>
                {ru.profile.quizzes}: {quizCount}
                {serverStats ? ` · ${ru.profile.bestScores}: ${Object.keys(serverStats.bestScores).length}` : ''}
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="container grid-2-1">
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2 className="panel-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Award className="h-4 w-4" style={{ color: 'var(--ds-accent)' }} aria-hidden="true" />
                  {ru.profile.badges}
                </h2>
                <p className="meta" style={{ marginTop: 6 }}>
                  {ru.profile.badgesLead}
                </p>
              </div>
              {unseen.length > 0 ? (
                <button
                  type="button"
                  onClick={() => markAchievementsSeen(unseen.map((item) => item.id))}
                  className="btn btn-secondary"
                  style={{ minHeight: 32, padding: '6px 12px', fontSize: 11 }}
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  {ru.profile.achievementSeen}
                </button>
              ) : null}
            </div>

            <ul className="branch-nodes">
              {achievements.map((item) => {
                const Icon = ACHIEVEMENT_ICON[item.id as keyof typeof ACHIEVEMENT_ICON] ?? Award;
                return (
                  <li
                    key={item.id}
                    className="branch-node"
                    style={{ opacity: item.earned ? 1 : 0.5, paddingBlock: 12 }}
                  >
                    <span
                      className="bn-icon"
                      style={{
                        width: 30,
                        height: 30,
                        display: 'grid',
                        placeItems: 'center',
                        borderRadius: 8,
                        border: '1px solid',
                        borderColor: item.earned ? withAlpha('#e8b15c', 0.4) : 'var(--ds-border)',
                        color: item.earned ? 'var(--ds-accent)' : 'var(--ds-faint)',
                      }}
                    >
                      {item.earned ? <Icon className="h-4 w-4" aria-hidden="true" /> : <Lock className="h-3.5 w-3.5" aria-hidden="true" />}
                    </span>
                    <span className="bn-body">
                      <span className="bn-title" style={{ color: item.earned ? 'var(--ds-fg)' : 'var(--ds-muted)' }}>
                        {item.title}
                      </span>
                      <span className="bn-meta" style={{ textTransform: 'none', letterSpacing: 0, fontSize: 11 }}>
                        {item.body}
                      </span>
                    </span>
                    {item.earned && !item.seen ? (
                      <span
                        aria-label={ru.profile.achievementNew}
                        style={{ width: 6, height: 6, borderRadius: 999, background: 'var(--ds-accent)', flexShrink: 0 }}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {achievements.every((item) => !item.earned) ? (
              <p className="meta" style={{ marginTop: 12 }}>
                {ru.profile.noBadges}
              </p>
            ) : null}
          </section>

          <section className="panel">
            <div className="panel-head">
              <div>
                <h2 className="panel-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <CalendarDays className="h-4 w-4" style={{ color: 'var(--ds-accent)' }} aria-hidden="true" />
                  {ru.profile.activity}
                </h2>
                <p className="meta" style={{ marginTop: 6 }}>
                  {serverStats
                    ? ru.profile.activityLeadServer(HEATMAP_WEEKS)
                    : ru.profile.activityLeadLocal(HEATMAP_WEEKS)}
                </p>
              </div>
              {!serverStats ? (
                <button
                  type="button"
                  onClick={handleResetVisits}
                  className="icon-btn"
                  title={ru.profile.resetLocal}
                  aria-label={ru.profile.resetLocal}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>

            <div className="scroll-x">
              <div
                style={{ display: 'inline-flex', gap: 4 }}
                role="img"
                aria-label={`${ru.profile.activity}: ${heatmapDays.length}`}
              >
                {heatmap.map((week, weekIndex) => (
                  <div key={weekIndex} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {week.map((cell) => (
                      <span
                        key={cell.key}
                        title={ru.profile.activityDay(formatDate(cell.date), cell.count)}
                        style={{
                          width: 13,
                          height: 13,
                          borderRadius: 3,
                          border: '1px solid var(--ds-border)',
                          background:
                            cell.count > 0
                              ? withAlpha('#e8b15c', Math.min(0.9, 0.28 + cell.count * 0.16))
                              : 'var(--ds-surface-2)',
                        }}
                      />
                    ))}
                  </div>
                ))}
              </div>
            </div>

            <div className="row-between" style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--ds-border)' }}>
              <span className="panel-note">{ru.profile.lastVisit}</span>
              <span className="meta">{formatDateTime(progress.lastVisit)}</span>
            </div>
            <p className="meta" style={{ marginTop: 4, textAlign: 'right' }}>
              {ru.common.date}: {formatDate(new Date())}
            </p>
          </section>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <div className="section-head" style={{ maxWidth: 'none' }}>
            <p className="eyebrow">{ru.profile.eyebrow}</p>
            <h2 style={{ marginTop: 12 }}>{ru.profile.attemptsHistory}</h2>
          </div>
          <div className="panel" style={{ marginTop: 26, padding: 0, overflowX: 'auto' }}>
            {attemptsQuery.data && attemptsQuery.data.attempts.length > 0 ? (
              <table className="settings-table">
                <thead>
                  <tr>
                    <th>{ru.profile.attemptNode}</th>
                    <th>{ru.profile.attemptScore}</th>
                    <th>{ru.common.status}</th>
                    <th>{ru.common.date}</th>
                  </tr>
                </thead>
                <tbody>
                  {attemptsQuery.data.attempts.map((attempt) => (
                    <tr key={attempt.id}>
                      <td>{nodeTitle(attempt.nodeId)}</td>
                      <td className="num">{attempt.score}</td>
                      <td>{attempt.passed ? ru.profile.attemptPassed : ru.profile.attemptFailed}</td>
                      <td className="num">{formatDateTime(attempt.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="meta" style={{ padding: 18 }}>
                {ru.profile.noAttempts}
              </p>
            )}
          </div>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <div className="section-head" style={{ maxWidth: 'none' }}>
            <p className="eyebrow">{ru.profile.eyebrow}</p>
            <h2 style={{ marginTop: 12 }}>{ru.profile.branchStats}</h2>
            <p className="lead" style={{ marginTop: 14 }}>
              {ru.profile.branchStatsLead}
            </p>
          </div>

          <div className="panel" style={{ marginTop: 26, padding: 0, overflowX: 'auto' }}>
            <table className="settings-table">
              <thead>
                <tr>
                  <th>{ru.profile.tableBranch}</th>
                  <th>{ru.profile.tableDone}</th>
                  <th>{ru.profile.tableProgress}</th>
                  <th>{ru.profile.tableLevel}</th>
                </tr>
              </thead>
              <tbody>
                {branches
                  .slice()
                  .sort((a, b) => a.sortOrder - b.sortOrder)
                  .map((branch) => {
                    const list = branchNodes(nodes, branch.id);
                    const done = completedInBranch(nodes, branch.id, completed);
                    const percent = list.length > 0 ? Math.round((done / list.length) * 100) : 0;
                    return (
                      <tr key={branch.id}>
                        <td>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9 }}>
                            <span style={{ color: branch.color, display: 'inline-flex' }}>
                              <BranchIcon name={branch.icon} className="h-4 w-4" />
                            </span>
                            {branch.title}
                          </span>
                        </td>
                        <td className="num">
                          {done}/{list.length}
                        </td>
                        <td style={{ minWidth: 180 }}>
                          <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <span className="progress-track" style={{ flex: 1 }}>
                              <i style={{ width: `${percent}%`, background: branch.color }} />
                            </span>
                            <span className="num" style={{ color: branch.color, minWidth: 38, textAlign: 'right' }}>
                              {percent}%
                            </span>
                          </span>
                        </td>
                        <td className="num">L{branch.requiredLevel}</td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
