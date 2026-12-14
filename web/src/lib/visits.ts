import { toDateKey } from './format';

/**
 * История визитов для heatmap профиля (волна 4): ключи по пользователю.
 * Не PII: только даты. Легаси-ключ `st:visits` — только источник claim.
 */
const LEGACY_KEY = 'st:visits';
const MAX_DAYS = 180;

export function visitsKeyForUser(userId: string): string {
  return `st:visits:${userId}`;
}

/** Локальная дата сегодня в формате ГГГГ-ММ-ДД (машинный формат для API). */
export function localTodayKey(date = new Date()): string {
  return toDateKey(date);
}

function readKey(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

function writeKey(key: string, days: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(days.slice(-MAX_DAYS)));
  } catch {
    // ignore
  }
}

export function recordVisit(userId: string, date = new Date()): string[] {
  const today = toDateKey(date);
  const days = readKey(visitsKeyForUser(userId));
  if (!days.includes(today)) {
    days.push(today);
    writeKey(visitsKeyForUser(userId), days);
  }
  return days;
}

export function getVisits(userId: string): string[] {
  return readKey(visitsKeyForUser(userId));
}

export function clearVisits(userId: string): void {
  try {
    localStorage.removeItem(visitsKeyForUser(userId));
  } catch {
    // ignore
  }
}

/** Легаси визиты без суффикса — только для claim payload. */
export function getLegacyVisits(): string[] {
  return readKey(LEGACY_KEY);
}

export function clearLegacyVisits(): void {
  try {
    localStorage.removeItem(LEGACY_KEY);
  } catch {
    // ignore
  }
}

export interface HeatCell {
  key: string;
  date: Date;
  count: number;
}

/** Heatmap из произвольного списка дней (серверные activity или локальные визиты). */
export function buildHeatmapFromDays(days: readonly string[], weeks = 12): HeatCell[][] {
  const daySet = new Set(days);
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
      column.push({ key, date: new Date(cursor), count: daySet.has(key) ? 1 : 0 });
      cursor.setDate(cursor.getDate() + 1);
    }
    columns.push(column);
    if (columns.length >= weeks) break;
  }
  return columns;
}

/** 12 недель (84 дня) в виде колонок по 7 дней, визиты текущего пользователя. */
export function buildHeatmap(userId: string, weeks = 12): HeatCell[][] {
  return buildHeatmapFromDays(getVisits(userId), weeks);
}
