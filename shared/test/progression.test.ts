/**
 * Тесты формул прогресса из общего контракта (F-01).
 *
 * Векторы зафиксированы спекой: xp → уровень / процент текущего уровня /
 * XP до следующего. Проверяем и отдельные функции, и их согласованность —
 * расхождение между computeLevel и totalXpForLevel ломает шкалу клиента.
 */

import { describe, expect, it } from 'vitest';
import {
  computeLevel,
  emptyProgress,
  totalXpForLevel,
  xpForLevel,
} from '../src/index';

const VECTORS = [
  { xp: 0, level: 1, percent: 0, toNext: 100 },
  { xp: 100, level: 2, percent: 0, toNext: 283 },
  { xp: 200, level: 2, percent: 35.3, toNext: 183 },
  { xp: 383, level: 3, percent: 0, toNext: 520 },
  { xp: 800, level: 3, percent: 80.2, toNext: 103 },
  { xp: 903, level: 4, percent: 0, toNext: 800 },
] as const;

describe('xpForLevel', () => {
  it('округляет 100 * n^1.5 до целого XP', () => {
    expect(xpForLevel(1)).toBe(100);
    expect(xpForLevel(2)).toBe(283);
    expect(xpForLevel(3)).toBe(520);
    expect(xpForLevel(4)).toBe(800);
  });
});

describe('totalXpForLevel', () => {
  it('накапливает пороги предыдущих уровней', () => {
    expect(totalXpForLevel(1)).toBe(0);
    expect(totalXpForLevel(2)).toBe(100);
    expect(totalXpForLevel(3)).toBe(383);
    expect(totalXpForLevel(4)).toBe(903);
  });
});

describe('computeLevel', () => {
  it('переключает уровень ровно на границе порога', () => {
    expect(computeLevel(0)).toBe(1);
    expect(computeLevel(99)).toBe(1);
    expect(computeLevel(100)).toBe(2);
    expect(computeLevel(382)).toBe(2);
    expect(computeLevel(383)).toBe(3);
    expect(computeLevel(902)).toBe(3);
    expect(computeLevel(903)).toBe(4);
  });

  it('некорректный XP трактует как начало шкалы', () => {
    expect(computeLevel(-10)).toBe(1);
    expect(computeLevel(Number.NaN)).toBe(1);
    expect(computeLevel(Number.POSITIVE_INFINITY)).toBe(1);
  });
});

describe('векторы шкалы F-01', () => {
  for (const { xp, level, percent, toNext } of VECTORS) {
    it(`XP ${xp}: уровень ${level}, ${percent}%, осталось ${toNext}`, () => {
      const actualLevel = computeLevel(xp);
      expect(actualLevel).toBe(level);

      const start = totalXpForLevel(actualLevel);
      const span = xpForLevel(actualLevel);
      const current = xp - start;
      expect(current).toBeGreaterThanOrEqual(0);
      expect(current).toBeLessThan(span);
      expect((current / span) * 100).toBeCloseTo(percent, 1);
      expect(span - current).toBe(toNext);
    });
  }
});

describe('emptyProgress', () => {
  it('отдаёт пустой прогресс с первой версией формулы', () => {
    const progress = emptyProgress();
    expect(progress.completedNodes).toEqual([]);
    expect(progress.practiceChecklists).toEqual({});
    expect(progress.formulaVersion).toBe(1);
  });
});
