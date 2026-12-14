/**
 * Кулдаун квиза — 30 секунд после провала, в localStorage по пользователю:
 * `st:quiz-cooldown:<userId>:<nodeId>`, скип — аналогично (волна 4).
 */

const COOLDOWN_PREFIX = 'st:quiz-cooldown:';
const SKIP_PREFIX = 'st:quiz-skip:';
export const QUIZ_COOLDOWN_SECONDS = 30;

function cooldownKey(userId: string, nodeId: string): string {
  return `${COOLDOWN_PREFIX}${userId}:${nodeId}`;
}

function skipKey(userId: string, nodeId: string): string {
  return `${SKIP_PREFIX}${userId}:${nodeId}`;
}

function readNumber(key: string): number {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return 0;
    const value = Number(raw);
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

function writeNumber(key: string, value: number): void {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // localStorage недоступен — кулдаун просто не сохранится.
  }
}

export function getCooldownUntil(userId: string, nodeId: string): number {
  return readNumber(cooldownKey(userId, nodeId));
}

export function startCooldown(userId: string, nodeId: string, seconds = QUIZ_COOLDOWN_SECONDS): number {
  const until = Date.now() + seconds * 1000;
  writeNumber(cooldownKey(userId, nodeId), until);
  return until;
}

export function clearCooldown(userId: string, nodeId: string): void {
  try {
    localStorage.removeItem(cooldownKey(userId, nodeId));
  } catch {
    // ignore
  }
}

export function secondsLeft(until: number): number {
  return Math.max(0, Math.ceil((until - Date.now()) / 1000));
}

/** Пассивка «скип одного вопроса»: ключ по пользователю и узлу. */
export function hasDailySkip(userId: string, nodeId: string): boolean {
  const today = new Date().toISOString().slice(0, 10);
  try {
    return localStorage.getItem(skipKey(userId, nodeId)) === today;
  } catch {
    return false;
  }
}
