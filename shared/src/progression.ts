/**
 * Чистые функции прогресса, общие для клиента и сервера.
 *
 * Перенесены из `web/src/lib/progression.ts` без DOM/DB-зависимостей:
 * серверу нужен тот же расчёт XP и бейджей, что и клиенту, иначе статистика
 * и карта разъедутся. Тексты бейджей остаются в клиентской локали — здесь
 * только идентификаторы, условия выдачи и флаг «просмотрено».
 */

/** Минимум узла для расчёта XP. */
export interface XpNode {
  id: string;
  xp: number;
}

/** Минимум прогресса для расчёта XP: список завершённых узлов. */
export interface CompletedProgress {
  completedNodes: readonly string[];
}

/**
 * Суммарный XP за завершённые узлы (как считает клиент):
 * отрицательный xp узла не уменьшает сумму.
 */
export function computeXp(nodes: readonly XpNode[], progress: CompletedProgress): number {
  const done = new Set(progress.completedNodes);
  return nodes.reduce(
    (sum, node) => (done.has(node.id) ? sum + Math.max(0, node.xp) : sum),
    0,
  );
}

/** Идентификаторы бейджей. Порядок выдачи фиксирован (как в клиенте). */
export type BadgeId =
  | 'first-steps'
  | 'five-nodes'
  | 'tenth-node'
  | 'level-five'
  | 'quiz-master'
  | 'branch-master';

/** Минимум прогресса для расчёта бейджей. */
export interface BadgeProgress {
  completedNodes: readonly string[];
  quizPassed: Readonly<Record<string, number>>;
  seenAchievements: readonly string[];
}

/** Минимум узла для расчёта бейджей: ветвь нужна бейджу «ветвь изучена». */
export interface BadgeNode {
  id: string;
  branchId: string;
}

/** Состояние бейджа: выдан ли и просмотрен ли пользователем. */
export interface BadgeState {
  id: BadgeId;
  earned: boolean;
  seen: boolean;
}

/**
 * Вычисляет бейджи по прогрессу. Условия совпадают с клиентской версией
 * (`deriveAchievements`): 1/5/10 узлов, 5 уровень, 5 квизов, полностью
 * изученная ветвь. `level` по умолчанию 1 — бейдж уровня не выдан.
 */
export function deriveBadges(
  progress: BadgeProgress,
  nodes: readonly BadgeNode[],
  level = 1,
): BadgeState[] {
  const completed = new Set(progress.completedNodes);
  const completedCount = completed.size;
  const quizCount = Object.keys(progress.quizPassed).length;

  const branchTotals = new Map<string, { total: number; done: number }>();
  for (const node of nodes) {
    const bucket = branchTotals.get(node.branchId) ?? { total: 0, done: 0 };
    bucket.total += 1;
    if (completed.has(node.id)) {
      bucket.done += 1;
    }
    branchTotals.set(node.branchId, bucket);
  }
  const branchComplete = [...branchTotals.values()].some(
    (bucket) => bucket.total > 0 && bucket.done === bucket.total,
  );

  const seen = new Set(progress.seenAchievements);
  const make = (id: BadgeId, earned: boolean): BadgeState => ({
    id,
    earned,
    seen: seen.has(id),
  });

  return [
    make('first-steps', completedCount >= 1),
    make('five-nodes', completedCount >= 5),
    make('tenth-node', completedCount >= 10),
    make('level-five', level >= 5),
    make('quiz-master', quizCount >= 5),
    make('branch-master', branchComplete),
  ];
}
