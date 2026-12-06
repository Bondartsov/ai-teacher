/**
 * Тесты мержа прогресса (F-02 и соседние инварианты).
 *
 * Мерж идемпотентен по завершённым узлам, но practiceChecklists заменяются
 * целиком: снятие галочки — явное действие пользователя. quizPassed и
 * formulaVersion монотонны, чтобы откат старого клиента не снижал результат.
 */

import { emptyProgress, type ProgressPayload } from '@skill-tree/shared';
import { describe, expect, it } from 'vitest';
import { mergeProgress } from '../src/routes/progress';

function base(): ProgressPayload {
  return {
    ...emptyProgress(),
    lastVisit: '2026-01-01T00:00:00.000Z',
    completedNodes: ['n-a', 'n-b'],
    practiceChecklists: { 'n-a': [true, false, false], 'n-b': [true] },
    quizPassed: { 'n-a': 80 },
    formulaVersion: 3,
  };
}

describe('mergeProgress', () => {
  it('заменяет practiceChecklists для присланных узлов (F-02)', () => {
    const current = base();
    const merged = mergeProgress(current, {
      practiceChecklists: { 'n-a': [false, true] },
    });

    expect(merged.practiceChecklists['n-a']).toEqual([false, true]);
    expect(merged.practiceChecklists['n-b']).toEqual([true]);
    expect(current.practiceChecklists['n-a']).toEqual([true, false, false]);
  });

  it('объединяет completedNodes без дублей', () => {
    const merged = mergeProgress(base(), { completedNodes: ['n-b', 'n-c', 'n-c'] });
    expect(merged.completedNodes).toEqual(['n-a', 'n-b', 'n-c']);
  });

  it('берёт максимум quizPassed и не снижает старый результат', () => {
    const merged = mergeProgress(base(), { quizPassed: { 'n-a': 95, 'n-b': 60 } });
    expect(merged.quizPassed).toEqual({ 'n-a': 95, 'n-b': 60 });

    const downgrade = mergeProgress(base(), { quizPassed: { 'n-a': 40 } });
    expect(downgrade.quizPassed['n-a']).toBe(80);
  });

  it('formulaVersion монотонна', () => {
    expect(mergeProgress(base(), { formulaVersion: 1 }).formulaVersion).toBe(3);
    expect(mergeProgress(base(), { formulaVersion: 7 }).formulaVersion).toBe(7);
  });

  it('заменяет заметки и берёт более позднее lastVisit', () => {
    const current = { ...base(), notes: { 'n-a': 'старая заметка' } };
    const merged = mergeProgress(current, {
      notes: { 'n-a': 'новая заметка', 'n-b': '' },
      lastVisit: '2026-06-01T00:00:00.000Z',
    });
    expect(merged.notes).toEqual({ 'n-a': 'новая заметка' });
    expect(merged.lastVisit).toBe('2026-06-01T00:00:00.000Z');
  });

  it('устаревший pending-replay не перезаписывает свежие заметки и чек-листы', () => {
    const current = {
      ...base(),
      lastVisit: '2026-06-02T00:00:00.000Z',
      notes: { 'n-a': 'свежая заметка' },
      practiceChecklists: { 'n-a': [true, true] },
    };
    const stale = mergeProgress(current, {
      lastVisit: '2026-06-01T00:00:00.000Z',
      notes: { 'n-a': '' },
      practiceChecklists: { 'n-a': [false, false] },
      completedNodes: ['n-c'],
    });
    expect(stale.notes).toEqual({ 'n-a': 'свежая заметка' });
    expect(stale.practiceChecklists['n-a']).toEqual([true, true]);
    // Идемпотентные поля всё равно применяются.
    expect(stale.completedNodes).toContain('n-c');
    expect(stale.lastVisit).toBe('2026-06-02T00:00:00.000Z');
  });

  it('не мутирует текущий прогресс сообщением', () => {
    const current = base();
    const snapshot = JSON.stringify(current);
    mergeProgress(current, {
      completedNodes: ['n-z'],
      practiceChecklists: { 'n-a': [false] },
      quizPassed: { 'n-a': 100 },
      formulaVersion: 9,
    });
    expect(JSON.stringify(current)).toBe(snapshot);
  });
});
