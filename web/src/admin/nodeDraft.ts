/**
 * Черновики редактора узлов в sessionStorage и сравнение формы со снимком.
 *
 * Снимок формы пишется по ключу `admin-node-draft:<id>` вместе с ISO-временем
 * сохранения. При открытии редактора черновик показывается баннером, но
 * серверный текст не перезаписывается автоматически — только по кнопке
 * «Восстановить». После успешного сохранения узла черновик удаляется.
 */

import { isRecord } from '@/lib/types';
import type { NodeInput, Quiz } from '@/lib/types';

export interface NodeDraft {
  /** ISO-время записи черновика. */
  savedAt: string;
  data: NodeInput;
}

const KEY_PREFIX = 'admin-node-draft:';

/** Ключ sessionStorage для черновика узла. */
export function nodeDraftKey(id: string): string {
  return `${KEY_PREFIX}${id}`;
}

/** Читает черновик; битые или чужие данные считает отсутствующими. */
export function readNodeDraft(id: string): NodeDraft | null {
  try {
    const raw = window.sessionStorage.getItem(nodeDraftKey(id));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || typeof parsed.savedAt !== 'string' || !isRecord(parsed.data)) return null;
    const data = parsed.data as unknown as NodeInput;
    if (typeof data.title !== 'string' || typeof data.branchId !== 'string') return null;
    if (!Array.isArray(data.requires) || !Array.isArray(data.quiz)) return null;
    return { savedAt: parsed.savedAt, data };
  } catch {
    return null;
  }
}

/** Записывает снимок формы; при недоступном хранилище молча пропускает. */
export function writeNodeDraft(id: string, data: NodeInput): void {
  const draft: NodeDraft = { savedAt: new Date().toISOString(), data };
  try {
    window.sessionStorage.setItem(nodeDraftKey(id), JSON.stringify(draft));
  } catch {
    // Квота или приватный режим: без черновика, форма остаётся в памяти.
  }
}

/** Удаляет черновик узла (после успешного сохранения или по кнопке «Отбросить»). */
export function clearNodeDraft(id: string): void {
  try {
    window.sessionStorage.removeItem(nodeDraftKey(id));
  } catch {
    // sessionStorage недоступен — удалять нечего.
  }
}

/** `ДД.ММ.ГГГГ ЧЧ:ММ` в локальном времени; некорректную дату возвращает как есть. */
export function formatDraftTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Списки считаются равными и когда один из них отсутствует, и когда пуст. */
function sameStringArray(a: string[] | undefined, b: string[] | undefined): boolean {
  const left = a ?? [];
  const right = b ?? [];
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function sameAnswer(a: Quiz['answer'], b: Quiz['answer']): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((value, index) => value === b[index])
    );
  }
  return a === b;
}

function sameQuiz(a: Quiz, b: Quiz): boolean {
  return (
    a.id === b.id &&
    a.type === b.type &&
    a.q === b.q &&
    (a.hint ?? '') === (b.hint ?? '') &&
    sameStringArray(a.options, b.options) &&
    sameStringArray(a.items, b.items) &&
    sameAnswer(a.answer, b.answer)
  );
}

/** Глубокое сравнение формы узла со снимком: `true` — отличий нет (форма чистая). */
export function sameNodeInput(a: NodeInput, b: NodeInput): boolean {
  return (
    (a.id ?? '') === (b.id ?? '') &&
    a.branchId === b.branchId &&
    a.title === b.title &&
    a.summary === b.summary &&
    a.tier === b.tier &&
    a.xp === b.xp &&
    sameStringArray(a.requires, b.requires) &&
    a.requiredLevel === b.requiredLevel &&
    a.positionX === b.positionX &&
    a.positionY === b.positionY &&
    a.status === b.status &&
    (a.sortOrder ?? 0) === (b.sortOrder ?? 0) &&
    (a.achievementId ?? null) === (b.achievementId ?? null) &&
    a.contentMd === b.contentMd &&
    a.practiceMd === b.practiceMd &&
    a.resourcesMd === b.resourcesMd &&
    a.quiz.length === b.quiz.length &&
    a.quiz.every((question, index) => sameQuiz(question, b.quiz[index]!))
  );
}

/** Черновик «свежее» серверных данных, если он записан позже `updatedAt`. */
export function isDraftNewer(draft: NodeDraft, serverUpdatedAt: string | null | undefined): boolean {
  const draftTime = Date.parse(draft.savedAt);
  if (Number.isNaN(draftTime)) return false;
  const serverTime = serverUpdatedAt ? Date.parse(serverUpdatedAt) : Number.NaN;
  // Неизвестное время сервера трактуем в пользу черновика: пользователь решит сам.
  if (Number.isNaN(serverTime)) return true;
  return draftTime > serverTime;
}
