/**
 * Общий флаг «есть несохранённые изменения» для админ-форм.
 *
 * Роутер приложения декларативный (`BrowserRouter` + `<Routes>` в `main.tsx`),
 * поэтому `unstable_useBlocker` (data router) недоступен. Модуль хранит один
 * флаг на всё приложение: редактор выставляет его, навигация админки читает и
 * спрашивает подтверждение через `confirmLeaveDirty`. Перезагрузка/закрытие
 * вкладки закрываются `useBeforeUnload` в самом редакторе.
 */

let dirty = false;

/** Устанавливает флаг «есть несохранённые изменения». */
export function setDirty(next: boolean): void {
  dirty = next;
}

/** Текущее значение флага — читается в обработчиках кликов. */
export function isDirty(): boolean {
  return dirty;
}

/**
 * Подтверждение ухода со страницы с несохранёнными изменениями.
 * Возвращает `true`, если уходить можно (флаг снят или пользователь согласился).
 */
export function confirmLeaveDirty(message: string): boolean {
  return !dirty || window.confirm(message);
}
