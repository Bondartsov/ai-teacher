import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Check, CircleHelp, Lock, Sparkles } from 'lucide-react';
import { ru } from '@/locales/ru';
import { errorMessage, getNode, isApiError } from '@/lib/api';
import { recordQuizAttempt } from '@/lib/auth';
import { formatNumber } from '@/lib/format';
import {
  computeLevel,
  levelProgress,
  newlyUnlockedNodes,
  nextRecommendedNode,
  nodeState,
  practiceItems,
  skillPoints,
  totalXp,
} from '@/lib/progression';
import { QUIZ_PASS_THRESHOLD, type NodeDetail, type TreeNode } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';
import { useAuthStore } from '@/store/useAuthStore';
import { useTree } from '@/hooks/useTree';
import { Markdown } from './Markdown';
import { NodeModal, type NodeModalTab } from './NodeModal';
import { Quiz } from './Quiz';

interface NodePanelProps {
  nodeId: string | null;
  onClose: () => void;
  onNavigate: (node: TreeNode) => void;
}

type Tab = 'theory' | 'practice' | 'quiz';

/* ─────────────────────────────────────────────────────────────
   Логирование (по образцу web/src/lib/api.ts)
   ───────────────────────────────────────────────────────────── */

type LogLevel = 'debug' | 'warn' | 'error';
type LogContext = Record<string, unknown>;

const LOG_PREFIX = '[skill-tree]';

/** Структурный лог. Не принимает контент узла, заметки, заголовки и токены. */
function log(level: LogLevel, event: string, context: LogContext = {}): void {
  const record = {
    ts: new Date().toISOString(),
    level,
    event,
    ...context,
  };
  if (level === 'error') console.error(LOG_PREFIX, record);
  else if (level === 'warn') console.warn(LOG_PREFIX, record);
  else console.debug(LOG_PREFIX, record);
}

/** Замок и требование: единственное содержимое закрытого узла. */
function LockedBlock({
  requiredLevel,
  requiresTitles,
}: {
  requiredLevel: number;
  requiresTitles: string[];
}): JSX.Element {
  return (
    <div className="panel" style={{ padding: 16 }}>
      <p style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--ds-fg)', fontSize: 14 }}>
        <Lock className="h-4 w-4" aria-hidden="true" />
        {ru.node.lockedTitle}
      </p>
      <p className="mt-1 text-xs leading-5">{ru.node.lockedBody(requiredLevel)}</p>
      {requiresTitles.length > 0 ? (
        <p className="meta mt-2">
          {ru.node.requires}: {requiresTitles.join(', ')}
        </p>
      ) : null}
    </div>
  );
}

export function NodePanel({ nodeId, onClose, onNavigate }: NodePanelProps) {
  const { data: tree } = useTree();
  const allNodes = tree?.nodes ?? [];
  const branches = tree?.branches ?? [];
  const progress = useAppStore((state) => state.progress);
  const completeNode = useAppStore((state) => state.completeNode);
  const togglePractice = useAppStore((state) => state.togglePractice);
  const setNote = useAppStore((state) => state.setNote);
  const recordQuiz = useAppStore((state) => state.recordQuiz);
  const pushToast = useAppStore((state) => state.pushToast);
  const adminToken = useAppStore((state) => state.adminToken);
  const authRole = useAuthStore((state) => state.user?.role);
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>('theory');
  const [levelUp, setLevelUp] = useState<number | null>(null);

  const baseNode = useMemo(() => allNodes.find((node) => node.id === nodeId), [allNodes, nodeId]);
  const xp = totalXp(allNodes, progress.completedNodes);
  const level = computeLevel(xp);
  const isAdmin = adminToken.length > 0 || authRole === 'admin';
  /* Админ может открыть черновик/анонс из режима «Черновики» для предпросмотра;
     обычный читатель заперт до запроса даже по deep-link. */
  const adminPreview = Boolean(isAdmin && baseNode && baseNode.status !== 'published');
  const gateLocked = Boolean(
    baseNode && nodeState(baseNode, progress, level) === 'locked' && !adminPreview,
  );
  const placeholder = useMemo<NodeDetail | undefined>(() => {
    if (!baseNode) return undefined;
    return {
      ...baseNode,
      contentMd: '',
      practiceMd: '',
      resourcesMd: '',
      quiz: [],
      // Плейсхолдер живёт до ответа /api/node; реальная версия придёт из него.
      version: 1,
    };
  }, [baseNode]);

  const query = useQuery<NodeDetail>({
    queryKey: ['node', nodeId],
    queryFn: ({ signal }) => getNode(nodeId as string, signal),
    enabled: Boolean(nodeId) && !gateLocked,
    staleTime: 60_000,
    retry: 1,
    placeholderData: placeholder,
  });

  const node = query.data;
  const displayNode = node ?? baseNode;
  const branch = branches.find((item) => item.id === displayNode?.branchId);
  const color = branch?.color ?? '#e8b15c';
  const nextLevel = levelProgress(xp);
  const state = displayNode ? nodeState(displayNode, progress, level) : 'locked';
  const bestScore = displayNode ? progress.quizPassed[displayNode.id] ?? 0 : 0;
  const hasQuiz = (node?.quiz.length ?? 0) > 0;
  const completed = state === 'completed';
  const locked = state === 'locked';
  // Q3: порог с сервера; фолбэк — тот же shared-дефолт, если сервер старый.
  const passThreshold = tree?.quizPassThreshold ?? QUIZ_PASS_THRESHOLD;
  const quizPassed = bestScore >= passThreshold;
  const loading = Boolean(nodeId) && !gateLocked && (query.isLoading || query.isPlaceholderData);

  const practice = useMemo(() => {
    if (!node) return [];
    const fallback = node.quiz.filter((item) => item.type === 'checklist').flatMap((item) => item.items ?? []);
    return practiceItems(node.practiceMd, fallback);
  }, [node]);

  /** Вкладки показываются только по реальному содержимому узла. */
  const tabs = useMemo<readonly NodeModalTab[]>(() => {
    const list: NodeModalTab[] = [{ id: 'theory', label: ru.node.theoryTab }];
    if (node && (node.practiceMd.trim().length > 0 || practice.length > 0)) {
      list.push({ id: 'practice', label: ru.node.practiceTab });
    }
    if (hasQuiz) list.push({ id: 'quiz', label: ru.node.quizTab });
    return list;
  }, [node, practice.length, hasQuiz]);

  const practiceState = node ? progress.practiceChecklists[node.id] ?? [] : [];
  const practiceDone = practiceState.filter(Boolean).length;
  const practicePercent =
    practice.length > 0 ? (practiceDone / practice.length) * 100 : completed ? 100 : 0;
  const requestId = isApiError(query.error) ? query.error.requestId : null;

  const requiresTitles = useMemo(
    () =>
      (displayNode?.requires ?? [])
        .map((id) => allNodes.find((item) => item.id === id)?.title ?? id)
        .filter(Boolean),
    [displayNode, allNodes],
  );

  const nextNode = useMemo(() => {
    if (!displayNode) return null;
    const pool = allNodes.filter((item) => item.id !== displayNode.id);
    return nextRecommendedNode(pool, progress, level, displayNode.branchId);
  }, [displayNode, allNodes, progress, level]);

  /** Завершение без проверки квиза: вызывается только когда гейт уже пройден. */
  const completeNow = useCallback(() => {
    if (!node || completed) return;
    const before = progress;
    const after = { ...before, completedNodes: [...before.completedNodes, node.id] };
    const levelBefore = computeLevel(totalXp(allNodes, before.completedNodes));
    const levelAfter = computeLevel(totalXp(allNodes, after.completedNodes));
    const unlocked = newlyUnlockedNodes(allNodes, before, after, levelBefore, levelAfter, node.branchId);

    completeNode(node.id);
    pushToast({ title: ru.node.completedToast(node.title), tone: 'success' });
    if (unlocked.length === 1) {
      pushToast({ title: ru.node.unlockedToast(unlocked[0]?.title ?? ''), tone: 'info' });
    } else if (unlocked.length > 1) {
      pushToast({ title: ru.node.unlockedMany(unlocked.length), tone: 'info' });
    }
    if (levelAfter > levelBefore) setLevelUp(levelAfter);
  }, [allNodes, completeNode, completed, node, progress, pushToast]);

  const handlePrimary = useCallback(() => {
    if (!node || locked || completed) return;
    if (hasQuiz && !quizPassed) {
      setTab('quiz');
      return;
    }
    completeNow();
  }, [completed, completeNow, hasQuiz, locked, node, quizPassed]);

  const handleQuizAttempt = useCallback(
    (score: number) => {
      if (!node) return;
      // Серверная попытка — fire-and-forget на каждую проверку (успех и провал):
      // локальный прогресс не блокируем, ошибка только в structured log.
      void (async () => {
        try {
          await recordQuizAttempt(node.id, score);
        } catch (error) {
          log('warn', 'quiz.attempt_record_failed', {
            nodeId: node.id,
            score,
            code: isApiError(error) ? error.code : 'UNKNOWN',
          });
        } finally {
          void queryClient.invalidateQueries({ queryKey: ['me'] });
        }
      })();
    },
    [node, queryClient],
  );

  const handleQuizPassed = useCallback(
    (score: number) => {
      if (!node) return;
      recordQuiz(node.id, score);
      if (!completed) {
        completeNow();
      }
    },
    [completeNow, completed, node, recordQuiz],
  );

  const navigateTo = useCallback(
    (target: TreeNode) => {
      try {
        onNavigate(target);
      } catch (error) {
        log('error', 'nodePanel.navigate_failed', {
          fromNodeId: nodeId,
          toNodeId: target.id,
          reason: error instanceof Error ? error.name : 'UnknownError',
        });
      }
    },
    [nodeId, onNavigate],
  );

  useEffect(() => {
    if (!query.isError || !nodeId) return;
    const apiError = isApiError(query.error) ? query.error : null;
    log('error', 'nodePanel.load_failed', {
      nodeId,
      status: apiError?.status ?? null,
      code: apiError?.code ?? 'UNKNOWN',
      requestId: apiError?.requestId ?? null,
    });
  }, [nodeId, query.isError, query.error]);

  useEffect(() => {
    if (!gateLocked || !baseNode) return;
    log('debug', 'nodePanel.locked_gate', {
      nodeId: baseNode.id,
      branchId: baseNode.branchId ?? null,
      requiresCount: baseNode.requires?.length ?? 0,
    });
  }, [gateLocked, baseNode]);

  useEffect(() => {
    setTab('theory');
    setLevelUp(null);
  }, [nodeId]);

  useEffect(() => {
    if (!tabs.some((item) => item.id === tab)) setTab('theory');
  }, [tabs, tab]);

  const eyebrow = displayNode
    ? `${branch?.title ?? ru.common.unknown} · ${ru.node.tier(displayNode.tier)}`
    : ru.node.loading;

  const meta = displayNode ? (
    <>
      <span>{ru.node.xp(displayNode.xp)}</span>
      <i className="dot-sep" />
      <span>{ru.level.short} {displayNode.requiredLevel}</span>
      <i className="dot-sep" />
      <span>{ru.node.practiceProgress(practiceDone, practice.length)}</span>
      {bestScore > 0 ? (
        <>
          <i className="dot-sep" />
          <span>{ru.node.quizPassedBadge(bestScore)}</span>
        </>
      ) : null}
    </>
  ) : null;

  const footer =
    !gateLocked && displayNode && !loading ? (
      <>
        <small>
          {ru.node.practiceProgress(practiceDone, practice.length)} ·{' '}
          {nextLevel.toNext > 0 ? ru.level.toNext(formatNumber(nextLevel.toNext)) : ru.level.max}
        </small>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {nextNode ? (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => navigateTo(nextNode)}
              aria-label={ru.node.nextNode(nextNode.title)}
            >
              {ru.common.next}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
          {completed ? (
            <span
              className="state-pill"
              style={
                {
                  '--sc': 'var(--ds-good)',
                  color: 'var(--ds-good)',
                  borderColor: 'color-mix(in oklch, var(--ds-good) 45%, var(--ds-border))',
                } as CSSProperties
              }
            >
              <Check className="h-3 w-3" aria-hidden="true" />
              {ru.node.learned}
            </span>
          ) : hasQuiz && !quizPassed ? (
            tab === 'quiz' ? null : (
              <button type="button" className="btn btn-primary" onClick={handlePrimary} disabled={locked}>
                <CircleHelp className="h-4 w-4" aria-hidden="true" />
                {ru.node.takeQuiz}
              </button>
            )
          ) : (
            <button type="button" className="btn btn-primary" onClick={handlePrimary} disabled={locked}>
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              {ru.node.markLearned}
            </button>
          )}
        </div>
      </>
    ) : null;

  return (
    <>
      <NodeModal
        open={Boolean(nodeId)}
        title={displayNode?.title ?? ru.node.loading}
        eyebrow={eyebrow}
        meta={meta}
        tabs={displayNode && !gateLocked ? tabs : undefined}
        activeTab={tab}
        onTabChange={(id) => setTab(id as Tab)}
        footer={footer}
        color={color}
        onClose={onClose}
      >
        {gateLocked && displayNode ? (
          <LockedBlock requiredLevel={displayNode.requiredLevel} requiresTitles={requiresTitles} />
        ) : loading ? (
          <div className="stack" style={{ gap: 12 }} aria-label={ru.node.loading}>
            <div className="skeleton h-4 w-2/3" />
            <div className="skeleton h-3 w-full" />
            <div className="skeleton h-3 w-5/6" />
            <div className="skeleton h-28 w-full" />
          </div>
        ) : node ? (
          tab === 'theory' ? (
            <>
              {(() => {
                const summaryText = (node.summary ?? '').trim();
                const normalizedSummary = summaryText.replace(/\s+/g, ' ');
                const normalizedContent = node.contentMd.trim().replace(/\s+/g, ' ');
                // У сидовых узлов summary — первые 220 символов lead, а contentMd
                // начинается с того же lead: не показываем абзац два раза.
                if (summaryText === '' || normalizedContent.startsWith(normalizedSummary)) {
                  return null;
                }
                return (
                  <p>
                    <strong>{ru.node.whatYouLearn}.</strong> {summaryText}
                  </p>
                );
              })()}
              {requiresTitles.length > 0 ? (
                <p className="meta">
                  {ru.node.requires}: {requiresTitles.join(' · ')}
                </p>
              ) : null}
              <Markdown source={node.contentMd} emptyText={ru.node.emptyContent} />
              <div className="sep-block">
                <p className="sep-label">{ru.node.example}</p>
                <Markdown source={node.practiceMd} emptyText={ru.node.emptyExample} />
              </div>
              {node.resourcesMd.trim() ? (
                <div className="sep-block">
                  <p className="sep-label">{ru.node.resources}</p>
                  <Markdown source={node.resourcesMd} />
                </div>
              ) : null}
            </>
          ) : tab === 'practice' ? (
            <>
              <p>{ru.node.practiceHint}</p>
              {practice.length > 0 ? (
                <div className="checklist">
                  {practice.map((item, index) => {
                    const checked = Boolean(practiceState[index]);
                    return (
                      <button
                        key={`${node.id}-${index}`}
                        type="button"
                        className={`check-item${checked ? ' done' : ''}`}
                        aria-pressed={checked}
                        onClick={() => togglePractice(node.id, index)}
                      >
                        <span className="box">
                          <Check aria-hidden="true" />
                        </span>
                        <span>{item}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="practice-cap">{ru.node.emptyPractice}</p>
              )}
              <div className="drawer-progress">
                <div className="progress-track">
                  <i
                    style={
                      {
                        width: `${practicePercent}%`,
                        '--grad': 'var(--ds-accent)',
                      } as CSSProperties
                    }
                  />
                </div>
                <div className="progress-cap">
                  <span>{ru.node.practice}</span>
                  <span>{Math.round(practicePercent)}%</span>
                </div>
              </div>
              <div className="sep-block">
                <label className="sep-label" htmlFor={`notes-${node.id}`}>
                  {ru.node.notes}
                </label>
                <textarea
                  id={`notes-${node.id}`}
                  value={progress.notes[node.id] ?? ''}
                  onChange={(event) => setNote(node.id, event.target.value)}
                  placeholder={ru.node.notesPlaceholder}
                  className="textarea"
                  rows={5}
                />
                <span className="practice-cap">{ru.node.notesAutosave}</span>
              </div>
            </>
          ) : hasQuiz ? (
            <Quiz
              nodeId={node.id}
              quiz={node.quiz}
              passThreshold={passThreshold}
              bestScore={bestScore}
              onAttempt={handleQuizAttempt}
              onPassed={handleQuizPassed}
            />
          ) : (
            <p className="practice-cap">{ru.admin.nodes.quizEmpty}</p>
          )
        ) : query.isError ? (
          <div className="panel" style={{ borderColor: 'color-mix(in oklch, var(--ds-bad) 35%, var(--ds-border))' }} role="alert">
            <p style={{ color: 'var(--ds-bad)' }}>{ru.node.error}</p>
            <p className="meta mt-1">{errorMessage(query.error)}</p>
            <p className="practice-cap mt-1">
              {ru.errors.requestId}: {requestId ?? ru.common.notSet}
            </p>
            <button type="button" className="btn btn-secondary mt-3" onClick={() => void query.refetch()}>
              {ru.common.retry}
            </button>
          </div>
        ) : null}
      </NodeModal>

      <AnimatePresence>
        {levelUp !== null ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="overlay"
            style={{ zIndex: 120 }}
            role="alertdialog"
            aria-modal="true"
            aria-label={ru.node.levelUp}
            onClick={(event) => {
              if (event.target === event.currentTarget) setLevelUp(null);
            }}
          >
            <motion.div
              initial={false}
              animate={{ y: 0 }}
              className="node-modal"
              style={{ width: 380, maxWidth: '100%', padding: 28, textAlign: 'center' }}
            >
              <div
                className="brand-mark"
                style={{ width: 64, height: 64, margin: '0 auto', fontSize: 26, fontFamily: 'var(--font-display)' }}
              >
                {levelUp}
              </div>
              <p className="eyebrow mt-4">{ru.node.levelUp}</p>
              <p className="mt-1" style={{ fontFamily: 'var(--font-display)', fontSize: 26, color: 'var(--ds-fg)' }}>
                {ru.level.label} {levelUp}
              </p>
              <p className="mt-2" style={{ fontSize: 13.5, color: 'var(--ds-muted)' }}>
                {ru.node.levelUpBody(levelUp)}
              </p>
              <p className="practice-cap mt-2">
                {ru.level.skillPoints}: {skillPoints(level, progress.spentSkillPoints)}
              </p>
              <button type="button" onClick={() => setLevelUp(null)} className="btn btn-primary mt-5" style={{ width: '100%' }}>
                {ru.node.levelUpClose}
              </button>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>
  );
}
