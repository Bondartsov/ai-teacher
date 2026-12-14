/** Форматирование для UI: даты — только ДД.ММ.ГГГГ, числа — ru-RU. */

const dateFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

const dateTimeFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const numberFormatter = new Intl.NumberFormat('ru-RU');

const relativeFormatter = new Intl.RelativeTimeFormat('ru-RU', { numeric: 'auto' });

export const EMPTY_DATE = '—';

/**
 * Парсит значение даты. Date-only строка `ГГГГ-ММ-ДД` — локальная дата:
 * `new Date('2026-01-01')` дал бы UTC-полночь и в поясах минус мог бы
 * показать предыдущий день. Полные ISO-строки парсится как раньше.
 */
export function parseLocalDate(value: string | number | Date): Date {
  if (value instanceof Date) return value;
  if (typeof value === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (match) {
      return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    }
  }
  return new Date(value);
}

export function formatDate(value?: string | number | Date | null): string {
  if (value === undefined || value === null || value === '') return EMPTY_DATE;
  const date = parseLocalDate(value);
  if (Number.isNaN(date.getTime())) return EMPTY_DATE;
  return dateFormatter.format(date);
}

export function formatDateTime(value?: string | number | Date | null): string {
  if (value === undefined || value === null || value === '') return EMPTY_DATE;
  const date = parseLocalDate(value);
  if (Number.isNaN(date.getTime())) return EMPTY_DATE;
  return dateTimeFormatter.format(date);
}

export function formatNumber(value: number): string {
  return numberFormatter.format(Number.isFinite(value) ? value : 0);
}

export function formatRelative(value?: string | null): string {
  if (!value) return EMPTY_DATE;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return EMPTY_DATE;
  const diffMs = date.getTime() - Date.now();
  const diffDays = Math.round(diffMs / 86_400_000);
  if (Math.abs(diffDays) < 1) {
    const diffHours = Math.round(diffMs / 3_600_000);
    if (Math.abs(diffHours) < 1) {
      const diffMinutes = Math.round(diffMs / 60_000);
      return relativeFormatter.format(diffMinutes, 'minute');
    }
    return relativeFormatter.format(diffHours, 'hour');
  }
  return relativeFormatter.format(diffDays, 'day');
}

export function toDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Б';
  const units = ['Б', 'КБ', 'МБ'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** index;
  return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index] ?? 'Б'}`;
}
