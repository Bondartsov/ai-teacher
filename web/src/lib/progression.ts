import {
  computeLevel as sharedComputeLevel,
  emptyProgress as sharedEmptyProgress,
  isNodeAvailable as sharedIsNodeAvailable,
  totalXpForLevel as sharedTotalXpForLevel,
  xpForLevel as sharedXpForLevel,
} from '@skill-tree/shared';
import { ru } from '@/locales/ru';
import type { NodeState, ProgressPayload, TreeNode } from './types';

export { sharedEmptyProgress as emptyProgress };

/** 100 * n^1.5 — порог следующего уровня. Обёртка на случай объектного ответа. */
export function xpForLevel(level: number): number {
  const value = sharedXpForLevel(level) as unknown;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value && typeof value === 'object' && 'xp' in value) {
    const xp = Number((value as { xp: unknown }).xp);
    return Number.isFinite(xp) ? xp : 0;
  }
  return 0;
}

/** Суммарный XP, необходимый для достижения уровня. */
export function totalXpForLevel(level: number): number {
  const value = sharedTotalXpForLevel(level) as unknown;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value && typeof value === 'object' && 'total' in value) {
    const total = Number((value as { total: unknown }).total);
    return Number.isFinite(total) ? total : 0;
  }
  return 0;
}

/** Уровень по опыту. Принимает и число, и объект {level}. */
export function computeLevel(xp: number): number {
  const value = sharedComputeLevel(xp) as unknown;
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(1, Math.floor(value));
  if (value && typeof value === 'object' && 'level' in value) {
    const level = Number((value as { level: unknown }).level);
    return Number.isFinite(level) ? Math.max(1, Math.floor(level)) : 1;
  }
  return 1;
}

export function isNodeAvailable(node: TreeNode, completed: string[], level: number): boolean {
  try {
    return Boolean(sharedIsNodeAvailable(node, completed, level));
  } catch {
    return false;
  }
}

export function skillPoints(level: number, spent: string[]): number {
  return Math.max(0, level - 1 - spent.length);
}

export function totalXp(nodes: TreeNode[], completed: string[]): number {
  const done = new Set(completed);
  return nodes.reduce((sum, node) => (done.has(node.id) ? sum + Math.max(0, node.xp) : sum), 0);
}

export interface LevelProgress {
  level: number;
  current: number;
  next: number;
  percent: number;
  toNext: number;
}

export function levelProgress(xp: number): LevelProgress {
  const level = computeLevel(xp);
  const start = totalXpForLevel(level);
  const span = Math.max(1, xpForLevel(level));
  const next = start + span;
  const current = Math.max(0, xp - start);
  const percent = Math.min(100, Math.max(0, (current / span) * 100));
  return { level, current, next, percent, toNext: Math.max(0, Math.round(next - xp)) };
}

export function nodeState(node: TreeNode, progress: ProgressPayload, level: number): NodeState {
  if (progress.completedNodes.includes(node.id)) return 'completed';
  if (node.status === 'soon' || node.locked) return 'locked';
  if (!isNodeAvailable(node, progress.completedNodes, level)) return 'locked';

  const practice = progress.practiceChecklists[node.id];
  const hasPractice = Array.isArray(practice) && practice.some(Boolean);
  const hasNote = Boolean(progress.notes[node.id]?.trim());
  const quiz = progress.quizPassed[node.id];
  if (hasPractice || hasNote || (typeof quiz === 'number' && quiz > 0)) return 'in-progress';
  return 'available';
}

export function branchNodes(nodes: TreeNode[], branchId: string): TreeNode[] {
  return nodes.filter((node) => node.branchId === branchId);
}

export function completedInBranch(nodes: TreeNode[], branchId: string, completed: string[]): number {
  const done = new Set(completed);
  return nodes.filter((node) => node.branchId === branchId && done.has(node.id)).length;
}

/** Следующий рекомендованный узел: доступный/в процессе, минимальный tier, затем XP. */
export function nextRecommendedNode(
  nodes: TreeNode[],
  progress: ProgressPayload,
  level: number,
  branchId?: string | null,
): TreeNode | null {
  const pool = branchId ? branchNodes(nodes, branchId) : nodes;
  const candidates = pool
    .filter((node) => {
      const state = nodeState(node, progress, level);
      return state === 'available' || state === 'in-progress';
    })
    .sort((a, b) => a.tier - b.tier || a.xp - b.xp);
  return candidates[0] ?? null;
}

/** Узлы, которые открылись после завершения другого узла. */
export function newlyUnlockedNodes(
  nodes: TreeNode[],
  before: ProgressPayload,
  after: ProgressPayload,
  levelBefore: number,
  levelAfter: number,
  branchId?: string | null,
): TreeNode[] {
  const pool = branchId ? branchNodes(nodes, branchId) : nodes;
  return pool.filter((node) => {
    if (after.completedNodes.includes(node.id)) return false;
    const was = nodeState(node, before, levelBefore);
    const now = nodeState(node, after, levelAfter);
    return was === 'locked' && (now === 'available' || now === 'in-progress');
  });
}

export function practiceItems(practiceMd: string, fallback: string[] = []): string[] {
  const lines = practiceMd.split(/\r?\n/);
  const items: string[] = [];
  for (const line of lines) {
    const match = line.match(/^\s*[-*]\s+\[[ xX]\]\s+(.+)$/);
    if (match?.[1]) items.push(match[1].trim());
  }
  return items.length > 0 ? items : fallback;
}

export interface DerivedAchievement {
  id: string;
  title: string;
  body: string;
  earned: boolean;
  seen: boolean;
}

export function deriveAchievements(
  progress: ProgressPayload,
  nodes: TreeNode[],
  level: number,
): DerivedAchievement[] {
  const completed = new Set(progress.completedNodes);
  const completedCount = completed.size;
  const quizCount = Object.keys(progress.quizPassed).length;
  const branchComplete = Object.values(
    nodes.reduce<Record<string, { total: number; done: number }>>((acc, node) => {
      const bucket = acc[node.branchId] ?? { total: 0, done: 0 };
      bucket.total += 1;
      if (completed.has(node.id)) bucket.done += 1;
      acc[node.branchId] = bucket;
      return acc;
    }, {}),
  ).some((bucket) => bucket.total > 0 && bucket.done === bucket.total);

  const seen = new Set(progress.seenAchievements);
  const make = (id: string, title: string, body: string, earned: boolean): DerivedAchievement => ({
    id,
    title,
    body,
    earned,
    seen: seen.has(id),
  });

  return [
    make('first-steps', ru.achievements.firstSteps, ru.achievements.firstStepsBody, completedCount >= 1),
    make('five-nodes', ru.achievements.fiveNodes, ru.achievements.fiveNodesBody, completedCount >= 5),
    make('tenth-node', ru.achievements.tenthNode, ru.achievements.tenthNodeBody, completedCount >= 10),
    make('level-five', ru.achievements.levelFive, ru.achievements.levelFiveBody, level >= 5),
    make('quiz-master', ru.achievements.quizMaster, ru.achievements.quizMasterBody, quizCount >= 5),
    make('branch-master', ru.achievements.branchMaster, ru.achievements.branchMasterBody, branchComplete),
  ];
}
