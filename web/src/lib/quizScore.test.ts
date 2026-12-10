import { describe, expect, it } from 'vitest';
import { isQuizPassed, quizScorePercent } from './quizScore';

describe('арифметика квиза', () => {
  it('считает процент с округлением', () => {
    expect(quizScorePercent(0, 5)).toBe(0);
    expect(quizScorePercent(4, 5)).toBe(80);
    expect(quizScorePercent(1, 3)).toBe(33);
    expect(quizScorePercent(0, 0)).toBe(0);
  });

  it('граница 79/80: 79 не сдано, 80 сдано', () => {
    expect(isQuizPassed(79, 80)).toBe(false);
    expect(isQuizPassed(80, 80)).toBe(true);
  });

  it('порог из конфигурации: 50 пропускает ровно 50', () => {
    expect(isQuizPassed(49, 50)).toBe(false);
    expect(isQuizPassed(50, 50)).toBe(true);
  });
});
