/**
 * Чистые функции прогресса в общем контракте: computeXp и deriveBadges.
 *
 * Проверяем паритет с прежней клиентской логикой (web/src/lib/progression.ts):
 * сумма XP только по завершённым узлам, отрицательный XP не уменьшает сумму,
 * условия бейджей и порядок выдачи.
 */

import { describe, expect, it } from 'vitest';
import { computeXp, deriveBadges, type BadgeProgress } from '../src/index';

const XP_NODES = [
  { id: 'a', xp: 10 },
  { id: 'b', xp: 20 },
  { id: 'c', xp: 30 },
];

const BADGE_NODES = [
  { id: 'a', branchId: 'b1' },
  { id: 'b', branchId: 'b1' },
  { id: 'c', branchId: 'b2' },
];

function progress(overrides: Partial<BadgeProgress> = {}): BadgeProgress {
  return {
    completedNodes: [],
    quizPassed: {},
    seenAchievements: [],
    ...overrides,
  };
}

describe('computeXp', () => {
  it('суммирует XP только завершённых узлов', () => {
    expect(computeXp(XP_NODES, { completedNodes: [] })).toBe(0);
    expect(computeXp(XP_NODES, { completedNodes: ['a'] })).toBe(10);
    expect(computeXp(XP_NODES, { completedNodes: ['a', 'c'] })).toBe(40);
    expect(computeXp(XP_NODES, { completedNodes: ['a', 'b', 'c'] })).toBe(60);
  });

  it('игнорирует неизвестные id и повторные записи completedNodes', () => {
    expect(computeXp(XP_NODES, { completedNodes: ['missing', 'a', 'a'] })).toBe(10);
  });

  it('отрицательный XP узла не уменьшает сумму', () => {
    expect(computeXp([{ id: 'a', xp: -50 }, { id: 'b', xp: 10 }], { completedNodes: ['a', 'b'] })).toBe(10);
  });
});

describe('deriveBadges', () => {
  it('выдаёт бейджи в фиксированном порядке', () => {
    expect(deriveBadges(progress(), BADGE_NODES).map((badge) => badge.id)).toEqual([
      'first-steps',
      'five-nodes',
      'tenth-node',
      'level-five',
      'quiz-master',
      'branch-master',
    ]);
  });

  it('считает бейджи по узлам, уровню и квизам', () => {
    const badges = deriveBadges(
      progress({
        completedNodes: ['a', 'b', 'c'],
        quizPassed: { n1: 80, n2: 90, n3: 100, n4: 70, n5: 60 },
      }),
      BADGE_NODES,
      5,
    );
    const byId = Object.fromEntries(badges.map((badge) => [badge.id, badge.earned]));
    expect(byId).toEqual({
      'first-steps': true,
      'five-nodes': false,
      'tenth-node': false,
      'level-five': true,
      'quiz-master': true,
      'branch-master': true,
    });
  });

  it('порог 5 узлов и 10 узлов считается по уникальным id', () => {
    const fourUnique = deriveBadges(
      progress({ completedNodes: ['a', 'a', 'b', 'c', 'x1'] }),
      BADGE_NODES,
    );
    expect(fourUnique.find((badge) => badge.id === 'five-nodes')?.earned).toBe(false);

    const fiveUnique = deriveBadges(
      progress({ completedNodes: ['a', 'b', 'c', 'x1', 'x2'] }),
      BADGE_NODES,
    );
    expect(fiveUnique.find((badge) => badge.id === 'five-nodes')?.earned).toBe(true);

    const tenUnique = deriveBadges(
      progress({
        completedNodes: ['a', 'b', 'c', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7'],
      }),
      BADGE_NODES,
    );
    expect(tenUnique.find((badge) => badge.id === 'tenth-node')?.earned).toBe(true);
  });

  it('помечает просмотренные бейджи по seenAchievements', () => {
    const badges = deriveBadges(
      progress({ completedNodes: ['a'], seenAchievements: ['first-steps', 'level-five'] }),
      BADGE_NODES,
      1,
    );
    expect(badges.find((badge) => badge.id === 'first-steps')).toMatchObject({
      earned: true,
      seen: true,
    });
    expect(badges.find((badge) => badge.id === 'level-five')).toMatchObject({
      earned: false,
      seen: true,
    });
    expect(badges.find((badge) => badge.id === 'five-nodes')?.seen).toBe(false);
  });

  it('ветвь считается изученной только при полном покрытии', () => {
    const partially = deriveBadges(progress({ completedNodes: ['a'] }), BADGE_NODES);
    expect(partially.find((badge) => badge.id === 'branch-master')?.earned).toBe(false);
    const fully = deriveBadges(progress({ completedNodes: ['a', 'b'] }), BADGE_NODES);
    expect(fully.find((badge) => badge.id === 'branch-master')?.earned).toBe(true);
  });
});
