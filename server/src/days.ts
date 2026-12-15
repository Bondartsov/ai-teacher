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
 * Валиден ли день: формат, реальная календарная дата и не дальше завтрашнего
 * дня по UTC. Завтра разрешено осознанно: клиент в поясе +N шлёт локальную
 * дату, которая может быть UTC+1; +2 дня и дальше — 400.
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
  const tomorrow = new Date(`${today}T00:00:00.000Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const limit = tomorrow.toISOString().slice(0, 10);
  return day <= limit;
}

/** Сколько дней назад ещё можно отметить активность вручную (как в heatmap профиля). */
export const ACTIVITY_MAX_AGE_DAYS = 180;

/** День пригоден для отметки активности: валиден, не в будущем и не старше 180 дней. */
export function isRecentActivityDay(day: string, today: string = utcToday()): boolean {
  if (!isValidDay(day, today)) {
    return false;
  }
  const earliest = new Date(`${today}T00:00:00.000Z`);
  earliest.setUTCDate(earliest.getUTCDate() - ACTIVITY_MAX_AGE_DAYS);
  return day >= earliest.toISOString().slice(0, 10);
}
