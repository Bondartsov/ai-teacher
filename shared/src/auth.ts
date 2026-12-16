/**
 * Контракты авторизации (ADR-001): пользователи, сессии и статистика.
 *
 * Здесь только типы и коды ошибок — без обращений к DOM, БД и сети.
 * Даты — ISO-строки; UI показывает их в формате ДД.ММ.ГГГГ.
 * Хэш пароля и нормализованный логин в контракт не входят никогда.
 */

/** Роль пользователя: обычный или администратор. */
export type UserRole = 'user' | 'admin';

/** Публичный профиль: отдаётся владельцу и в списки без служебных полей. */
export type PublicUser = {
  id: string;
  login: string;
  role: UserRole;
  createdAt: string;
};

/** Профиль для админки: служебные поля, счётчик активных сессий и отметка claimed. */
export type AdminUser = PublicUser & {
  adminAlias: string | null;
  adminNote: string | null;
  blockedAt: string | null;
  deletedAt: string | null;
  lastLoginAt: string | null;
  /** Только активные сессии: не отозванные и не истёкшие. */
  activeSessionsCount: number;
  claimedAt: string | null;
};

/** Сводная статистика пользователя (считается на сервере). */
export type UserStats = {
  xp: number;
  level: number;
  xpToNextLevel: number;
  completedCount: number;
  nodesTotal: number;
  attemptsCount: number;
  /**
   * Сколько уникальных узлов имеют пройденную попытку (passed = 1 на момент
   * попытки; повторные сдачи того же узла и провалы счётчик не увеличивают).
   */
  passedQuizCount: number;
  /** Средний балл попыток; null — попыток ещё не было. */
  averageScore: number | null;
  /** Лучший балл по каждому узлу (0..100). */
  bestScores: Record<string, number>;
  /** Количество дней с активностью. */
  activeDays: number;
  lastActivityDay: string | null;
  /** Дни активности (heatmap профиля); аддитивное поле волны 4. */
  activity: ActivityDayRecord[];
  registeredAt: string;
  lastLoginAt: string | null;
};

/**
 * Публичная запись попытки квиза — без userId: в ответах /me и /stats
 * владелец уже известен из сессии.
 */
export type QuizAttemptRecord = {
  id: number;
  nodeId: string;
  score: number;
  passed: boolean;
  createdAt: string;
};

/** Активность за день — без userId (аналогично попыткам). */
export type ActivityDayRecord = {
  day: string;
  xpGained: number;
  nodesCompleted: number;
};

/**
 * Коды ошибок API из ADR-001. Единый словарь для сервера и клиента:
 * клиент различает сценарии (например, login_taken) без разбора текста.
 */
export const API_ERROR_CODES = [
  'validation_error',
  'validation_failed',
  'unauthorized',
  'invalid_credentials',
  'forbidden',
  'user_blocked',
  'csrf_required',
  'origin_forbidden',
  'not_found',
  'login_taken',
  'already_claimed',
  'node_in_use',
  'rate_limited',
  'internal_error',
] as const;

/** Код ошибки API из фиксированного словаря ADR-001. */
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];
