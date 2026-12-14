/**
 * Работа с календарными днями (UTC) для активности и валидации визитов.
 *
 * Формат дня — `ГГГГ-ММ-ДД` (машинный формат, требуется БД и сравнениями);
 * человеку дату показывает UI в формате ДД.ММ.ГГГГ.
 *
 * Валидация строгая: проверяется и формат, и реальность даты (2026-02-31
 * не превращается в март), и запрет будущего дня.
 */

/** Регулярное выражение дня: ровно четыре-два-два разряда. */
export const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Текущий день по UTC в формате `ГГГГ-ММ-ДД`. */
export function utcToday(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Валиден ли день: формат, реальная календарная дата и не в будущем.
 * `YYYY-MM-DD` сравнивается лексикографически — формат фиксированной ширины.
 */
export function isValidDay(day: string, today: string = utcToday()): boolean {
  if (!DAY_PATTERN.test(day)) {
    return false;
  }
  const parsed = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) {
    return false;
  }
  return day <= today;
}
