// @vitest-environment node

/**
 * Юнит-тесты `quizDraft`: конвертация типов и пересчёт ответов по стабильным
 * id строк. Это ядро T2.2 — потеря текста и «молчаливый answer=0» при
 * удалении/перестановке вариантов не должны возвращаться.
 */

import { describe, expect, it } from 'vitest';
import type { Quiz } from '@/lib/types';
import {
  addDraftRow,
  changeDraftType,
  draftToQuiz,
  draftsFromQuiz,
  duplicateDraft,
  duplicateDraftRow,
  findQuizLimitIssue,
  moveDraft,
  moveDraftRow,
  newDraft,
  quizFromDrafts,
  removeDraftRow,
  rowLimit,
  stepDraft,
  stepDraftRow,
  toggleDraftRow,
  updateDraftRow,
  type QuizDraft,
} from './quizDraft';

/** Детерминированные id строк: тесты не зависят от Date.now(). */
function idFactory(prefix = 'r'): () => string {
  let sequence = 0;
  return () => `${prefix}${(sequence += 1)}`;
}

function fromQuiz(quiz: Quiz, prefix = 'r'): QuizDraft {
  return draftsFromQuiz([quiz], idFactory(prefix))[0]!;
}

function single(answer = 1): QuizDraft {
  return fromQuiz({
    id: 'q1',
    type: 'single',
    q: 'Вопрос?',
    options: ['A', 'B', 'C'],
    answer,
    hint: 'hint',
  });
}

function multi(answer: number[]): QuizDraft {
  return fromQuiz({
    id: 'q1',
    type: 'multi',
    q: 'Вопрос?',
    options: ['A', 'B', 'C'],
    answer,
    hint: '',
  });
}

function checklist(answer: number[]): QuizDraft {
  return fromQuiz({
    id: 'q1',
    type: 'checklist',
    q: 'Утверждения?',
    items: ['A', 'B', 'C'],
    answer,
    hint: '',
  });
}

describe('changeDraftType', () => {
  it('single → multi сохраняет текст вариантов и превращает ответ в массив', () => {
    const draft = changeDraftType(single(1), 'multi');
    const quiz = draftToQuiz(draft);
    expect(draft.rows.map((row) => row.text)).toEqual(['A', 'B', 'C']);
    expect(quiz.options).toEqual(['A', 'B', 'C']);
    expect(quiz.answer).toEqual([1]);
  });

  it('multi → single оставляет первую отмеченную строку и не теряет текст', () => {
    const draft = changeDraftType(multi([0, 2]), 'single');
    const quiz = draftToQuiz(draft);
    expect(draft.rows.filter((row) => row.correct)).toHaveLength(1);
    expect(draft.rows.map((row) => row.text)).toEqual(['A', 'B', 'C']);
    expect(quiz.answer).toBe(0);
  });

  it('single → checklist переносит варианты в items с той же отметкой', () => {
    const quiz = draftToQuiz(changeDraftType(single(1), 'checklist'));
    expect(quiz.items).toEqual(['A', 'B', 'C']);
    expect(quiz.options).toBeUndefined();
    expect(quiz.answer).toEqual([1]);
  });

  it('checklist → multi переносит items в options и сохраняет отметки', () => {
    const quiz = draftToQuiz(changeDraftType(checklist([0, 2]), 'multi'));
    expect(quiz.options).toEqual(['A', 'B', 'C']);
    expect(quiz.items).toBeUndefined();
    expect(quiz.answer).toEqual([0, 2]);
  });

  it('повторная смена на тот же тип возвращает исходный объект', () => {
    const draft = single(1);
    expect(changeDraftType(draft, 'single')).toBe(draft);
  });
});

describe('removeDraftRow', () => {
  it('single: удаление верной строки переносит отметку на соседнюю, а не сбрасывает в 0', () => {
    const draft = single(1);
    const removed = removeDraftRow(draft, draft.rows[1]!.id);
    const quiz = draftToQuiz(removed);
    expect(removed.rows.map((row) => row.text)).toEqual(['A', 'C']);
    expect(removed.rows.filter((row) => row.correct)).toHaveLength(1);
    // Верной стала следующая строка (C), её новый индекс — 1.
    expect(removed.rows[1]!.correct).toBe(true);
    expect(quiz.answer).toBe(1);
  });

  it('single: удаление верной последней строки переносит отметку на предыдущую', () => {
    const draft = single(2);
    const removed = removeDraftRow(draft, draft.rows[2]!.id);
    expect(removed.rows.map((row) => row.text)).toEqual(['A', 'B']);
    expect(removed.rows[1]!.correct).toBe(true);
    expect(draftToQuiz(removed).answer).toBe(1);
  });

  it('single: удаление неверной строки до верной сохраняет отметку и сдвигает индекс', () => {
    const draft = single(2); // верная — C
    const removed = removeDraftRow(draft, draft.rows[0]!.id);
    expect(removed.rows.map((row) => row.text)).toEqual(['B', 'C']);
    expect(removed.rows[1]!.correct).toBe(true);
    expect(draftToQuiz(removed).answer).toBe(1);
  });

  it('multi: удаление неверной строки сдвигает индексы, отметки остаются на своих текстах', () => {
    const draft = multi([1, 2]);
    const removed = removeDraftRow(draft, draft.rows[0]!.id);
    const quiz = draftToQuiz(removed);
    expect(removed.rows.map((row) => row.text)).toEqual(['B', 'C']);
    expect(removed.rows.map((row) => row.correct)).toEqual([true, true]);
    expect(quiz.answer).toEqual([0, 1]);
  });

  it('удаление несуществующей строки — no-op', () => {
    const draft = single(1);
    expect(removeDraftRow(draft, 'missing')).toBe(draft);
  });
});

describe('moveDraftRow и stepDraftRow', () => {
  it('перестановка сохраняет отметку на строке и пересчитывает индекс', () => {
    const draft = single(1); // верная — B
    const moved = moveDraftRow(draft, draft.rows[2]!.id, draft.rows[0]!.id, false); // C перед A
    const quiz = draftToQuiz(moved);
    expect(moved.rows.map((row) => row.text)).toEqual(['C', 'A', 'B']);
    expect(moved.rows[2]!.correct).toBe(true);
    expect(quiz.answer).toBe(2);
  });

  it('stepDraftRow двигает на одну позицию и не выходит за границы', () => {
    const draft = single(0);
    const down = stepDraftRow(draft, draft.rows[0]!.id, 1);
    expect(down.rows.map((row) => row.text)).toEqual(['B', 'A', 'C']);
    expect(down.rows[1]!.correct).toBe(true);
    expect(stepDraftRow(draft, draft.rows[0]!.id, -1)).toBe(draft);
    expect(stepDraftRow(draft, draft.rows[2]!.id, 1)).toBe(draft);
  });
});

describe('addDraftRow / duplicateDraftRow / toggleDraftRow', () => {
  it('добавление строки уважает лимит типа', () => {
    let draft = single(0);
    // Лимит вариантов — 12: 3 уже есть, добавляем 9, двенадцатая не добавляется.
    for (let index = 0; index < 9; index += 1) {
      draft = addDraftRow(draft, `extra-${index}`);
    }
    expect(draft.rows).toHaveLength(rowLimit('single'));
    expect(addDraftRow(draft, 'extra-over')).toBe(draft);
  });

  it('дублирование строки вставляет копию после оригинала и не копирует отметку', () => {
    const draft = single(1);
    const duplicated = duplicateDraftRow(draft, draft.rows[1]!.id, 'copy');
    expect(duplicated.rows.map((row) => row.text)).toEqual(['A', 'B', 'B', 'C']);
    expect(duplicated.rows[2]!.correct).toBe(false);
    expect(draftToQuiz(duplicated).answer).toBe(1);
  });

  it('toggle single оставляет ровно одну отметку', () => {
    const draft = single(0);
    const toggled = toggleDraftRow(draft, draft.rows[2]!.id);
    expect(toggled.rows.map((row) => row.correct)).toEqual([false, false, true]);
  });

  it('toggle multi инвертирует только выбранную строку', () => {
    const draft = multi([0]);
    const toggled = toggleDraftRow(draft, draft.rows[1]!.id);
    expect(toggled.rows.map((row) => row.correct)).toEqual([true, true, false]);
    expect(draftToQuiz(toggled).answer).toEqual([0, 1]);
  });

  it('updateDraftRow меняет текст по id, не трогая ответ', () => {
    const draft = single(1);
    const updated = updateDraftRow(draft, draft.rows[0]!.id, 'A2');
    expect(updated.rows.map((row) => row.text)).toEqual(['A2', 'B', 'C']);
    expect(draftToQuiz(updated).answer).toBe(1);
  });
});

describe('вопросы: дублирование и перестановка', () => {
  function twoQuestions(): QuizDraft[] {
    const makeRowId = idFactory();
    return [
      newDraft('q1', makeRowId),
      { ...newDraft('q2', makeRowId), q: 'Второй' },
    ];
  }

  it('duplicateDraft создаёт новый id и новые строки, сохраняя содержимое', () => {
    const source = { ...newDraft('q1', idFactory()), q: 'Что?' };
    const copy = duplicateDraft(source, 'q-copy', idFactory('copy'));
    expect(copy.id).toBe('q-copy');
    expect(copy.q).toBe('Что?');
    expect(copy.rows.map((row) => row.text)).toEqual(source.rows.map((row) => row.text));
    expect(copy.rows.map((row) => row.correct)).toEqual(source.rows.map((row) => row.correct));
    expect(copy.rows.map((row) => row.id)).not.toEqual(source.rows.map((row) => row.id));
  });

  it('moveDraft меняет порядок вопросов, stepDraft — соседние', () => {
    const drafts = twoQuestions();
    const moved = moveDraft(drafts, 'q1', 'q2', true);
    expect(moved.map((draft) => draft.id)).toEqual(['q2', 'q1']);
    expect(stepDraft(drafts, 'q2', -1).map((draft) => draft.id)).toEqual(['q2', 'q1']);
    expect(stepDraft(drafts, 'q1', -1)).toBe(drafts);
    expect(stepDraft(drafts, 'q2', 1)).toBe(drafts);
  });

  it('quizFromDrafts сохраняет порядок вопросов — он уходит в quiz_json', () => {
    const drafts = twoQuestions().reverse();
    const quiz = quizFromDrafts(drafts);
    expect(quiz.map((question) => question.id)).toEqual(['q2', 'q1']);
    expect(quiz[0]!.options).toEqual(['', '']);
    expect(quiz[0]!.answer).toBe(0);
  });
});

describe('findQuizLimitIssue', () => {
  it('в пределах лимитов возвращает null', () => {
    expect(findQuizLimitIssue([single(0)])).toBeNull();
  });

  it('ловит превышение числа вопросов', () => {
    const makeRowId = idFactory();
    const drafts = Array.from({ length: 21 }, (_, index) => newDraft(`q${index}`, makeRowId));
    expect(findQuizLimitIssue(drafts)).toEqual({ code: 'questions', index: -1 });
  });

  it('ловит длину вопроса, варианта и подсказки', () => {
    const base = single(0);
    expect(
      findQuizLimitIssue([{ ...base, q: 'x'.repeat(1001) }]),
    ).toEqual({ code: 'question', index: 0 });
    expect(
      findQuizLimitIssue([
        { ...base, rows: base.rows.map((row, index) => (index === 0 ? { ...row, text: 'x'.repeat(501) } : row)) },
      ]),
    ).toEqual({ code: 'option', index: 0 });
    expect(
      findQuizLimitIssue([{ ...base, hint: 'x'.repeat(1001) }]),
    ).toEqual({ code: 'hint', index: 0 });
  });

  it('ловит превышение числа строк', () => {
    const base = single(0);
    const rows = Array.from({ length: 13 }, (_, index) => ({ id: `r${index}`, text: 'x', correct: index === 0 }));
    expect(findQuizLimitIssue([{ ...base, rows }])).toEqual({ code: 'rows', index: 0 });
  });
});
