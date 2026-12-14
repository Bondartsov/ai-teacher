/**
 * Тесты клиентской шкалы уровня (F-01).
 *
 * `levelProgress` живёт в web-слое: проверяем, что обёртки над shared-формулами
 * выдают ровно те Vector'ы, которые зафиксированы в спеке. Алиас `@` задан в
 * корневом vitest.config.ts, поэтому импорт `@/locales/ru` внутри модуля
 * разрешается без правки исходника.
 */

import { describe, expect, it } from 'vitest';
import { computeXp, deriveBadges, emptyProgress, type TreeNode } from '@skill-tree/shared';
import { deriveAchievements, levelProgress, totalXp } from '../src/lib/progression';
import { ru } from '../src/locales/ru';

function node(id: string, branchId: string, xp: number): TreeNode {
  return {
    id,
    branchId,
    title: id,
    summary: null,
    tier: 1,
    xp,
    requires: [],
    requiredLevel: 1,
    positionX: 0,
    positionY: 0,
    status: 'published',
    achievementId: null,
    sortOrder: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

const VECTORS = [
  { xp: 0, level: 1, percent: 0, current: 0, next: 100, toNext: 100 },
  { xp: 100, level: 2, percent: 0, current: 0, next: 383, toNext: 283 },
  { xp: 200, level: 2, percent: 35.3, current: 100, next: 383, toNext: 183 },
  { xp: 383, level: 3, percent: 0, current: 0, next: 903, toNext: 520 },
  { xp: 800, level: 3, percent: 80.2, current: 417, next: 903, toNext: 103 },
  { xp: 903, level: 4, percent: 0, current: 0, next: 1703, toNext: 800 },
] as const;

describe('levelProgress', () => {
  for (const vector of VECTORS) {
    it(`XP ${vector.xp}: уровень ${vector.level}, ${vector.percent}%, осталось ${vector.toNext}`, () => {
      const progress = levelProgress(vector.xp);
      expect(progress.level).toBe(vector.level);
      expect(progress.current).toBe(vector.current);
      expect(progress.next).toBe(vector.next);
      expect(progress.toNext).toBe(vector.toNext);
      expect(progress.percent).toBeCloseTo(vector.percent, 1);
    });
  }

  it('процент не выходит за границы 0..100', () => {
    expect(levelProgress(0).percent).toBe(0);
    expect(levelProgress(903).percent).toBe(0);
    expect(levelProgress(902).percent).toBeLessThan(100);
  });
});

describe('паритет shared-функций и клиентских обёрток', () => {
  const nodes = [node('a', 'b1', 10), node('b', 'b1', 20), node('c', 'b2', 30)];

  it('totalXp совпадает с computeXp на любом наборе завершённых узлов', () => {
    for (const completed of [[], ['a'], ['a', 'c'], ['a', 'missing', 'c']]) {
      expect(totalXp(nodes, completed)).toBe(computeXp(nodes, { completedNodes: completed }));
    }
  });

  it('deriveAchievements отдаёт те же id/earned/seen и тексты локали', () => {
    const progress = {
      ...emptyProgress(),
      completedNodes: ['a', 'b'],
      quizPassed: { n1: 80 },
      seenAchievements: ['branch-master'],
    };
    const shared = deriveBadges(progress, nodes, 2);
    const client = deriveAchievements(progress, nodes, 2);
    expect(client.map((badge) => badge.id)).toEqual(shared.map((badge) => badge.id));
    expect(client.map((badge) => badge.earned)).toEqual(shared.map((badge) => badge.earned));
    expect(client.map((badge) => badge.seen)).toEqual(shared.map((badge) => badge.seen));
    expect(client[0]).toMatchObject({
      title: ru.achievements.firstSteps,
      body: ru.achievements.firstStepsBody,
    });
  });
});
