import { toDateKey } from './format';

/** Локальная история визитов для heatmap профиля. Не PII: только даты. */
const KEY = 'st:visits';
const MAX_DAYS = 180;

function read(): string[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

function write(days: string[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(days.slice(-MAX_DAYS)));
  } catch {
    // ignore
  }
}

export function recordVisit(date = new Date()): string[] {
  const today = toDateKey(date);
  const days = read();
  if (!days.includes(today)) {
    days.push(today);
    write(days);
  }
  return days;
}

export function getVisits(): string[] {
  return read();
}

export function clearVisits(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

export interface HeatCell {
  key: string;
  date: Date;
  count: number;
}

/** 12 недель (84 дня) в виде колонок по 7 дней. */
export function buildHeatmap(weeks = 12): HeatCell[][] {
  const days = new Set(read());
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const end = new Date(today);
  const start = new Date(today);
  start.setDate(start.getDate() - (weeks * 7 - 1));
  // Сдвигаем начало к понедельнику.
  const weekday = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - weekday);

  const columns: HeatCell[][] = [];
  const cursor = new Date(start);
  while (cursor <= end || columns.length < weeks) {
    const column: HeatCell[] = [];
    for (let i = 0; i < 7; i += 1) {
      const key = toDateKey(cursor);
      column.push({ key, date: new Date(cursor), count: days.has(key) ? 1 : 0 });
      cursor.setDate(cursor.getDate() + 1);
    }
    columns.push(column);
    if (columns.length >= weeks) break;
  }
  return columns;
}
