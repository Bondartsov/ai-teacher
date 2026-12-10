/**
 * Q3: порог сдачи квиза из окружения. Не секрет — уходит клиенту.
 * Проверяем дефолт из shared, override и отказ на некорректных значениях.
 */

import { describe, expect, it } from 'vitest';
import { QUIZ_PASS_THRESHOLD } from '@skill-tree/shared';
import { loadConfig } from '../src/config';

describe('QUIZ_PASS_THRESHOLD из env', () => {
  it('по умолчанию совпадает с shared-константой', () => {
    expect(loadConfig({}).quizPassThreshold).toBe(QUIZ_PASS_THRESHOLD);
  });

  it('принимает override в допустимых границах', () => {
    expect(loadConfig({ QUIZ_PASS_THRESHOLD: '1' }).quizPassThreshold).toBe(1);
    expect(loadConfig({ QUIZ_PASS_THRESHOLD: '70' }).quizPassThreshold).toBe(70);
    expect(loadConfig({ QUIZ_PASS_THRESHOLD: '100' }).quizPassThreshold).toBe(100);
  });

  it('пустое значение трактуется как дефолт', () => {
    expect(loadConfig({ QUIZ_PASS_THRESHOLD: '' }).quizPassThreshold).toBe(QUIZ_PASS_THRESHOLD);
  });

  it('отвергает 0, >100, дробное и нечисловое значение', () => {
    for (const value of ['0', '101', '79.5', 'abc']) {
      expect(() => loadConfig({ QUIZ_PASS_THRESHOLD: value })).toThrow(/QUIZ_PASS_THRESHOLD/);
    }
  });
});
