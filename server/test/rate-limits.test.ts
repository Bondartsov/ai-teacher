/**
 * Пресеты лимитов auth-роутов (ADR-001).
 *
 * Значения — контракт: менять их можно только осознанно вместе с тестом.
 * Формат совпадает с route config `@fastify/rate-limit` (timeWindow в мс).
 */

import { describe, expect, it } from 'vitest';
import { RATE_LIMITS, type RateLimitPreset } from '../src/rate-limits';

describe('RATE_LIMITS', () => {
  it('содержит точные значения пресетов', () => {
    expect(RATE_LIMITS).toEqual({
      login: { max: 10, timeWindow: 60_000 },
      register: { max: 5, timeWindow: 3_600_000 },
      claim: { max: 10, timeWindow: 60_000 },
      quizAttempts: { max: 60, timeWindow: 60_000 },
      me: { max: 120, timeWindow: 60_000 },
    });
  });

  it('каждый пресет — целые положительные max и timeWindow', () => {
    const names = Object.keys(RATE_LIMITS) as RateLimitPreset[];
    expect(names).toHaveLength(5);
    for (const name of names) {
      const rule = RATE_LIMITS[name];
      expect(Number.isInteger(rule.max)).toBe(true);
      expect(rule.max).toBeGreaterThan(0);
      expect(Number.isInteger(rule.timeWindow)).toBe(true);
      expect(rule.timeWindow).toBeGreaterThan(0);
    }
  });
});
