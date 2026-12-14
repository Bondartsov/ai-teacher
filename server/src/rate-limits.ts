/**
 * Пресеты лимитов auth-роутов (ADR-001) в формате `@fastify/rate-limit`.
 *
 * Значения — часть контракта: логин/регистрация защищают от перебора,
 * квизы и /me — от случайного флуда. Регистрация пресетов в app.ts —
 * волна 2; здесь только данные, чтобы интеграционные тесты и роуты
 * ссылались на один источник.
 */

/** Формат route config для `@fastify/rate-limit` (timeWindow в мс). */
export interface RateLimitRule {
  max: number;
  timeWindow: number;
}

/** Именованные пресеты: имя → правило. */
export const RATE_LIMITS = {
  login: { max: 10, timeWindow: 60_000 },
  register: { max: 5, timeWindow: 3_600_000 },
  claim: { max: 10, timeWindow: 60_000 },
  quizAttempts: { max: 60, timeWindow: 60_000 },
  me: { max: 120, timeWindow: 60_000 },
} as const satisfies Record<string, RateLimitRule>;

/** Имя пресета. */
export type RateLimitPreset = keyof typeof RATE_LIMITS;
