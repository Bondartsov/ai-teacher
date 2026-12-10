/**
 * Черновые (UI-only) операции над квизом редактора узла.
 *
 * Зачем модуль: серверный контракт хранит варианты обычными строками, а ответ —
 * индексами. Любая правка списка (удаление, перестановка, дублирование) сдвигает
 * индексы, из-за чего «правильный ответ» незаметно терялся. Здесь строки получают
 * стабильный `id` на время редактирования (в сервер не попадает), а ответ
 * пересчитывается по этим id — текст и отметки не теряются.
 *
 * Модуль чистый: никакого DOM, React и сети. Все функции возвращают новые
 * структуры (кроме no-op, где допустимо вернуть исходную ссылку).
 */

import {
  QUIZ_EXPLANATION_MAX,
  QUIZ_HINT_MAX,
  QUIZ_MAX_ITEMS,
  QUIZ_MAX_OPTIONS,
  QUIZ_MAX_QUESTIONS,
  QUIZ_OPTION_MAX,
  QUIZ_Q_MAX,
} from '@skill-tree/shared';
import type { Quiz } from '@/lib/types';

export type QuizType = Quiz['type'];

/** Строка варианта/пункта в редакторе: стабильный id + текст + отметка «верно». */
export interface QuizRow {
  id: string;
  text: string;
  correct: boolean;
}

/** Вопрос в редакторе: то же, что `Quiz`, но строки отделены от индексов ответа. */
export interface QuizDraft {
  id: string;
  type: QuizType;
  q: string;
  hint: string;
  explanation: string;
  rows: QuizRow[];
}

/** Максимум строк для типа: варианты (single/multi) или пункты (checklist). */
export function rowLimit(type: QuizType): number {
  return type === 'checklist' ? QUIZ_MAX_ITEMS : QUIZ_MAX_OPTIONS;
}

/** Индексы правильных ответов из серверного `Quiz` (single/multi/checklist). */
function correctIndexes(quiz: Quiz): number[] {
  if (Array.isArray(quiz.answer)) return quiz.answer;
  return typeof quiz.answer === 'number' ? [quiz.answer] : [];
}

/** Серверный квиз → черновики с новыми id строк (id вопросов сохраняются). */
export function draftsFromQuiz(quiz: Quiz[], makeRowId: () => string): QuizDraft[] {
  return quiz.map((question) => {
    const texts = question.type === 'checklist' ? (question.items ?? []) : (question.options ?? []);
    const correct = new Set(correctIndexes(question));
    return {
      id: question.id,
      type: question.type,
      q: question.q,
      hint: question.hint ?? '',
      explanation: question.explanation ?? '',
      rows: texts.map((text, index) => ({ id: makeRowId(), text, correct: correct.has(index) })),
    };
  });
}

/**
 * Черновик → серверный `Quiz`.
 *
 * `single` всегда отдаёт индекс (первый отмеченный; при пустом списке — 0),
 * `multi`/`checklist` — массив отмеченных. Порядок элементов в массиве
 * сохраняет порядок строк — именно он уходит в `quiz_json`.
 */
export function draftToQuiz(draft: QuizDraft): Quiz {
  const texts = draft.rows.map((row) => row.text);
  const answer = draft.rows.flatMap((row, index) => (row.correct ? [index] : []));
  if (draft.type === 'checklist') {
    return {
      id: draft.id,
      type: draft.type,
      q: draft.q,
      items: texts,
      answer,
      hint: draft.hint,
      explanation: draft.explanation,
    };
  }
  return {
    id: draft.id,
    type: draft.type,
    q: draft.q,
    options: texts,
    answer: draft.type === 'single' ? (answer[0] ?? 0) : answer,
    hint: draft.hint,
    explanation: draft.explanation,
  };
}

/** Все черновики → серверный массив квиза (порядок вопросов сохраняется). */
export function quizFromDrafts(drafts: QuizDraft[]): Quiz[] {
  return drafts.map(draftToQuiz);
}

/** Новый пустой вопрос: два варианта и первый отмечен верным. */
export function newDraft(id: string, makeRowId: () => string): QuizDraft {
  return {
    id,
    type: 'single',
    q: '',
    hint: '',
    explanation: '',
    rows: [
      { id: makeRowId(), text: '', correct: true },
      { id: makeRowId(), text: '', correct: false },
    ],
  };
}

/**
 * Смена типа вопроса. Текст строк и отметки сохраняются: `options` ↔ `items`
 * — это одни и те же строки, меняется только поле контракта. При переходе в
 * `single` остаётся ровно одна отметка (первая), при переходе из `single` —
 * одна отметка становится массивом из одного элемента.
 */
export function changeDraftType(draft: QuizDraft, type: QuizType): QuizDraft {
  if (draft.type === type) return draft;
  let rows = draft.rows;
  if (type === 'single' && rows.length > 0) {
    const firstCorrect = rows.findIndex((row) => row.correct);
    const keep = firstCorrect >= 0 ? firstCorrect : 0;
    rows = rows.map((row, index) => ({ ...row, correct: index === keep }));
  }
  return { ...draft, type, rows };
}

/** Добавляет пустую строку, если не достигнут лимит типа. */
export function addDraftRow(draft: QuizDraft, id: string): QuizDraft {
  if (draft.rows.length >= rowLimit(draft.type)) return draft;
  return { ...draft, rows: [...draft.rows, { id, text: '', correct: false }] };
}

/** Обновляет текст строки по её стабильному id. */
export function updateDraftRow(draft: QuizDraft, rowId: string, text: string): QuizDraft {
  return {
    ...draft,
    rows: draft.rows.map((row) => (row.id === rowId ? { ...row, text } : row)),
  };
}

/**
 * Удаляет строку по id. Для `single` удаление отмеченной строки переносит
 * отметку на соседнюю (следующую, иначе предыдущую), а не сбрасывает ответ в 0.
 * Для `multi`/`checklist` остальные отметки сохраняются — их индексы
 * пересчитываются из порядка строк.
 */
export function removeDraftRow(draft: QuizDraft, rowId: string): QuizDraft {
  const index = draft.rows.findIndex((row) => row.id === rowId);
  if (index < 0) return draft;
  const removed = draft.rows[index]!;
  const rows = draft.rows.filter((row) => row.id !== rowId);
  if (draft.type === 'single' && removed.correct && rows.length > 0) {
    const neighbor = Math.min(index, rows.length - 1);
    return { ...draft, rows: rows.map((row, position) => ({ ...row, correct: position === neighbor })) };
  }
  return { ...draft, rows };
}

/** Переключает отметку «верно» по id строки (single — ровно одна отметка). */
export function toggleDraftRow(draft: QuizDraft, rowId: string): QuizDraft {
  return {
    ...draft,
    rows: draft.rows.map((row) => {
      if (draft.type === 'single') return { ...row, correct: row.id === rowId };
      return row.id === rowId ? { ...row, correct: !row.correct } : row;
    }),
  };
}

/**
 * Перемещает ключ в позицию относительно `targetId` — тот же алгоритм, что в
 * `NodesAdmin` (нативный HTML5 DnD). Возвращает исходный массив, если ход
 * невозможен.
 */
export function moveByKey(keys: string[], sourceId: string, targetId: string, after: boolean): string[] {
  if (sourceId === targetId) return keys;
  const rest = keys.filter((id) => id !== sourceId);
  const targetIndex = rest.indexOf(targetId);
  if (targetIndex < 0) return keys;
  rest.splice(after ? targetIndex + 1 : targetIndex, 0, sourceId);
  return rest;
}

/** Перестановка строк внутри вопроса (DnD и кнопки ↑↓). */
export function moveDraftRow(
  draft: QuizDraft,
  sourceId: string,
  targetId: string,
  after: boolean,
): QuizDraft {
  const order = draft.rows.map((row) => row.id);
  const next = moveByKey(order, sourceId, targetId, after);
  if (next === order) return draft;
  const byId = new Map(draft.rows.map((row) => [row.id, row]));
  return { ...draft, rows: next.map((id) => byId.get(id)!) };
}

/** Сдвиг строки на одну позицию — доступный фолбэк без мыши. */
export function stepDraftRow(draft: QuizDraft, rowId: string, delta: -1 | 1): QuizDraft {
  const index = draft.rows.findIndex((row) => row.id === rowId);
  const targetIndex = index + delta;
  if (index < 0 || targetIndex < 0 || targetIndex >= draft.rows.length) return draft;
  const target = draft.rows[targetIndex]!;
  return moveDraftRow(draft, rowId, target.id, delta === 1);
}

/** Дублирует строку сразу после оригинала; копия не отмечена как верная. */
export function duplicateDraftRow(draft: QuizDraft, rowId: string, newId: string): QuizDraft {
  const index = draft.rows.findIndex((row) => row.id === rowId);
  if (index < 0 || draft.rows.length >= rowLimit(draft.type)) return draft;
  const source = draft.rows[index]!;
  const copy: QuizRow = { id: newId, text: source.text, correct: false };
  return {
    ...draft,
    rows: [...draft.rows.slice(0, index + 1), copy, ...draft.rows.slice(index + 1)],
  };
}

/** Дублирует вопрос: новое id вопроса и новые id строк, отметки сохраняются. */
export function duplicateDraft(draft: QuizDraft, id: string, makeRowId: () => string): QuizDraft {
  return {
    ...draft,
    id,
    rows: draft.rows.map((row) => ({ ...row, id: makeRowId() })),
  };
}

/** Перестановка вопросов (DnD и кнопки ↑↓); порядок массива = порядок в квизе. */
export function moveDraft(
  drafts: QuizDraft[],
  sourceId: string,
  targetId: string,
  after: boolean,
): QuizDraft[] {
  const order = drafts.map((draft) => draft.id);
  const next = moveByKey(order, sourceId, targetId, after);
  if (next === order) return drafts;
  const byId = new Map(drafts.map((draft) => [draft.id, draft]));
  return next.map((id) => byId.get(id)!);
}

/** Сдвиг вопроса на одну позицию — доступный фолбэк без мыши. */
export function stepDraft(drafts: QuizDraft[], id: string, delta: -1 | 1): QuizDraft[] {
  const index = drafts.findIndex((draft) => draft.id === id);
  const targetIndex = index + delta;
  if (index < 0 || targetIndex < 0 || targetIndex >= drafts.length) return drafts;
  const target = drafts[targetIndex]!;
  return moveDraft(drafts, id, target.id, delta === 1);
}

/** Код превышения лимита: используется для локализованного сообщения в форме. */
export type QuizLimitCode = 'questions' | 'question' | 'rows' | 'option' | 'hint' | 'explanation';

export interface QuizLimitIssue {
  code: QuizLimitCode;
  /** Индекс вопроса; для `questions` — -1. */
  index: number;
}

/** Первое превышение лимитов квиза или `null`, если всё в пределах. */
export function findQuizLimitIssue(drafts: QuizDraft[]): QuizLimitIssue | null {
  if (drafts.length > QUIZ_MAX_QUESTIONS) return { code: 'questions', index: -1 };
  for (let index = 0; index < drafts.length; index += 1) {
    const draft = drafts[index]!;
    if (draft.q.length > QUIZ_Q_MAX) return { code: 'question', index };
    if (draft.hint.length > QUIZ_HINT_MAX) return { code: 'hint', index };
    if (draft.explanation.length > QUIZ_EXPLANATION_MAX) return { code: 'explanation', index };
    if (draft.rows.length > rowLimit(draft.type)) return { code: 'rows', index };
    if (draft.rows.some((row) => row.text.length > QUIZ_OPTION_MAX)) return { code: 'option', index };
  }
  return null;
}
