/**
 * formatDate (N3 волны 5): date-only строка ГГГГ-ММ-ДД — локальная дата,
 * компоненты не зависят от часового пояса и UTC-полуночи.
 */

import { describe, expect, it } from 'vitest';
import { formatDate, parseLocalDate } from './format';

describe('parseLocalDate для date-only', () => {
  it("'2026-01-01' даёт локальные компоненты 2026-01-01 в любом TZ", () => {
    const date = parseLocalDate('2026-01-01');
    expect(date.getFullYear()).toBe(2026);
    expect(date.getMonth()).toBe(0);
    expect(date.getDate()).toBe(1);
  });

  it("'2026-12-31' даёт 31 декабря локально", () => {
    const date = parseLocalDate('2026-12-31');
    expect(date.getFullYear()).toBe(2026);
    expect(date.getMonth()).toBe(11);
    expect(date.getDate()).toBe(31);
  });

  it('formatDate показывает ДД.ММ.ГГГГ без сдвига дня', () => {
    expect(formatDate('2026-01-01')).toBe('01.01.2026');
    expect(formatDate('2026-02-03')).toBe('03.02.2026');
  });

  it('полная ISO-строка по-прежнему парсится', () => {
    const date = parseLocalDate('2026-06-15T10:30:00.000Z');
    expect(Number.isNaN(date.getTime())).toBe(false);
    expect(formatDate('2026-06-15T10:30:00.000Z')).toMatch(/^\d{2}\.\d{2}\.2026$/);
  });
});
