/**
 * Чистая арифметика квиза: процент и проверка порога.
 *
 * Вынесено из компонента, чтобы границу «79/80» можно было проверить
 * юнит-тестом без рендера сотни вопросов. Порог приходит с сервера (Q3).
 */

/** Процент правильных ответов, округлённый до целого. */
export function quizScorePercent(correct: number, total: number): number {
  return total > 0 ? Math.round((correct / total) * 100) : 0;
}

/** Сдан ли квиз: процент должен быть не ниже порога. */
export function isQuizPassed(percent: number, passThreshold: number): boolean {
  return percent >= passThreshold;
}
